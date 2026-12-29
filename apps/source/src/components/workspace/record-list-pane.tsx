import { Fragment, memo, useCallback, useEffect, useId, useLayoutEffect, useRef, type Ref } from "react";
import { PlusIcon } from "@phosphor-icons/react";
import { cn } from "../../lib/class-names";
import type { CmsCollectionSummary, CmsRecord } from "../../cms/types";
import { sitePath } from "../../lib/table-values";
import { recordNoun, singularize } from "../../lib/format";
import { canCreate, getRecordTitle, hasPublishWorkflow } from "../../lib/records";
import { BareIconButton, columnHeaderClass, currentRowBarClass, insetFocusRing, Bar, ScrollArea, StatusBadge, statusSummary, Tooltip } from "../atoms";
import { OriginalMark } from "./original-mark";
import { LoadFailure, type LeadingRow, type RowGroup } from "./record-table";

type RecordListPaneProps = {
  collection: CmsCollectionSummary;
  /** The heading each record goes under. They take the place of the column heading. */
  groups?: ReadonlyMap<string, RowGroup>;
  /** A few words at the end of a record's row, such as its date. */
  noteFor?: (record: CmsRecord) => string;
  /** Rows above the records that aren't records themselves. */
  leading?: LeadingRow[];
  /** Why the records couldn't be read. */
  loadError?: string | null;
  onRetry?: () => void;
  onCreate: () => void;
  onSelectLeading?: (id: string) => void;
  onSelectRecord: (recordId: string) => void;
  records: CmsRecord[];
  /** The open record or leading row. */
  selectedRecordId: string;
  /** The header's title when the list is a narrower view than the collection ("Contact"). */
  title?: string;
};

const rowClass = (selected: boolean) => cn(
  "relative flex min-h-11 w-full items-center gap-2 border-b border-cms-line px-3 py-1.5 text-left text-ui leading-snug transition-colors xl:min-h-8",
  selected ? cn("bg-cms-raised font-medium text-cms-text", currentRowBarClass) : "text-cms-muted hover:bg-cms-surface hover:text-cms-text",
  insetFocusRing
);

// `relative`: the sr-only status label is absolutely positioned and must stay
// inside the scroll viewport, or it stretches the workspace's scrollable area and
// focusing a field scrolls the whole page. Rows out of view aren't laid out.
const itemClass = "relative [content-visibility:auto] [contain-intrinsic-size:auto_33px]";

// The narrow list pane a record's editor opens beside: the table "collapses"
// to its title column, so the header (40px) and column-header (32px) bands
// land at the same heights as the full table view — see Bar and
// columnHeaderClass. Titles stay on one line, cut off with an ellipsis, and
// publish-workflow collections show each record's status the way the page
// list does: the compact StatusBadge (shape + colour, plus the Live marker)
// at the row's end, the full status in a tooltip on hover or focus, and an
// accessible description, so the button's name stays the title.
export function RecordListPane({ collection, groups, leading, loadError, noteFor, onRetry, onCreate, onSelectLeading, onSelectRecord, records, selectedRecordId, title = collection.label }: RecordListPaneProps) {
  const redirects = collection.id === "redirect-rules";
  const columnLabel = collection.listColumns[0]?.label ?? "Name";
  const newLabel = `New ${singularize(collection.label)}`;
  const idPrefix = useId();
  const selectedRow = useRef<HTMLButtonElement>(null);
  // Read through a ref, so that a row which hasn't changed isn't rendered again on every keystroke in the editor beside it.
  const onSelect = useRef(onSelectRecord);
  useLayoutEffect(() => {
    onSelect.current = onSelectRecord;
  });
  const select = useCallback((recordId: string) => onSelect.current(recordId), []);
  useEffect(() => {
    selectedRow.current?.scrollIntoView({ block: "nearest" });
  }, [selectedRecordId]);

  return (
    <div className="flex min-h-0 flex-1 flex-col outline-none" data-list-region="" tabIndex={-1}>
      <Bar
        end={
          canCreate(collection) ? (
            <Tooltip content={newLabel}>
              <BareIconButton aria-label={newLabel} onClick={onCreate}>
                <PlusIcon aria-hidden="true" size={15} />
              </BareIconButton>
            </Tooltip>
          ) : null
        }
        render={<header />}
        start={<h1 className="m-0 min-w-0 truncate text-title font-semibold text-cms-text">{title}</h1>}
      />
      {groups?.size ? null : <div className={cn(columnHeaderClass, "flex px-3")}>{redirects ? "Source → Target" : columnLabel}</div>}
      {loadError ? <LoadFailure className="p-4" error={loadError} noun={recordNoun(collection, 2)} onRetry={onRetry!} /> : <ScrollArea className="min-h-0 flex-1">
        <ul aria-label={`${collection.label} list`} className="m-0 list-none p-0">
          {leading?.map(({ badge, id, summary, title: rowTitle }) => {
            const selected = id === selectedRecordId;
            return (
              <li className={itemClass} key={id}>
                <Tooltip content={summary} side="right">
                  <button
                    aria-current={selected ? "true" : undefined}
                    aria-describedby={`${idPrefix}-${id}-status`}
                    className={rowClass(selected)}
                    onClick={() => onSelectLeading?.(id)}
                    ref={selected ? selectedRow : undefined}
                    type="button"
                  >
                    <span className="min-w-0 flex-1 truncate">{rowTitle}</span>
                    <span className="flex shrink-0">{badge}</span>
                  </button>
                </Tooltip>
                <span className="sr-only" id={`${idPrefix}-${id}-status`}>{summary}</span>
              </li>
            );
          })}
          {records.map((record, index) => {
            const group = groups?.get(record.id);
            const heading = group && (!index || groups?.get(records[index - 1].id)?.key !== group.key) ? group : undefined;
            return (
              <Fragment key={record.id}>
                {heading ? (
                  <li className="flex h-8 items-center gap-3 border-b border-cms-line bg-cms-surface px-3 text-ui font-semibold text-cms-text">
                    <span className="min-w-0 flex-1 truncate tabular-nums">{heading.label}</span>
                    {heading.end}
                  </li>
                ) : null}
                <PaneRow
                  collection={collection}
                  id={`${idPrefix}-${record.id}-status`}
                  note={noteFor?.(record)}
                  onSelect={select}
                  record={record}
                  ref={record.id === selectedRecordId ? selectedRow : undefined}
                  selected={record.id === selectedRecordId}
                />
              </Fragment>
            );
          })}
        </ul>
      </ScrollArea>}
    </div>
  );
}

type PaneRowProps = {
  collection: CmsCollectionSummary;
  /** Of the row's status for screen readers. */
  id: string;
  note?: string;
  onSelect: (recordId: string) => void;
  record: CmsRecord;
  ref?: Ref<HTMLButtonElement>;
  selected: boolean;
};

const PaneRow = memo(function PaneRow({ collection, id, note, onSelect, record, ref, selected }: PaneRowProps) {
  const redirects = collection.id === "redirect-rules";
  const publishable = hasPublishWorkflow(collection);
  const title = redirects && record.values.sourcePath ? sitePath(String(record.values.sourcePath)) : getRecordTitle(collection, record);
  const summary = publishable ? statusSummary(record.publishStatus, Boolean(record.liveValues)) : "";
  const row = (
    <button
      aria-current={selected ? "true" : undefined}
      aria-describedby={publishable ? id : undefined}
      className={rowClass(selected)}
      onClick={() => onSelect(record.id)}
      ref={ref}
      type="button"
    >
      {redirects ? (
        <span className="grid min-w-0 flex-1 gap-1">
          <span className="truncate text-cms-text" title={title}>{title}</span>
          <span className="truncate font-normal text-cms-muted" title={String(record.values.targetUrl || "")}>
            → {String(record.values.targetUrl || "No target")}
          </span>
        </span>
      ) : <span className="min-w-0 flex-1 truncate"><OriginalMark collection={collection} record={record} />{title}</span>}
      {collection.id === "form-submissions" && record.values.unread === "yes" ? <span className="font-medium text-cms-text">Unread</span> : null}
      {note ? <span className="shrink-0 font-normal tabular-nums text-cms-subtle">{note}</span> : null}
      {publishable ? <StatusBadge compact live={Boolean(record.liveValues)} status={record.publishStatus} /> : null}
    </button>
  );
  return (
    <li className={itemClass}>
      {publishable ? <Tooltip content={summary} side="right">{row}</Tooltip> : row}
      {/* Outside the button so it describes it without joining its name. */}
      {publishable ? <span className="sr-only" id={id}>{summary}</span> : null}
    </li>
  );
});
