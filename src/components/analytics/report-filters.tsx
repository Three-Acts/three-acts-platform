import { Menu } from "@base-ui/react/menu";
import { CaretRightIcon, CheckIcon, FunnelIcon } from "@phosphor-icons/react";
import { ANALYTICS_REPORTS, type AnalyticsReportId, type ReportFilter } from "@three-acts/sdk/analytics";
import type { ReportFilters, ReportQuery } from "../../cms/analytics";
import { cn } from "../../lib/class-names";
import { Button, menuItemClass, MenuPopup } from "../atoms";
import { compactLabelClass, SearchChip } from "../workspace/toolbar";
import { cellText } from "./report-values";
import { useReport } from "./use-report";

/** Each filter, and the report that lists its values. */
const FILTERS: Array<{ key: ReportFilter; label: string; report: AnalyticsReportId }> = [
  { key: "page", label: "Page", report: "pages" },
  { key: "source", label: "Source", report: "sources" },
  { key: "country", label: "Country", report: "countries" },
  { key: "device", label: "Device", report: "devices" },
  { key: "language", label: "Browser language", report: "languages" }
];

const valueText = (key: ReportFilter, value: string) => cellText({ key, label: "", format: "text" }, { [key]: value });

type Props = {
  filters: ReportFilters;
  onChange: (filters: ReportFilters) => void;
  period: Pick<ReportQuery, "from" | "to">;
};

export function FilterMenu({ filters, onChange, period }: Props) {
  const applied = Object.keys(filters).length;
  return (
    <Menu.Root>
      <Menu.Trigger aria-label={applied ? `Filter, ${applied} applied` : "Filter"} render={<Button count={applied} />}>
        <FunnelIcon aria-hidden="true" size={13} />
        <span className={compactLabelClass}>Filter</span>
      </Menu.Trigger>
      <MenuPopup className="w-48">
        {FILTERS.map(({ key, label, report }) => (
          <Menu.SubmenuRoot key={key}>
            <Menu.SubmenuTrigger className={cn(menuItemClass, "data-popup-open:bg-cms-raised")}>
              <span className="flex-1">{label}</span>
              {filters[key] ? <CheckIcon aria-hidden="true" className="text-cms-accent" size={13} /> : null}
              <CaretRightIcon aria-hidden="true" className="text-cms-subtle" size={12} />
            </Menu.SubmenuTrigger>
            <MenuPopup align="start" className="w-60" sideOffset={2}>
              <Values filters={filters} name={key} onChange={onChange} period={period} report={report} />
            </MenuPopup>
          </Menu.SubmenuRoot>
        ))}
      </MenuPopup>
    </Menu.Root>
  );
}

/** Loads when its menu opens. The other filters stay on, so no choice leads to an empty report. */
function Values({ filters, name, onChange, period: { from, to }, report }: Props & { name: ReportFilter; report: AnalyticsReportId }) {
  const { [name]: current = "", ...others } = filters;
  const { data, error } = useReport({ report, from, to, filters: others });
  const names = [...new Set((data?.rows ?? []).map((row) => String(row[name])).filter(Boolean))].slice(0, 50);
  return (
    <>
      {/* "All" is there at once, so the keyboard has somewhere to go while the rest load. */}
      <Menu.RadioGroup aria-label={ANALYTICS_REPORTS[report].label} onValueChange={(value: string) => onChange(value ? { ...others, [name]: value } : others)} value={current}>
        {["", ...names].map((value) => (
          <Menu.RadioItem className={menuItemClass} closeOnClick key={value} value={value}>
            <span className="min-w-0 flex-1 truncate">{value ? valueText(name, value) : "All"}</span>
            <Menu.RadioItemIndicator className="shrink-0 text-cms-accent"><CheckIcon aria-hidden="true" size={13} /></Menu.RadioItemIndicator>
          </Menu.RadioItem>
        ))}
      </Menu.RadioGroup>
      {names.length ? null : <p className="m-0 px-2 py-1.5 text-cms-muted" role="status">{error ? "Couldn’t load the choices." : data ? "Nothing to choose from." : "Loading…"}</p>}
    </>
  );
}

export function FilterChips({ filters, onChange }: Pick<Props, "filters" | "onChange">) {
  const applied = FILTERS.filter(({ key }) => filters[key]);
  if (!applied.length) return null;
  return (
    <div aria-label="Filters" className="flex flex-wrap items-center gap-1.5 border-b border-cms-line px-3 py-1.5" role="group">
      {applied.map(({ key, label }) => (
        <SearchChip
          key={key}
          label={label}
          onClear={() => onChange(Object.fromEntries(Object.entries(filters).filter(([name]) => name !== key)))}
          query={valueText(key, filters[key]!)}
        />
      ))}
      {applied.length > 1 ? <Button onClick={() => onChange({})} variant="ghost">Clear all</Button> : null}
    </div>
  );
}
