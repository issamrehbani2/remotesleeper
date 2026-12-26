"use client";

import { useEffect, useRef } from "react";

const GAP = 14;
const EDGE = 12;
/** Kept free at the bottom for the message that says how a change went. */
const MESSAGE = 68;
/** How much taller a card gets when one of its rows opens, less what is open already. */
function growth(card: HTMLElement) {
  const list = card.querySelector<HTMLElement>("[data-grow]");
  if (!list) return 0;
  const open = [...list.querySelectorAll<HTMLElement>("[data-fold]")].reduce((sum, part) => sum + part.offsetHeight, 0);
  return Math.max(0, Number(list.dataset.grow) - open);
}

/** Frames spent finding the subject, while the calendar changes day or size. */
const SETTLE = 20;

type PopoverProps = {
  label: string;
  /** Finds what it points at. Looked up again as the calendar scrolls or redraws. */
  anchor: () => Element | null;
  /** Under its anchor, for buttons. Otherwise beside it. */
  below?: boolean;
  /** Moves the keyboard focus in, when the user opened it. */
  takeFocus?: boolean;
  hidden?: boolean;
  onClose: () => void;
  children: React.ReactNode;
};

/** A card attached to something on screen. On a phone it is a sheet at the bottom. */
export default function Popover({ label, anchor, below = false, takeFocus = false, hidden = false, onClose, children }: PopoverProps) {
  const box = useRef<HTMLDivElement>(null);
  const tail = useRef<HTMLSpanElement>(null);
  const find = useRef(anchor);
  const close = useRef(onClose);
  useEffect(() => {
    find.current = anchor;
    close.current = onClose;
  });

  // The calendar moves its events without telling anyone, so follow the anchor frame by frame.
  useEffect(() => {
    if (hidden) return;
    let frame = 0;
    let last = "";
    let settle = 0;
    const place = () => {
      frame = requestAnimationFrame(place);
      const card = box.current;
      if (!card || !tail.current) return;
      if (window.innerWidth < 768) {
        // The calendar makes room above the sheet, then shows what it is about.
        const sheet = `sheet ${card.offsetHeight}`;
        if (last !== sheet) {
          card.style.left = card.style.top = "";
          tail.current.style.display = "none";
          document.documentElement.style.setProperty("--sheet", `${card.offsetHeight}px`);
          last = sheet;
          settle = 0;
        }
        // It may take a moment to appear, when the day changes too.
        const about = below ? null : find.current();
        if (about && settle < SETTLE) {
          settle += 1;
          about.scrollIntoView({ block: "start" });
        }
        return;
      }
      // A preview can move the anchor. Following it would pull the button away from the
      // mouse, which ends the preview, and so on. The first moments are for finding it.
      settle += 1;
      // It only makes way when it would run off the screen.
      if (settle > SETTLE && card.matches(":hover")) {
        const over = card.offsetTop + card.offsetHeight + growth(card) - (window.innerHeight - EDGE);
        if (over > 0 && card.offsetTop > EDGE) {
          card.style.top = `${Math.max(EDGE, card.offsetTop - over)}px`;
          last = "";
        }
        return;
      }
      const subject = find.current();
      const target = subject?.getBoundingClientRect();
      // Beside the whole day, so that what changes in it stays in sight.
      const day = (subject?.closest(".fc-timegrid-col") ?? subject)?.getBoundingClientRect();
      const { offsetWidth: width, offsetHeight: height } = card;
      const fit = (value: number, size: number, room: number) => Math.max(EDGE, Math.min(value, room - size - EDGE));
      let left = window.innerWidth - width - EDGE;
      let top = 140;
      let point: { left: number; top: number } | null = null;
      if (target && below) {
        left = fit(target.left + target.width / 2 - width / 2, width, window.innerWidth);
        top = target.bottom + GAP;
        point = { left: target.left + target.width / 2 - left, top: 0 };
      } else if (target && day) {
        // On the left if it fits, as a change to a night often reaches the nights after it.
        const onRight = day.left - GAP - width < EDGE && day.right + GAP + width + EDGE <= window.innerWidth;
        left = onRight ? day.right + GAP : Math.max(EDGE, day.left - GAP - width);
        // With room for a row to open, so that it doesn't have to move under the mouse.
        top = fit(target.top, height + growth(card), window.innerHeight - MESSAGE);
        const middle = Math.min(target.top + 28, target.bottom - 4) - top;
        if (onRight || day.left - GAP - width >= EDGE) {
          point = { left: onRight ? 0 : width, top: Math.max(24, Math.min(middle, height - 24)) };
        }
      }
      const next = [left, top, point?.left, point?.top].join();
      if (next === last) return;
      last = next;
      card.style.left = `${left}px`;
      card.style.top = `${top}px`;
      tail.current.style.display = point ? "block" : "none";
      if (point) {
        tail.current.style.left = `${point.left}px`;
        tail.current.style.top = `${point.top}px`;
      }
    };
    place();
    return () => {
      cancelAnimationFrame(frame);
      document.documentElement.style.removeProperty("--sheet");
    };
  }, [hidden, below]);

  useEffect(() => {
    if (hidden) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && close.current();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hidden]);

  useEffect(() => {
    if (!hidden && takeFocus) box.current?.focus({ preventScroll: true });
  }, [hidden, takeFocus]);

  return (
    <div
      ref={box}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      className={`fixed z-30 w-full text-white outline-none max-md:inset-x-0 max-md:bottom-0 md:w-[384px] ${hidden ? "hidden" : ""}`}
    >
      <span ref={tail} aria-hidden="true" className="absolute hidden h-5 w-5 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[4px] bg-[#340C14]" />
      <div className="relative max-h-[60svh] overflow-y-auto rounded-t-[22px] bg-[#340C14] p-5 text-[17px] leading-snug shadow-[0_18px_50px_rgba(29,6,11,.45)] md:max-h-[calc(100svh-24px)] md:rounded-[18px]">
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="absolute top-2.5 right-2.5 h-10 w-10 rounded-full text-2xl leading-none text-[#EBD9DC] hover:bg-[#5C2430] focus-visible:outline-2 focus-visible:outline-[#FFC44D]"
        >
          ×
        </button>
        {children}
      </div>
    </div>
  );
}
