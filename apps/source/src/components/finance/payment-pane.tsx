import { useEffect, useRef, useState } from "react";
import { ArrowLeftIcon } from "@phosphor-icons/react";
import { decisionsFor, describePayment, orderTotal, paidAmount, type DecisionCopy, type PaymentDecision, type RecoveryAttempt } from "../../cms/payment-recovery";
import { useWorkspaceActions } from "../../workspace";
import { BareIconButton, Button, ConfirmDialog, DetailList, DetailRow, Tooltip } from "../atoms";
import { EditorSection } from "../editor/editor-section";
import * as Layout from "../editor/record-editor-layout";
import { SettingsHeader } from "../editor/settings-header";
import { PaymentBadge, PaymentDetails } from "./payment-details";
import { NOT_PLACED } from "./payment-row";

type PaymentPaneProps = {
  attempt: RecoveryAttempt;
  onDecide: (attempt: RecoveryAttempt, decision: DecisionCopy) => Promise<void>;
};

/**
 * A payment without an order yet, opened like an order: how the payment
 * stands, what to do about it, then the order it was for. Most
 * settle by themselves, so there is nothing to edit or save.
 */
export function PaymentPane({ attempt, onDecide }: PaymentPaneProps) {
  const { session } = useWorkspaceActions();
  const root = useRef<HTMLElement>(null);
  const [asking, setAsking] = useState(false);
  const [asked, setAsked] = useState<PaymentDecision>();
  const [deciding, setDeciding] = useState(false);
  const decisions = decisionsFor(attempt);
  // A refresh may take the decision away while its dialog is open. The dialog never turns into another one.
  const decision = decisions.find(({ action }) => action === asked);

  // Opening a payment lands on its title, as opening an order does.
  useEffect(() => {
    root.current?.querySelector<HTMLElement>("[data-record-heading]")?.focus({ preventScroll: true });
  }, []);

  async function decide(chosen: DecisionCopy) {
    setDeciding(true);
    await onDecide(attempt, chosen);
    setDeciding(false);
  }

  return (
    <Layout.Root aria-label="Payment without an order" id="record-editor" ref={root}>
      <SettingsHeader
        leading={
          <Tooltip content="Back to table">
            <BareIconButton aria-label="Back to table" onClick={() => session.select(null)}>
              <ArrowLeftIcon aria-hidden="true" size={16} />
            </BareIconButton>
          </Tooltip>
        }
        title={NOT_PLACED}
      />
      <Layout.Body>
        <PaymentDetails
          actions={decisions.map(({ action, button }) => (
            <Button key={action} disabled={deciding} focusableWhenDisabled onClick={() => { setAsked(action); setAsking(true); }}>{button}</Button>
          ))}
          amount={paidAmount(attempt)}
          customer={attempt.customerName}
          note={describePayment(attempt)}
          reference={attempt.reference}
          started={attempt.createdAt}
          status={<PaymentBadge attempt={attempt} />}
        />
        <EditorSection className="last:border-b" title="Order">
          <DetailList>
            <DetailRow label="Email">{attempt.customerEmail || "—"}</DetailRow>
            <DetailRow label="Items">
              {attempt.items?.length ? attempt.items.map(({ name, quantity }, index) => <div key={index}>{quantity} × {name}</div>) : "—"}
            </DetailRow>
            <DetailRow label="Total"><span className="tabular-nums">{orderTotal(attempt) ?? "—"}</span></DetailRow>
          </DetailList>
        </EditorSection>
      </Layout.Body>
      {decision ? (
        <ConfirmDialog
          confirmLabel={decision.button}
          confirmVariant={decision.variant}
          description={decision.description}
          onConfirm={() => void decide(decision)}
          onOpenChange={setAsking}
          open={asking}
          title={decision.title}
        />
      ) : null}
    </Layout.Root>
  );
}
