import { EmailSettings } from "./email-settings";
import { SettingsLoadState, SettingsShell } from "./settings-shell";
import { ShopSettings } from "./shop-settings";
import { useSiteConfig } from "./use-site-config";

const PAGES = { shop: { title: "Shop", name: "Shop settings", Page: ShopSettings }, emails: { title: "Emails", name: "Email settings", Page: EmailSettings } };

/** Settings that apply once they're saved, without a publish. */
export function ConfigPage({ onDirtyChange, page, siteName }: { onDirtyChange: (dirty: boolean) => void; page: keyof typeof PAGES; siteName: string }) {
  const { config, failed, load, save } = useSiteConfig();
  const { name, Page, title } = PAGES[page];
  if (!config) return <SettingsShell title={title}><SettingsLoadState failed={failed} name={name} onRetry={load} /></SettingsShell>;
  return <Page config={config} onDirtyChange={onDirtyChange} onReload={load} save={save} siteName={siteName} />;
}
