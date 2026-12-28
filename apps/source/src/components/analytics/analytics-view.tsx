import { useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { Menu } from "@base-ui/react/menu";
import { ChartLineIcon, CheckIcon, ColumnsIcon, DownloadIcon, PlugsIcon, TableIcon } from "@phosphor-icons/react";
import { ANALYTICS_REPORTS, isAnalyticsReport, type AnalyticsReport, type AnalyticsReportId, type ReportColumn, type ReportFilter } from "@three-acts/sdk/analytics";
import type { ReportFilters, ReportQuery } from "../../cms/analytics";
import { requestProblem } from "../../cms/errors";
import { cn } from "../../lib/class-names";
import { toCsv } from "../../lib/csv";
import { downloadCsv } from "../../lib/export-records";
import { Button, menuItemClass, MenuPopup, NavItem, ScrollArea, SegmentedControl, SegmentedControlItem, Skeleton } from "../atoms";
import { EmptyState } from "../dashboard/empty-state";
import * as SitePanel from "../site/site-panel";
import { RecordResultCount } from "../workspace/record-filters";
import { LoadFailure } from "../workspace/record-table";
import * as Toolbar from "../workspace/toolbar";
import { Overview } from "./overview";
import { periodDates, presetPeriod, type Period } from "./period";
import { PeriodPicker } from "./period-picker";
import { FilterChips, FilterMenu } from "./report-filters";
import { ReportTable } from "./report-table";
import { exportTable, searchRows, sortRows, type Sort } from "./report-values";
import { useHiddenColumns } from "./use-hidden-columns";
import { useReport } from "./use-report";

const GROUPS: Array<{ title?: string; reports: AnalyticsReportId[] }> = [
  { reports: ["overview"] },
  { title: "Visitors", reports: ["sources", "countries", "devices", "languages"] },
  { title: "Behaviour", reports: ["pages", "scroll", "clicks", "forms"] }
];

/** The report in `#analytics/<report>`. */
function openingReport(): AnalyticsReportId {
  const [area, report] = window.location.hash.replace(/^#/, "").split("/");
  return area === "analytics" && isAnalyticsReport(report) ? report : "overview";
}

/** The number a report is ordered by until someone picks another. Days run in order. */
const defaultSort = (report: AnalyticsReportId): Sort => ({ key: report === "overview" ? "date" : ANALYTICS_REPORTS[report].columns.find(({ format }) => format !== "text")!.key, descending: true });

export function AnalyticsView({ onOpenSettings }: { onOpenSettings: () => void }) {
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
      <Report filters={filters} key={report} onFilters={setFilters} onNarrow={narrow} onOpen={follow} onOpenSettings={onOpenSettings} onPeriod={setPeriod} period={period} region={region} report={report} />
    </>
  );
}

type ReportProps = {
  filters: ReportFilters;
  onFilters: (filters: ReportFilters) => void;
  onNarrow: (key: ReportFilter, value: string) => void;
  onOpen: (report: AnalyticsReportId) => void;
  onOpenSettings: () => void;
  onPeriod: (period: Period) => void;
  period: Period;
  region: RefObject<HTMLElement | null>;
  report: AnalyticsReportId;
};

function Report({ filters, onFilters, onNarrow, onOpen, onOpenSettings, onPeriod, period, region, report }: ReportProps) {
  const { label, columns: allColumns } = ANALYTICS_REPORTS[report];
  const { from, to } = period;
  const query: ReportQuery = { report, from, to, filters };
  const { data, error, loading, retry } = useReport(query);
  const { hidden, toggle } = useHiddenColumns(report);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>(() => defaultSort(report));
  const [charted, setCharted] = useState(report === "overview");
  const columns = allColumns.filter(({ key }) => !hidden.includes(key));
  const found = data ? sortRows(searchRows(data.rows, columns, search), allColumns, sort) : [];
  const problem = error ? requestProblem(error) : undefined;
  const nothing = data && (report === "overview" ? !data.totals?.views : !data.rows.length);

  /** The button that removes a filter goes with it, so focus moves to the report. */
  function removeFilter(next: ReportFilters) {
    onFilters(next);
    region.current?.focus();
  }

  function download() {
    const { headers, rows } = exportTable(columns, found);
    downloadCsv(`analytics-${report}-${from}-to-${to}.csv`, toCsv(headers, rows));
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
          ) : <Toolbar.Search aria-label={`Search ${label.toLowerCase()}`} onChange={setSearch} value={search} />}
          <FilterMenu filters={filters} onChange={onFilters} period={period} />
          {charted ? null : <ColumnsMenu columns={allColumns} hidden={hidden} onToggle={toggle} />}
          <Button disabled={!found.length} onClick={download}>
            <DownloadIcon aria-hidden="true" size={13} />
            <span className={Toolbar.compactLabelClass}>Export</span>
          </Button>
          <PeriodPicker onChange={onPeriod} period={period} />
        </Toolbar.Actions>
      </Toolbar.Root>
      <FilterChips filters={filters} onChange={removeFilter} />
      {report === "scroll" ? <p className="m-0 border-b border-cms-line px-3 py-2 text-ui text-cms-muted">How far down the page people got, as a share of its views.</p> : null}
      {problem ? <Problem {...problem} onOpenSettings={onOpenSettings} onRetry={retry} />
        : !data ? <Loading />
        : nothing ? (
          <div className="p-4">
            <EmptyState
              action={Object.keys(filters).length ? <Button onClick={() => removeFilter({})}>Clear filters</Button> : null}
              description={Object.keys(filters).length ? "Nothing matches these filters in this period." : "Choose a longer period. A new website can take a day to show its first visits."}
              icon={<ChartLineIcon size={16} />}
              title={`No ${report === "overview" ? "visits" : label.toLowerCase()} from ${periodDates(period)}`}
            />
          </div>
        ) : (
          <div className={cn("flex min-h-0 flex-1 flex-col transition-opacity", loading && "opacity-50")}>
            {charted ? <Overview data={data} filters={filters} onNarrow={onNarrow} onOpen={onOpen} period={period} /> : found.length ? (
              <ReportTable columns={columns} heat={report === "scroll"} label={label} onFilter={onNarrow} onSort={setSort} rows={found} sort={sort} />
            ) : <p className="m-0 p-8 text-center text-ui text-cms-muted">Nothing matches “{search}”.</p>}
          </div>
        )}
      {data && !problem ? <Footer data={data} shown={charted ? undefined : found.length} /> : null}
    </section>
  );
}

function Footer({ data: { more, report, rows }, shown }: { data: AnalyticsReport; shown?: number }) {
  return (
    <footer className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-4 border-t border-cms-line px-3 py-1 text-ui text-cms-subtle" data-toast-footer="">
      {shown === undefined ? null : <RecordResultCount count={shown} noun={report === "overview" ? "day" : "row"} total={rows.length} />}
      {more ? <span>Only the first {rows.length.toLocaleString("en")} are listed.</span> : null}
      <span className="ml-auto">From Google Analytics. Where the website asks for consent, only visitors who agree are counted.</span>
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

function ColumnsMenu({ columns: [, ...columns], hidden, onToggle }: { columns: readonly ReportColumn[]; hidden: string[]; onToggle: (key: string) => void }) {
  return (
    <Menu.Root>
      <Menu.Trigger aria-label="Columns" render={<Button />}>
        <ColumnsIcon aria-hidden="true" size={13} />
        <span className={Toolbar.compactLabelClass}>Columns</span>
      </Menu.Trigger>
      <MenuPopup className="w-44">
        {columns.map(({ key, label }) => (
          <Menu.CheckboxItem checked={!hidden.includes(key)} className={menuItemClass} closeOnClick={false} key={key} onCheckedChange={() => onToggle(key)}>
            <span className="flex-1">{label}</span>
            <Menu.CheckboxItemIndicator className="text-cms-accent"><CheckIcon aria-hidden="true" size={13} /></Menu.CheckboxItemIndicator>
          </Menu.CheckboxItem>
        ))}
      </MenuPopup>
    </Menu.Root>
  );
}

const CONNECT: Record<string, { title: string; description: string }> = {
  analytics_not_connected: { title: "Connect Google Analytics to see reports", description: "Visits can already be recorded without this. An agency admin connects the reports in settings." },
  analytics_no_access: { title: "Google Analytics refused access", description: "The property must give Source’s reporting account Viewer access. Its address is in settings." },
  feature_disabled: { title: "Analytics is off for this website", description: "Ask your agency to turn it on." }
};

function Problem({ code, message, onOpenSettings, onRetry }: { code?: string; message: string; onOpenSettings: () => void; onRetry: () => void }) {
  const connect = code ? CONNECT[code] : undefined;
  if (!connect) return <LoadFailure error={message} noun="this report" onRetry={onRetry} />;
  return (
    <ScrollArea className="min-h-0 flex-1" viewportClassName="p-4">
      <EmptyState
        action={code === "feature_disabled" ? null : <><Button onClick={onOpenSettings} variant="primary">Open settings</Button><Button onClick={onRetry}>Try again</Button></>}
        icon={<PlugsIcon size={16} />}
        {...connect}
      />
    </ScrollArea>
  );
}
