import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** What a pointer is carrying within Assets. Files from the computer are not part of this. */
export type Carried = { assets: string[] } | { folder: string };

export type FolderDrag = {
  badge: ReactNode;
  /** Put on anything that can be carried: `onPointerDown={(event) => drag.press(event, …)}`. */
  press: (event: ReactPointerEvent, carried: Carried) => void;
};

type FolderDragOptions = {
  /** Whether what is being carried can go here. */
  accepts: (carried: Carried, folder: string) => boolean;
  drop: (carried: Carried, folder: string) => void;
  /** What the pointer says it is carrying. */
  label: (carried: Carried) => string;
};

/** How far a pointer moves before a press becomes a drag. */
const THRESHOLD = 5;
const EDGE = 48;
const GRABBING = ["cursor-grabbing", "**:cursor-grabbing"];

/**
 * Carries files and folders to a folder with the pointer. It doesn't use the
 * browser's own dragging, which some browsers never start from a button. A
 * place to drop is any element with `data-drop-folder`, and gets
 * `data-drop-over` while something can be let go there. Touch scrolls instead.
 */
export function useFolderDrag(options: FolderDragOptions): FolderDrag {
  const latest = useRef(options);
  useEffect(() => { latest.current = options; });
  const [carrying, setCarrying] = useState<string | null>(null);
  const badge = useRef<HTMLDivElement>(null);
  const stop = useRef<() => void>(undefined);
  const pointer = useRef({ x: 0, y: 0 });
  useEffect(() => () => stop.current?.(), []);

  const place = () => {
    if (badge.current) badge.current.style.transform = `translate(${pointer.current.x + 12}px, ${pointer.current.y + 12}px)`;
  };
  useEffect(place, [carrying]);

  function press(event: ReactPointerEvent, carried: Carried) {
    if (event.button !== 0 || event.ctrlKey || event.pointerType === "touch") return;
    const { clientX, clientY, pointerId } = event;
    const controller = new AbortController();
    const { signal } = controller;
    let started = false;
    let frame = 0;
    let over: HTMLElement | null = null;

    const aim = () => {
      const place = document.elementFromPoint(pointer.current.x, pointer.current.y)?.closest<HTMLElement>("[data-drop-folder]") ?? null;
      const next = place && latest.current.accepts(carried, place.dataset.dropFolder!) ? place : null;
      if (next === over) return;
      over?.removeAttribute("data-drop-over");
      next?.setAttribute("data-drop-over", "");
      over = next;
    };
    const scroll = () => {
      const { x, y } = pointer.current;
      const viewport = document.elementFromPoint(x, y)?.closest("[data-scroll-viewport]");
      if (viewport) {
        const { bottom, top } = viewport.getBoundingClientRect();
        const step = y < top + EDGE ? -10 : y > bottom - EDGE ? 10 : 0;
        if (step) viewport.scrollBy(0, step);
      }
      aim();
      frame = requestAnimationFrame(scroll);
    };
    const finish = (drop: boolean) => {
      controller.abort();
      cancelAnimationFrame(frame);
      stop.current = undefined;
      if (!started) return;
      if (drop) aim();
      over?.removeAttribute("data-drop-over");
      document.documentElement.classList.remove(...GRABBING);
      setCarrying(null);
      // The click that ends a drag doesn't open what was carried.
      window.addEventListener("click", (click) => { click.preventDefault(); click.stopPropagation(); }, { capture: true, once: true, signal: AbortSignal.timeout(50) });
      if (drop && over) latest.current.drop(carried, over.dataset.dropFolder!);
    };
    stop.current?.();
    stop.current = () => finish(false);

    window.addEventListener("pointermove", (move) => {
      if (move.pointerId !== pointerId) return;
      pointer.current = { x: move.clientX, y: move.clientY };
      if (!started) {
        if (Math.hypot(move.clientX - clientX, move.clientY - clientY) < THRESHOLD) return;
        started = true;
        window.getSelection()?.removeAllRanges();
        document.documentElement.classList.add(...GRABBING);
        setCarrying(latest.current.label(carried));
        frame = requestAnimationFrame(scroll);
      }
      place();
    }, { signal });
    window.addEventListener("pointerup", (up) => { if (up.pointerId === pointerId) finish(true); }, { signal });
    window.addEventListener("pointercancel", (cancel) => { if (cancel.pointerId === pointerId) finish(false); }, { signal });
    window.addEventListener("blur", () => finish(false), { signal });
    window.addEventListener("selectstart", (select) => select.preventDefault(), { signal });
    // The browser's own dragging would take the pointer away.
    window.addEventListener("dragstart", (native) => native.preventDefault(), { capture: true, signal });
    window.addEventListener("keydown", (key) => {
      if (key.key !== "Escape" || !started) return;
      key.preventDefault();
      key.stopPropagation();
      finish(false);
    }, { capture: true, signal });
  }

  return {
    press,
    /** Follows the pointer and says what it carries. */
    badge: carrying === null ? null : createPortal(
      <div className="pointer-events-none fixed left-0 top-0 z-50 max-w-60 truncate rounded-cms bg-cms-accent px-2 py-1 text-ui text-cms-accent-ink" data-carried="" ref={badge}>{carrying}</div>,
      document.body
    )
  };
}
