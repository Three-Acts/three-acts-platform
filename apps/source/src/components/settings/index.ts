import type { CmsCollectionSummary } from "../../cms/types";
import type { OpenedItem } from "../site/site-areas";

/** Props shared by every dedicated settings screen the workspace mounts in place of the table. */
export type SettingsViewProps = {
  collection: CmsCollectionSummary;
  /** A queued change can link straight to a page or the site singleton. */
  initialRecordId?: string;
  /** Optional site subview collection rendered alongside the site singleton. */
  redirectCollection?: CmsCollectionSummary;
  /** Lets the workspace guard navigation away from unsaved edits. */
  onDirtyChange: (dirty: boolean) => void;
  /** Says which saved settings item is open, for a draft preview, the address and the browser tab. */
  onSelectionChange?: (opened?: OpenedItem) => void;
  /** Called after a save/status change so the workspace can refresh summaries (queued counts). */
  onSaved: () => void;
  /** Opens an item that links to the one shown here. */
  onOpenRecord?: (collectionId: string, id: string) => void;
};

export { SiteSettingsView } from "./site-settings-view";
export { PageSettingsView } from "./page-settings-view";
