import { Fragment, useState, type ReactNode } from "react";
import { cn } from "../../lib/class-names";
import { focusRing } from "../atoms/styles";

const quiet = "text-cms-muted";

/** One arrival: what brought them and when, what is known of it, and the pages they opened from there. */
export function Arrival({ children, date, details, name }: { children?: ReactNode; date?: string; details?: [label: string, value: string][]; name?: ReactNode }) {
  return (
    <div className="grid gap-0.5">
      {name ? <span><span className="font-medium">{name}</span>{date ? <span className={quiet}> · {date}</span> : null}</span> : null}
      {details?.map(([label, value]) => <span key={label}><span className={quiet}>{label}:</span> {value}</span>)}
      {children}
    </div>
  );
}

/** "Cooking with fire" for /journal/cooking-with-fire. An address without words stays as it is. */
function pageName(path: string): string {
  let last: string;
  try {
    last = decodeURIComponent(path.split("/").filter(Boolean).at(-1) ?? "");
  } catch {
    return path;
  }
  // A hidden mark could turn the text around.
  if (/\p{C}/u.test(last)) return path;
  if (path === "/" || /^\/[a-z]{2}(?:-[a-z]{2})?\/?$/i.test(path)) return last ? `Home (${last})` : "Home";
  const words = last.replace(/[-_]+/g, " ").trim();
  if (/^faqs?$/i.test(words)) return "FAQ";
  return /\p{L}{2}/u.test(words) ? words[0].toUpperCase() + words.slice(1) : path;
}

const SHORT = 6;

/** Pages in the order they were opened. A long visit first shows where it began and how it ended. */
export function VisitPages({ pages, skipped = 0 }: { pages: string[]; skipped?: number }) {
  const [open, setOpen] = useState(false);
  const long = pages.length > SHORT;
  const shown = !long ? pages : open ? null : [pages[0], null, ...pages.slice(-3)];
  const quietly = (text: string) => <span className={quiet}>{text}</span>;
  return (<>
    {long ? (
      <span className="mt-1 flex flex-wrap gap-x-1.5">
        {quietly(`Visited ${pages.length + skipped} pages ·`)}
        <button aria-expanded={open} className={cn("cursor-pointer rounded-cms-sm underline underline-offset-2 hover:text-cms-text", focusRing)} onClick={() => setOpen(!open)} type="button">
          {open ? "Hide the list" : "Show the list"}
        </button>
      </span>
    ) : null}
    {shown ? (
      <ol aria-label="Pages visited" className={cn("m-0 flex list-none flex-wrap gap-x-1.5 gap-y-0.5 p-0", !long && "mt-1")}>
        {shown.map((path, index) => (
          <li className={cn("flex min-w-0", index ? "gap-1.5" : "gap-1")} key={index}>
            {index ? <span aria-hidden className={quiet}>→</span> : long ? null : quietly("Visited:")}
            {path === null ? <span aria-label="more pages" className={quiet}>…</span> : <span className="min-w-0 wrap-anywhere" title={path}>{pageName(path)}</span>}
          </li>
        ))}
      </ol>
    ) : (
      <ol aria-label="Pages visited" className="m-0 mt-1 grid list-none gap-1 p-0">
        {pages.map((path, index) => (<Fragment key={index}>
          <li className="flex min-w-0 gap-2">
            <span className={cn("w-7 shrink-0 tabular-nums", quiet)}>{index ? index + skipped + 1 : 1}</span>
            <span className="min-w-0 wrap-anywhere" title={path}>{pageName(path)}</span>
          </li>
          {skipped && !index ? <li className={cn("flex gap-2", quiet)}><span className="w-7 shrink-0 tabular-nums">{skipped === 1 ? 2 : `2–${skipped + 1}`}</span>Not recorded. A long visit keeps only the first page and the latest ones.</li> : null}
        </Fragment>))}
      </ol>
    )}
  </>);
}
