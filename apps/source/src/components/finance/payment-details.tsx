import type { ReactNode } from "react";
import { WarningIcon } from "@phosphor-icons/react";
import { useSiteTimeZone } from "../../cms/backend-context";
import { paymentState, type RecoveryAttempt } from "../../cms/payment-recovery";
import { formatDateTime } from "../../lib/format";
import { DetailList, DetailRow, StatusBadge } from "../atoms";
import { EditorSection } from "../editor/editor-section";

export function PaymentBadge({ attempt, compact }: { attempt: RecoveryAttempt; compact?: boolean }) {
  const { label, tone } = paymentState(attempt);
  return <StatusBadge compact={compact} icon={tone === "attention" ? WarningIcon : undefined} label={label} tone={tone} />;
}

type PaymentDetailsProps = {
  /** What to do about it, if anything. */
  actions?: ReactNode[];
  amount?: string;
  customer?: string;
  level?: 2 | 3;
  /** One sentence on where the payment stands. */
  note: string;
  reference?: string | null;
  started: string;
  status: ReactNode;
};

/** The Payment section of an order, and of a payment that has no order yet. */
export function PaymentDetails({ actions, amount, customer, level, note, reference, started, status }: PaymentDetailsProps) {
  const timeZone = useSiteTimeZone();
  return (
    <EditorSection level={level} title="Payment">
      <DetailList>
        <DetailRow label="Status"><span className="flex">{status}</span></DetailRow>
        <DetailRow label="Amount"><span className="tabular-nums">{amount || "—"}</span></DetailRow>
        <DetailRow label="Customer">{customer || "—"}</DetailRow>
        <DetailRow label="Started"><span className="tabular-nums">{formatDateTime(started, { timeZone }) || "—"}</span></DetailRow>
        <DetailRow label="Reference">{reference ? <code className="select-all">{reference}</code> : "—"}</DetailRow>
      </DetailList>
      <p className="m-0 mt-4 text-ui text-cms-text">{note}</p>
      {actions?.length ? <div className="mt-4 flex flex-wrap gap-1.5">{actions}</div> : null}
    </EditorSection>
  );
}
