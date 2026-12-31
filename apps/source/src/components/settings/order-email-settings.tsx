import { useState } from "react";
import { MAX_CONFIRMATION_MESSAGE } from "@three-acts/authoring/agency";
import { alertEmail, CONFIRMATION_MESSAGE, confirmationEmail, sampleOrder } from "@three-acts/authoring/order-email";
import { useCmsConnection } from "../../cms/backend-context";
import type { SiteConfig } from "../../cms/site-config";
import { Button, FormField, Input, Modal, Textarea } from "../atoms";
import { Toggle } from "../atoms/editor";
import { EditorSection } from "../editor";
import { AddressList } from "../site-content/address-list";
import { addressProblem, ORDER_EMAIL_FIELDS, type ConfigErrors, type OrderEmailsDraft } from "./site-config-text";

type Props = {
  config: SiteConfig;
  draft: OrderEmailsDraft;
  errors: ConfigErrors;
  example: string;
  /** The sender's own section already says when there is none. */
  managesSender: boolean;
  onEdit: (patch: Partial<OrderEmailsDraft>, field: string) => void;
  saving: boolean;
  siteName: string;
};

/** What a paid order sends: a confirmation to the buyer and an alert to the shop. */
export function OrderEmailSettings({ config, draft, errors, example, managesSender, onEdit, saving, siteName }: Props) {
  const [preview, setPreview] = useState<"confirmation" | "alert">();
  const usual = config.sending?.replyTo;
  return (
    <>
      <EditorSection title="Order confirmation">
        {config.sending?.ready === false && !managesSender ? (
          <p className="m-0 mb-4 text-ui text-cms-danger">This site can’t send emails yet. Ask your agency to set up a sender.</p>
        ) : null}
        <FormField description="Sent once, as soon as an order is paid. It lists the items and the total." label="Email the buyer">
          <Toggle checked={draft.confirms} onChange={(confirms) => onEdit({ confirms }, ORDER_EMAIL_FIELDS.answersTo)} />
        </FormField>
        {draft.confirms ? (
          <>
            <FormField description="Shown above the items. Say when you’ll send the order, or leave empty for the standard text." error={errors[ORDER_EMAIL_FIELDS.message]} label="Message">
              <Textarea
                maxLength={MAX_CONFIRMATION_MESSAGE} onChange={(event) => onEdit({ message: event.target.value }, ORDER_EMAIL_FIELDS.message)}
                placeholder={CONFIRMATION_MESSAGE} rows={4} value={draft.message}
              />
            </FormField>
            <FormField
              description={usual ? `Buyers’ questions about an order go here. If it’s empty, they go to ${usual}.`
                : `Buyers’ questions about an order go here. If it’s empty, their replies won’t reach the shop${managesSender ? ", unless you set a sender above" : ""}.`}
              error={errors[ORDER_EMAIL_FIELDS.answersTo]} label="Replies go to" messages={{ typeMismatch: addressProblem(example) }}
            >
              <Input
                autoComplete="off" onChange={(event) => onEdit({ answersTo: event.target.value }, ORDER_EMAIL_FIELDS.answersTo)}
                placeholder={usual ?? "name@example.com"} type="email" value={draft.answersTo}
              />
            </FormField>
            <Button onClick={() => setPreview("confirmation")}>Preview confirmation</Button>
          </>
        ) : null}
      </EditorSection>
      <EditorSection title="New order alert">
        <FormField description="Sent to the addresses you choose, for every paid order." label="Email the shop">
          <Toggle checked={draft.alerts} onChange={(alerts) => onEdit({ alerts }, ORDER_EMAIL_FIELDS.recipients)} />
        </FormField>
        {draft.alerts ? (
          <>
            <div className="mb-4">
              <p className="m-0 text-ui font-medium text-cms-muted">Send alerts to</p>
              <AddressList
                addresses={draft.recipients} disabled={saving} error={errors[ORDER_EMAIL_FIELDS.recipients]} gets="the buyer’s name, address and contact details"
                label="Send alerts to"
                onChange={({ addresses, typed }) => onEdit({ typed, ...(addresses && { recipients: addresses }) }, ORDER_EMAIL_FIELDS.recipients)}
                typed={draft.typed}
              />
            </div>
            <Button onClick={() => setPreview("alert")}>Preview alert</Button>
          </>
        ) : null}
      </EditorSection>
      {preview ? <EmailPreview config={config} draft={draft} onClose={() => setPreview(undefined)} siteName={siteName} which={preview} /> : null}
    </>
  );
}

/** The email itself, with a made-up order and the words as they are now, saved or not. */
function EmailPreview({ config, draft, onClose, siteName, which }: Pick<Props, "config" | "draft" | "siteName"> & { onClose: () => void; which: "confirmation" | "alert" }) {
  const url = useCmsConnection().site?.siteUrl;
  const shop = { name: siteName, url };
  const order = sampleOrder(config.shop?.currency ?? "ZAR", { delivers: config.shop?.shipping.delivery ?? false, vat: Boolean(config.shop?.vatRate) });
  const mail = which === "confirmation"
    ? confirmationEmail(shop, order, { message: draft.message, replies: Boolean(draft.answersTo.trim() || config.sending?.replyTo) })
    : alertEmail(shop, order, window.location.href);
  return (
    <Modal
      bodyClassName="p-0" className="w-160" footer={<Button onClick={onClose}>Close</Button>} onClose={onClose} open
      title={which === "confirmation" ? "Order confirmation" : "New order alert"}
    >
      <p className="m-0 border-b border-cms-line p-3 text-ui text-cms-muted">
        Subject: <span className="text-cms-text">{mail.subject}</span><br />Sample order.
      </p>
      {/* No scripts and no links: the frame may not open the new window that they ask for. */}
      <iframe className="block h-[64vh] w-full border-0" sandbox="" srcDoc={mail.html.replace("<head>", '<head><base target="_blank">')} title="Email preview" />
    </Modal>
  );
}
