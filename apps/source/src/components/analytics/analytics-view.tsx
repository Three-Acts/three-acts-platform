import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { Menu } from "@base-ui/react/menu";
import { ChartLineIcon, CheckIcon, PlugsIcon, SquaresFourIcon, TableIcon } from "@phosphor-icons/react";
import { ANALYTICS_REPORTS, isAnalyticsReport, type AnalyticsReport, type AnalyticsReportId, type ReportFilter } from "@three-acts/sdk/analytics";
import type { ReportFilters, ReportQuery } from "../../cms/analytics";
import { requestProblem } from "../../cms/errors";
import { cn } from "../../lib/class-names";
import { Button, menuItemClass, MenuPopup, NavItem, ScrollArea, SegmentedControl, SegmentedControlItem, Skeleton } from "../atoms";
import { EmptyState } from "../dashboard/empty-state";
import * as SitePanel from "../site/site-panel";
import { RecordResultCount } from "../workspace/record-filters";
import { LoadFailure } from "../workspace/record-table";
import * as Toolbar from "../workspace/toolbar";
import { hasDetail } from "./details";
import { FormsComparison, type OpenMessages } from "./form-check";
import { Overview } from "./overview";
import { periodDates, presetPeriod, type Period } from "./period";
import { PeriodPicker } from "./period-picker";
import { FilterMenu } from "./report-filters";
import { ReportTable } from "./report-table";
import { reportLines, searchRows, sortRows, type Sort } from "./report-values";
import { RowDetail } from "./row-detail";
import { useHiddenColumns } from "./use-hidden-columns";
import { useReport } from "./use-report";
import { MEASURES, MOST_TILES, useTiles } from "./use-tiles";

const GROUPS: Array<{ title?: string; reports: AnalyticsReportId[] }> = [
  { reports: ["overview"] },
  { title: "Results", reports: ["submissions"] },
  { title: "Visitors", reports: ["sources", "countries", "devices", "languages"] },
  { title: "Behaviour", reports: ["pages", "landing", "scroll", "clicks"] }
];

/** The report in `#analytics/<report>`. */
function openingReport(): AnalyticsReportId {
  const [area, report] = window.location.hash.replace(/^#/, "").split("/");
  return area === "analytics" && isAnalyticsReport(report) ? report : "overview";
}

/** The number a report is ordered by until someone picks another. Days run in order. */
const defaultSort = (report: AnalyticsReportId): Sort => ({ key: report === "overview" ? "date" : ANALYTICS_REPORTS[report].columns.find(({ format }) => format !== "text")!.key, descending: true });

type AnalyticsViewProps = {
  onOpenSettings: () => void;
  /** Opens the messages of one form, those kept as spam, or all. Only for someone who may read them. */
  onOpenMessages?: OpenMessages;
};

export function AnalyticsView({ onOpenSettings, onOpenMessages }: AnalyticsViewProps) {
  const [report, setReport] = useState(openingReport);
  const [period, setPeriod] = useState<Period>(() => presetPeriod("month"));
  const [filters, setFilters] = useState<ReportFilters>({});

  function open(next: AnalyticsReportId) {
    setReport(next);
    const hash = next === "overview" ? "#analytics" : `#analytics/${next}`;
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search + hash);
  }
  const region = useRef<HTMLElement>(null);
  /** The button in a report that leads to another one goes with it, so focus moves to the new report. */
  function follow(next: AnalyticsReportId) {
    flushSync(() => open(next));
    region.current?.focus();
  }
  /** Choosing one row of a report opens everything about it. Any other value narrows the report it's in. */
  function narrow(key: ReportFilter, value: string) {
    setFilters({ ...filters, [key]: value });
    if (ANALYTICS_REPORTS[report].columns[0].key === key) follow("overview");
  }

  return (
    <>
      <SitePanel.Root label="Reports" title="Analytics">
        {GROUPS.map(({ reports, title }) => (
          <SitePanel.Group key={title ?? "overview"} title={title}>
            {reports.map((id) => <NavItem active={id === report} key={id} onSelect={() => open(id)}>{ANALYTICS_REPORTS[id].label}</NavItem>)}
          </SitePanel.Group>
        ))}
      </SitePanel.Root>
      <Report filters={filters} key={report} onFilters={setFilters} onNarrow={narrow} onOpen={follow} onOpenSettings={onOpenSettings} onOpenMessages={onOpenMessages} onPeriod={setPeriod} period={period} region={region} report={report} />
    </>
  );
}

type ReportProps = {
  filters: ReportFilters;
  onFilters: (filters: ReportFilters) => void;
  onNarrow: (key: ReportFilter, value: string) => void;
  onOpen: (report: AnalyticsReportId) => void;
  onOpenSettings: () => void;
  onOpenMessages?: OpenMessages;
  onPeriod: (period: Period) => void;
  period: Period;
  region: RefObject<HTMLElement | null>;
  report: AnalyticsReportId;
};

function Report({ filters, onFilters, onNarrow, onOpen, onOpenSettings, onOpenMessages, onPeriod, period, region, report }: ReportProps) {
  const { label, columns: allColumns } = ANALYTICS_REPORTS[report];
  const { from, to } = period;
  const query: ReportQuery = { report, from, to, filters };
  const { data, error, loading, retry } = useReport(query);
  const { hidden, toggle } = useHiddenColumns(report);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>(() => defaultSort(report));
  const [opened, setOpened] = useState<string>();
  const { tiles, toggle: toggleTile } = useTiles();
  const [charted, setCharted] = useState(report === "overview");
  // The provider's columns need its reports, and the platform's own need its count.
  const known = report !== "submissions" ? allColumns
    : allColumns.filter(({ key }) => data?.unavailable ? ["form", "submissions", "spam"].includes(key) : data?.forms || !["provider", "missed", "spam"].includes(key));
  const columns = known.filter(({ key }) => !hidden.includes(key));
  const lines = data ? reportLines(data) : [];
  const found = sortRows(searchRows(lines, columns, search), allColumns, sort);
  const problem = error ? requestProblem(error) : undefined;
  const searched = report === "submissions" ? "forms" : label.toLowerCase();
  const nothing = data && (report === "overview" ? !data.totals?.views && !data.totals?.submissions : !data.rows.length);
  const filtered = Object.keys(filters).length > 0;
  const connect = data?.unavailable ? <Unavailable code={data.unavailable} onOpenSettings={onOpenSettings} onRetry={retry} /> : undefined;

  // A form or page that has nothing in a new period closes, and opens again once it has.
  const detail = hasDetail(report) && opened !== undefined ? lines.find(({ row }) => row[allColumns[0].key] === opened) : undefined;
  const closing = useRef<string>(undefined);
  useEffect(() => {
    if (opened !== undefined || closing.current === undefined) return;
    const names = region.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [];
    ([...names].find(({ dataset }) => dataset.row === closing.current) ?? region.current)?.focus();
    closing.current = undefined;
  }, [opened, region]);

  /** The button that clears the filters goes with them, so focus moves to the report. */
  function clearFilters() {
    onFilters({});
    region.current?.focus();
  }

  return (
    <section aria-busy={loading} aria-label={label} className="flex min-h-0 min-w-0 flex-1 flex-col bg-cms-bg outline-none" data-list-region="" ref={region} tabIndex={-1}>
      <Toolbar.Root kind="assets" title={label}>
        <Toolbar.Title />
        <Toolbar.Actions>
          {report === "overview" ? (
            <SegmentedControl aria-label="Show as" onValueChange={(value) => setCharted(value === "chart")} value={charted ? "chart" : "table"}>
              <SegmentedControlItem icon={<ChartLineIcon size={14} />} label="Chart" value="chart" />
              <SegmentedControlItem icon={<TableIcon size={14} />} label="Table" value="table" />
            </SegmentedControl>
          ) : <Toolbar.Search aria-label={`Search ${searched}`} onChange={setSearch} placeholder={`Search ${searched}…`} value={search} />}
          <FilterMenu filters={filters} onChange={onFilters} period={period} />
          {charted ? <TilesMenu disabled={!data || Boolean(problem || nothing)} onToggle={toggleTile} tiles={tiles} /> : null}
          <PeriodPicker onChange={onPeriod} period={period} />
        </Toolbar.Actions>
      </Toolbar.Root>
      {problem ? <Problem {...problem} onOpenSettings={onOpenSettings} onRetry={retry} />
        : !data ? <Loading />
        : nothing && connect ? <ScrollArea className="min-h-0 flex-1" viewportClassName="p-4">{connect}</ScrollArea>
        : nothing ? (
          <div className="p-4">
            <EmptyState
              action={filtered ? <Button onClick={clearFilters}>Clear filters</Button> : null}
              description={filtered ? "Nothing matches these filters in this period." : "Choose a longer period. A new website can take a day to show its first visits."}
              icon={<ChartLineIcon size={16} />}
              title={`No ${report === "overview" ? "visits" : label.toLowerCase()} from ${periodDates(period)}`}
            />
          </div>
        ) : (
          <div className={cn("flex min-h-0 flex-1 transition-opacity", !detail && "flex-col", loading && "opacity-50")}>
            {charted ? <Overview connect={connect} data={data} filters={filters} onNarrow={onNarrow} onOpen={onOpen} tiles={tiles} /> : (
              <>
                {/* The same table all along, so opening a row beside it keeps the focus and the scroll. */}
                <div className={cn("flex min-h-0 flex-col overflow-y-auto overscroll-contain", detail ? "w-72 shrink-0" : "flex-1")}>
                  {report !== "submissions" || detail ? null : data.forms ? <FormsComparison before={data.before} forms={data.forms} onOpenMessages={onOpenMessages} /> : (
                    <Note action={filtered ? <Button onClick={clearFilters}>Clear filters</Button> : null}>
                      {filtered ? "With a filter on, these are only the submissions Google Analytics counted. A form doesn’t say which page, country or device it came from."
                        : "These are only the submissions Google Analytics counted. The website’s own count couldn’t be read."}
                    </Note>
                  )}
                  {data.unavailable && !detail ? <Note action={<UnavailableActions code={data.unavailable} onOpenSettings={onOpenSettings} onRetry={retry} />}>{unavailableText(data.unavailable).title}. {unavailableText(data.unavailable).description}</Note> : null}
                  {found.length ? (
                    // Under the comparison it keeps room for a few rows, and the page scrolls instead.
                    <div className={cn("flex flex-1 flex-col", report === "submissions" && !detail ? "min-h-56" : "min-h-0")}>
                      <ReportTable
                        columns={columns} days={data} from={data.forms && !data.unavailable ? "provider" : undefined} hidden={hidden} label={label} lines={found} onFilter={onNarrow} onOpen={hasDetail(report) ? setOpened : undefined}
                        onSort={setSort} onToggleColumn={toggle} opened={detail && opened} report={report} sort={sort}
                      />
                    </div>
                  ) : <p className="m-0 p-8 text-center text-ui text-cms-muted">Nothing matches “{search}”.</p>}
                </div>
                {detail && opened !== undefined && hasDetail(report) ? (
                  <RowDetail check={data.forms?.byForm[opened]} compared={!data.unavailable} days={data} filters={filters} key={opened} line={detail} onClose={() => { closing.current = opened; setOpened(undefined); }} onOpenMessages={onOpenMessages} report={report} value={opened} zone={data.forms?.zone} />
                ) : null}
              </>
            )}
          </div>
        )}
      {data && !problem && !charted && !(nothing && report === "overview") ? <Footer data={data} shown={found.length} /> : null}
    </section>
  );
}

function Footer({ data: { more, report, rows }, shown }: { data: AnalyticsReport; shown: number }) {
  return (
    <footer className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-4 border-t border-cms-line px-3 py-1 text-ui text-cms-subtle" data-toast-footer="">
      <RecordResultCount count={shown} noun={report === "overview" ? "day" : "row"} total={rows.length} />
      {more ? <span>Only the first {rows.length.toLocaleString("en")} are listed.</span> : null}
    </footer>
  );
}

function Loading() {
  return (
    <div className="grid gap-4 p-4" role="status">
      <span className="sr-only">Loading the report…</span>
      <Skeleton className="h-20 w-full" />
      <Skeleton className="h-56 w-full" />
    </div>
  );
}

/** Which totals show over the chart. The last one stays, and with six on, one has to go before another comes. */
function TilesMenu({ disabled, onToggle, tiles }: { disabled: boolean; onToggle: (key: string) => void; tiles: string[] }) {
  return (
    <Menu.Root>
      <Menu.Trigger aria-label="Tiles" disabled={disabled} render={<Button />}>
        <SquaresFourIcon aria-hidden="true" size={13} />
        <span className={Toolbar.compactLabelClass}>Tiles</span>
      </Menu.Trigger>
      <MenuPopup className="w-44">
        {MEASURES.map(({ key, label }) => {
          const on = tiles.includes(key);
          return (
            <Menu.CheckboxItem checked={on} className={menuItemClass} closeOnClick={false} disabled={on ? tiles.length === 1 : tiles.length >= MOST_TILES} key={key} onCheckedChange={() => onToggle(key)}>
              <span className="flex-1">{label}</span>
              <Menu.CheckboxItemIndicator className="text-cms-accent"><CheckIcon aria-hidden="true" size={13} /></Menu.CheckboxItemIndicator>
            </Menu.CheckboxItem>
          );
        })}
      </MenuPopup>
    </Menu.Root>
  );
}

const CONNECT: Record<string, { title: string; description: string }> = {
  analytics_not_connected: { title: "Connect Google Analytics to see reports", description: "Visits can already be recorded without this. An agency admin connects the reports in settings." },
  analytics_no_access: { title: "Google Analytics refused access", description: "The property must give Source’s reporting account the Editor role. Its address is in settings." },
  feature_disabled: { title: "Analytics is off for this website", description: "Ask your agency to turn it on." }
};

/** The rest are Google's own trouble, which passes. */
const unavailableText = (code: string) => CONNECT[code] ?? { title: "Google Analytics couldn’t be read", description: "Its numbers come back once it answers." };

type UnavailableProps = { code: string; onOpenSettings: () => void; onRetry: () => void };

function UnavailableActions({ code, onOpenSettings, onRetry }: UnavailableProps) {
  return <>{code in CONNECT ? <Button onClick={onOpenSettings}>Open settings</Button> : null}<Button onClick={onRetry}>Try again</Button></>;
}

function Unavailable({ code, onOpenSettings, onRetry }: UnavailableProps) {
  return (
    <EmptyState
      action={code === "feature_disabled" ? null : <UnavailableActions code={code} onOpenSettings={onOpenSettings} onRetry={onRetry} />}
      icon={<PlugsIcon size={16} />}
      {...unavailableText(code)}
    />
  );
}

/** What the numbers under it leave out. */
function Note({ action, children }: { action: ReactNode; children: ReactNode }) {
  return (
    <div className="flex shrink-0 items-center justify-between gap-4 border-b border-cms-line px-4 py-2 text-ui text-cms-muted">
      <p className="m-0">{children}</p>
      <span className="flex shrink-0 gap-1.5">{action}</span>
    </div>
  );
}

function Problem({ code, message, onOpenSettings, onRetry }: { code?: string; message: string; onOpenSettings: () => void; onRetry: () => void }) {
  if (!code || !(code in CONNECT)) return <LoadFailure error={message} noun="this report" onRetry={onRetry} />;
  return <ScrollArea className="min-h-0 flex-1" viewportClassName="p-4"><Unavailable code={code} onOpenSettings={onOpenSettings} onRetry={onRetry} /></ScrollArea>;
}
