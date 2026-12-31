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
  const between = `${pages.length - 4 + skipped} more`;
  return (<>
    {open ? <span className={cn("mt-1", quiet)}>Visited {pages.length + skipped} pages:</span> : (
      <ol aria-label="Pages visited" className="m-0 mt-1 flex list-none flex-wrap gap-x-1.5 gap-y-0.5 p-0">
        {(long ? [pages[0], null, ...pages.slice(-3)] : pages).map((path, index) => (
          <li className={cn("flex min-w-0", index ? "gap-1.5" : "gap-1")} key={index}>
            <span aria-hidden={index > 0} className={quiet}>{index ? "→" : "Visited:"}</span>
            {path === null ? <span className={quiet}>{between}</span> : <span className="min-w-0 wrap-anywhere" title={path}>{pageName(path)}</span>}
          </li>
        ))}
      </ol>
    )}
    {open ? (
      <ol aria-label="Pages visited" className="m-0 grid list-none gap-0.5 p-0">
        {pages.map((path, index) => (<Fragment key={index}>
          <li className="flex min-w-0 gap-2">
            <span className={cn("w-7 shrink-0 tabular-nums", quiet)}>{index ? index + skipped + 1 : 1}</span>
            <span className="min-w-0 wrap-anywhere" title={path}>{pageName(path)}</span>
          </li>
          {skipped && !index ? <li className={cn("flex gap-2", quiet)}><span className="w-7 shrink-0 tabular-nums">{skipped === 1 ? 2 : `2–${skipped + 1}`}</span>Not kept. A long visit keeps the first page and the latest {pages.length - 1}.</li> : null}
        </Fragment>))}
      </ol>
    ) : null}
    {long ? (
      <button aria-expanded={open} className={cn("mt-1 cursor-pointer justify-self-start rounded-cms-sm underline underline-offset-2 hover:text-cms-text", focusRing)} onClick={() => setOpen(!open)} type="button">
        {open ? "Hide the page list" : "Show the page list"}
      </button>
    ) : null}
  </>);
}
