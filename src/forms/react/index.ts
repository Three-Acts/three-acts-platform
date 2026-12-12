import { useCallback, useRef, useState } from "react";
import { isCustomFormId, type CustomFormSubmission, type FormSubmission, type SubmitFormResponse } from "../models.js";
import { formsApiPaths } from "../api-contract.js";
import { validateSubmission } from "../validate.js";

export type FormSubmissionStatus = "idle" | "submitting" | "success" | "error";

/**
 * Structurally matches `apiFetch` from `@three-acts/utils/api-client`
 * (and any equivalent) without depending on that package: a path starting
 * with "/", an optional `RequestInit`, resolving to the parsed data or
 * throwing an error shaped like `ApiRequestError` (`kind`, `code`, `message`).
 */
export type ApiFetch = <TData>(path: `/${string}`, init?: RequestInit) => Promise<TData>;

export type UseFormSubmissionOptions = {
  apiFetch: ApiFetch;
};

export type UseFormSubmissionResult = {
  status: FormSubmissionStatus;
  errors: Record<string, string>;
  message: string | null;
  submit: (values: FormSubmission | CustomFormSubmission) => Promise<boolean>;
  reset: () => void;
};

const KNOWN_FIELDS = ["form", "email", "name", "message", "company", "phone"] as const;
const GENERIC_ERROR_MESSAGE = "Something went wrong. Try again.";

/**
 * The API returns one message string per `validation_error` (see
 * `apps/api/api/contact.ts`'s style, generalized to `/api/forms/submit`).
 * Surface it under the field it names when the message starts with a known
 * field name, otherwise fall back to a form-level error. Exported and pure
 * so it's covered directly rather than through the hook.
 */
export function mapApiErrorMessage(message: string): Record<string, string> {
  const field = KNOWN_FIELDS.find((candidate) => message.startsWith(candidate));
  return { [field ?? "form"]: message };
}

function describeThrown(error: unknown): { message: string; kind?: string; code?: string; details?: unknown } {
  if (error && typeof error === "object") {
    const candidate = error as { message?: unknown; kind?: unknown; code?: unknown; details?: unknown };
    return {
      details: candidate.details,
      message: typeof candidate.message === "string" ? candidate.message : GENERIC_ERROR_MESSAGE,
      kind: typeof candidate.kind === "string" ? candidate.kind : undefined,
      code: typeof candidate.code === "string" ? candidate.code : undefined
    };
  }
  return { message: GENERIC_ERROR_MESSAGE };
}

/**
 * Drives a form submission end to end: validates client-side first (so
 * field errors show without a round trip), POSTs the validated payload to
 * `formsApiPaths.submit()`, and maps a `validation_error` response back onto
 * field errors. Ignores a submit while one is already in flight.
 */
export function useFormSubmission({ apiFetch }: UseFormSubmissionOptions): UseFormSubmissionResult {
  const [status, setStatus] = useState<FormSubmissionStatus>("idle");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const submittingRef = useRef(false);
  const attempt = useRef<{ body: string; key: string } | null>(null);

  const reset = useCallback(() => {
    submittingRef.current = false;
    attempt.current = null;
    setStatus("idle");
    setErrors({});
    setMessage(null);
  }, []);

  const submit = useCallback(
    async (values: FormSubmission | CustomFormSubmission): Promise<boolean> => {
      if (submittingRef.current) {
        return false;
      }

      const validated = isCustomFormId(values.form) ? { ok: true as const, value: values } : validateSubmission(values);
      if (!validated.ok) {
        setErrors(validated.errors);
        setMessage(null);
        setStatus("error");
        return false;
      }

      submittingRef.current = true;
      setStatus("submitting");
      setErrors({});
      setMessage(null);

      try {
        const body = JSON.stringify(validated.value);
        if (attempt.current?.body !== body) attempt.current = { body, key: crypto.randomUUID() };
        await apiFetch<SubmitFormResponse>(formsApiPaths.submit(), {
          method: "POST",
          headers: { "Idempotency-Key": attempt.current.key },
          body
        });
        attempt.current = null;
        setStatus("success");
        return true;
      } catch (thrown) {
        const described = describeThrown(thrown);

        if (described.kind === "api" && described.code === "validation_error") {
          const fields = described.details && typeof described.details === "object" && !Array.isArray(described.details)
            ? Object.fromEntries(Object.entries(described.details).filter(([, value]) => typeof value === "string"))
            : {};
          setErrors(Object.keys(fields).length ? fields : mapApiErrorMessage(described.message));
        } else {
          setMessage(described.message);
        }
        setStatus("error");
        return false;
      } finally {
        submittingRef.current = false;
      }
    },
    [apiFetch]
  );

  return { status, errors, message, submit, reset };
}

/** Submit the exact schema version that the visitor saw. The API validates answers. */
export function useConfiguredForm(options: UseFormSubmissionOptions & { definition: import("../models.js").FormDefinition }) {
  const { id, revision, fields } = options.definition;
  const { submit, ...state } = useFormSubmission(options);
  const submitAnswers = useCallback(
    (answers: Omit<CustomFormSubmission, "form" | "revision">) => submit({ ...answers, form: id, revision }),
    [id, revision, submit]
  );
  return { ...state, fields, submit: submitAnswers };
}
