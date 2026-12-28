import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { isCustomFormId, type CustomFormSubmission, type FormDefinition, type FormSubmission } from "../models.js";
import { createFormAttempt, type ApiFetch, type FormAttempt } from "../attempt.js";
import { validateConfiguredSubmission, validateSubmission } from "../validate.js";

export type { ApiFetch };
export type FormSubmissionStatus = "idle" | "submitting" | "success" | "error";

export type UseFormSubmissionOptions = {
  apiFetch: ApiFetch;
  /** Change this stable value when switching sites or forms without remounting. */
  scopeKey?: string;
};
type FormTransport = UseFormSubmissionOptions | {
  forms: { createAttempt: (input: FormSubmission | CustomFormSubmission) => FormAttempt };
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
const UNCERTAIN_RECEIPT = "We couldn’t confirm receipt. Send again with the same answers to retry.";

/** Fallback for older validation responses without field details. */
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

type SubmissionState = Pick<UseFormSubmissionResult, "status" | "errors" | "message"> & { definitionChanged: boolean };
const idle: SubmissionState = { status: "idle", errors: {}, message: null, definitionChanged: false };

function useSubmission(transport: FormTransport, definition?: FormDefinition, validateLocally = true) {
  const [state, setState] = useState(idle);
  const pending = useRef<symbol | null>(null);
  const attempt = useRef<FormAttempt | null>(null);
  const target = "forms" in transport ? transport.forms : transport.apiFetch;
  // Inline apiFetch wrappers are recreated on every render, including while sending.
  const scope = "forms" in transport ? transport.forms : transport.scopeKey;

  const invalidate = useCallback(() => {
    pending.current = null;
    attempt.current = null;
  }, []);

  const reset = useCallback(() => {
    invalidate();
    setState(idle);
  }, [invalidate]);

  // An old request must never clear a replacement draft, even if its response was delayed.
  useLayoutEffect(() => {
    reset();
    return invalidate;
  }, [scope, definition?.id, definition?.revision, reset, invalidate]);

  const submit = useCallback(
    async (values: FormSubmission | CustomFormSubmission): Promise<boolean> => {
      if (pending.current || (definition && state.definitionChanged)) return false;

      let input = values;
      if (isCustomFormId(values.form)) {
        if (definition && validateLocally) {
          const result = validateConfiguredSubmission(definition, values);
          if (!result.ok) {
            setState({ ...idle, status: "error", errors: result.errors });
            return false;
          }
        }
      } else {
        const result = validateSubmission(values);
        if (!result.ok) {
          setState({ ...idle, status: "error", errors: result.errors });
          return false;
        }
        input = result.value;
      }

      const request = Symbol();
      pending.current = request;
      setState({ ...idle, status: "submitting" });
      try {
        if (!attempt.current?.matches(input)) {
          attempt.current = typeof target === "function" ? createFormAttempt(target, input) : target.createAttempt(input);
        }
        await attempt.current.submit();
        if (pending.current !== request) return false;
        attempt.current = null;
        setState({ ...idle, status: "success" });
        return true;
      } catch (thrown) {
        if (pending.current !== request) return false;
        const described = describeThrown(thrown);
        if (described.kind === "api" && described.code === "validation_error") {
          const fields = described.details && typeof described.details === "object" && !Array.isArray(described.details)
            ? Object.fromEntries(Object.entries(described.details).filter(([, value]) => typeof value === "string"))
            : {};
          const errors = Object.keys(fields).length ? fields : mapApiErrorMessage(described.message);
          setState({ ...idle, status: "error", errors });
        } else {
          const definitionChanged = described.code === "form_changed";
          if (definitionChanged) attempt.current = null;
          const uncertain = ["network", "timeout", "unreadable", "aborted"].includes(described.kind ?? "");
          setState({ ...idle, status: "error", message: uncertain ? UNCERTAIN_RECEIPT : described.message, definitionChanged });
        }
        return false;
      } finally {
        if (pending.current === request) pending.current = null;
      }
    },
    [target, definition, validateLocally, state.definitionChanged]
  );

  return { ...state, submit, reset };
}

/** Built-in forms validate locally. For configured checks use useConfiguredForm with the rendered definition. */
export function useFormSubmission(options: UseFormSubmissionOptions): UseFormSubmissionResult {
  return useSubmission(options);
}

/** Replacing the website client, custom scopeKey, form or revision resets the attempt. */
export function useConfiguredForm(options: FormTransport & { definition: FormDefinition; validateLocally?: boolean }) {
  const { id, revision, fields } = options.definition;
  const { submit, ...state } = useSubmission(options, options.definition, options.validateLocally);
  const submitAnswers = useCallback(
    (answers: Omit<CustomFormSubmission, "form" | "revision">) => submit({ ...answers, form: id, revision }),
    [id, revision, submit]
  );
  return { ...state, fields, submit: submitAnswers };
}
