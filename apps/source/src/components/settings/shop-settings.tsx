import { useState } from "react";
import { useCmsBackend } from "../../cms/backend-context";
import { ConfirmDialog, FormField, Input, Select } from "../atoms";
import { Toggle } from "../atoms/editor";
import { EditorSection } from "../editor";
import { ConfigForm } from "./config-form";
import { amountProblem, countryOptions, currencyOptions, sameShopDraft, shopDraft, shopFromDraft, stoppedByCurrency, tidyShopDraft, validateShop, VAT_PROBLEM } from "./site-config-text";
import { useConfigForm, type ConfigPageProps } from "./use-config-form";

/** What the shop charges besides its prices: VAT and delivery. */
export function ShopSettings({ config, ...page }: ConfigPageProps) {
  const { data } = useCmsBackend();
  const [currencyChange, setCurrencyChange] = useState<{ currency: string; products: number; answer: (save: boolean) => void; open: boolean } | null>(null);
  const form = useConfigForm({
    ...page,
    changes: (draft) => ({ shop: shopFromDraft(draft, config.shop) }),
    confirm: async ({ currency }) => {
      if (currency === config.shop?.currency) return true;
      const products = stoppedByCurrency((await data.listRecords("products")).records, currency);
      return products === 0 || new Promise((answer) => setCurrencyChange({ currency, products, answer, open: true }));
    },
    fields: ["currency", "vat", "country", "domestic", "international", "freeOver"],
    name: "shop settings",
    same: sameShopDraft,
    saved: shopDraft(config.shop),
    // Turning delivery back on before leaving brings the amounts back.
    shown: ({ shop }, { collection, delivery, domestic, freeOver, international }) => ({ ...shopDraft(shop), ...(delivery ? {} : { collection, domestic, freeOver, international }) }),
    validate: validateShop
  });
  const { draft, edit, errors, setDraft } = form;
  const tidy = () => setDraft((current) => tidyShopDraft(current));

  const amount = (key: "domestic" | "international" | "freeOver", label: string, required = false, description?: string) => (
    <FormField description={description} error={errors[key]} label={label} messages={{ valueMissing: amountProblem(draft.currency) }} required={required}>
      <Input inputMode="decimal" onBlur={tidy} onChange={(event) => edit({ [key]: event.target.value }, key)} required={required} value={draft[key]} />
    </FormField>
  );

  return (
    <ConfigForm form={form} stored={config.source.shop === "stored"} title="Shop">
      <EditorSection title="Prices">
        <FormField error={errors.currency} label="Currency" required>
          <Select compactPopup onValueChange={(currency) => { setDraft((current) => tidyShopDraft({ ...current, currency }, current.currency)); }} options={currencyOptions(draft.currency)} value={draft.currency} />
        </FormField>
        <FormField error={errors.vat} label="VAT rate" messages={{ valueMissing: VAT_PROBLEM }} required>
          <Input inputMode="decimal" onBlur={tidy} onChange={(event) => edit({ vat: event.target.value }, "vat")} required value={draft.vat} />
        </FormField>
        <FormField description="Turn off to add VAT at checkout." label="Prices include VAT">
          <Toggle checked={draft.pricesIncludeVat} onChange={(pricesIncludeVat) => edit({ pricesIncludeVat }, "pricesIncludeVat")} />
        </FormField>
        <FormField error={errors.country} label="Your country" required>
          <Select compactPopup onValueChange={(country) => edit({ country }, "country")} options={countryOptions(draft.country)} value={draft.country} />
        </FormField>
      </EditorSection>
      <EditorSection title="Delivery">
        <FormField description="Checkout asks for a delivery address." label="Deliver orders">
          <Toggle checked={draft.delivery} onChange={(delivery) => edit({ delivery }, "delivery")} />
        </FormField>
        {draft.delivery ? (
          <>
            <FormField description="Buyers choose delivery or collection at checkout. Collection has no fee." label="Offer collection">
              <Toggle checked={draft.collection} onChange={(collection) => edit({ collection }, "collection")} />
            </FormField>
            {amount("domestic", "Local fee", true, "What the buyer pays, VAT included.")}
            {amount("international", "Other countries fee", true, "What the buyer pays, without VAT.")}
            {amount("freeOver", "Free delivery from")}
          </>
        ) : null}
      </EditorSection>
      <ConfirmDialog
        confirmLabel="Change and save"
        description={currencyChange ? `${currencyChange.products === 1 ? "1 live product is" : `${currencyChange.products} live products are`} priced in another currency. Buyers can’t buy ${currencyChange.products === 1 ? "it" : "them"} until you change ${currencyChange.products === 1 ? "its" : "each one’s"} currency and price, then publish.${draft.delivery ? " Delivery fees keep the same numbers, so check them too." : ""}` : ""}
        onConfirm={() => currencyChange?.answer(true)}
        onOpenChange={(open) => { if (!open) { currencyChange?.answer(false); setCurrencyChange((change) => change && { ...change, open: false }); } }}
        open={currencyChange?.open ?? false}
        title={`Change the shop’s currency to ${currencyChange?.currency ?? ""}?`}
      />
    </ConfigForm>
  );
}
