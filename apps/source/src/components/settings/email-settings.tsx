import { useCmsConnection } from "../../cms/backend-context";
import { FormField, Input } from "../atoms";
import { EditorSection } from "../editor";
import { ConfigForm } from "./config-form";
import { OrderEmailSettings } from "./order-email-settings";
import {
  addressProblem, emailDraft, emailFromDraft, exampleAddress, ORDER_EMAIL_FIELDS, orderEmailsDraft, orderEmailsFromDraft, validateEmail,
  validateOrderEmails, type EmailDraft, type OrderEmailsDraft
} from "./site-config-text";
import { useConfigForm, type ConfigPageProps } from "./use-config-form";

type Draft = { sender: EmailDraft; orders: OrderEmailsDraft | null };
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

/** Who the site's emails come from, which only the agency sets, and what a sale sends. */
export function EmailSettings({ config, siteName, ...page }: ConfigPageProps) {
  const example = exampleAddress(useCmsConnection().site?.siteUrl);
  const stored = config.source.email === "stored";
  const draftOf = ({ email, orderEmails, source }: ConfigPageProps["config"]): Draft => ({
    sender: emailDraft(source.email === "stored" ? email : null), orders: orderEmails ? orderEmailsDraft(orderEmails) : null
  });
  const saved = draftOf(config);
  const form = useConfigForm<Draft>({
    ...page,
    // Only what changed: the other part may belong to someone else, or have no stored value to keep.
    changes: ({ orders, sender }) => ({
      ...(same(sender, saved.sender) ? {} : { email: emailFromDraft(sender) }),
      ...(!orders || same(orders, saved.orders) ? {} : { orderEmails: orderEmailsFromDraft(orders) })
    }),
    fields: ["email.from", "email.replyTo", ...Object.values(ORDER_EMAIL_FIELDS)],
    name: "email settings",
    same,
    saved,
    shown: draftOf,
    validate: ({ orders, sender }) => ({
      ...(same(sender, saved.sender) ? {} : validateEmail(sender, example)), ...(orders ? validateOrderEmails(orders, example) : {})
    })
  });
  const { draft: { orders, sender }, edit, errors } = form;
  const editSender = (patch: Partial<EmailDraft>, field: string) => edit({ sender: { ...sender, ...patch } }, field);
  // What the site uses while these are empty. The API leaves it out once the site has a sender of its own.
  const agency = stored ? undefined : emailDraft(config.email);
  const incomplete = { typeMismatch: addressProblem(example) };
  const managesSender = config.source.email !== undefined;

  return (
    <ConfigForm form={form} stored={stored || config.source.orderEmails === "stored"} title="Emails">
      {managesSender ? (
        <EditorSection title="Sender">
          <FormField
            description={orders ? "If it’s empty, order emails show the site’s name." : undefined}
            error={errors.name} label="Sender name"
          >
            <Input autoComplete="off" onChange={(event) => editSender({ name: event.target.value }, "name")} placeholder={agency?.name} value={sender.name} />
          </FormField>
          <FormField
            description={`${config.source.email === "none" ? "No sender is set up yet, so this site can’t send emails." : "If it’s empty, emails come from the agency’s sender."} The agency must verify your domain first.`}
            error={errors["email.from"]} label="Sender address" messages={incomplete}
          >
            <Input autoComplete="off" onChange={(event) => editSender({ address: event.target.value }, "email.from")} placeholder={agency?.address} type="email" value={sender.address} />
          </FormField>
          <FormField error={errors["email.replyTo"]} label="Reply-to" messages={incomplete}>
            <Input autoComplete="off" onChange={(event) => editSender({ replyTo: event.target.value }, "email.replyTo")} placeholder="Same as sender address" type="email" value={sender.replyTo} />
          </FormField>
        </EditorSection>
      ) : null}
      {orders ? (
        <OrderEmailSettings
          config={config} draft={orders} errors={errors} example={example} managesSender={managesSender}
          onEdit={(patch, field) => edit({ orders: { ...orders, ...patch } }, field)} saving={form.saving} siteName={siteName}
        />
      ) : managesSender ? null : <p className="m-0 p-4 text-ui text-cms-muted">This site has no emails to set up here.</p>}
    </ConfigForm>
  );
}
