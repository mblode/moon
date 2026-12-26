"use client";

import { useImperativeHandle, useLayoutEffect, useRef } from "react";

/**
 * Time runs sideways, in the manner of the iOS Weather moon view.
 *
 * One native scroller covers the moon and the readout, so touch and trackpads get
 * the browser's own momentum and stop at each end. On an iPhone that is Apple's.
 * The ruler is only a picture of where that scroller is.
 *
 * Time is continuous: nothing snaps, and you can stop at any moment. The moon can
 * take that because moon-app.tsx holds the viewpoint still; without it the disk
 * would tumble once a day as the earth turns.
 */
const DAY_PX = 56;
const DAY_MS = 86_400_000;
const RANGE_DAYS = 730;

/** What a UIScrollView keeps of its speed each millisecond, at Apple's normal
    deceleration rate. A mouse drag has no momentum of its own, so it gets this. */
const DECELERATION = 0.998;
/** How far a speed of 1px/ms carries before it runs out. */
const COAST_PX = -1 / Math.log(DECELERATION);
/** Movement older than this says nothing about how fast you let go. */
const FLICK_MS = 100;
/** A trackpad flick keeps sending wheel events; a gap this long means it is over. */
const WHEEL_GAP_MS = 150;

/** Scroll position that centres a moment, and its inverse. Neither depends on the
    scroller's width, so rotating a phone cannot change the date. */
const scrollForDay = (day: number) => (day + RANGE_DAYS) * DAY_PX;
const dayForScroll = (scrollLeft: number) => {
  const px = scrollLeft - scrollForDay(0);
  // Browsers round scrollLeft to their own pixels, and now has to be exactly now.
  const day = Math.abs(px) < 1 ? 0 : px / DAY_PX;
  return Math.min(RANGE_DAYS, Math.max(-RANGE_DAYS, day));
};

/** Labels either side of the needle: more than fit, so a flick stays covered. */
const LABEL_REACH = 20;

export interface ScrubberHandle {
  /** Straight there. For the keyboard. */
  jumpTo: (day: number) => void;
  /** Travel there, through every phase in between. */
  glideTo: (day: number) => void;
}

function drawRuler(ruler: HTMLElement | null, scrollLeft: number) {
  ruler?.style.setProperty("--labels", `${-scrollLeft}px`);
}

interface ScrubberProps {
  onDayChange: (day: number) => void;
  ref: React.Ref<ScrubberHandle>;
  ruler: React.RefObject<HTMLDivElement | null>;
}

/** The invisible scroll surface. Fills its nearest positioned ancestor. */
export function TimeScrubber({ onDayChange, ref, ruler }: ScrubberProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const frame = useRef(0);
  const lastWheel = useRef(Number.NEGATIVE_INFINITY);
  const drag = useRef<{
    left: number;
    on: boolean;
    trail: { at: number; x: number }[];
    x: number;
    y: number;
  }>(null);

  // A flick keeps its momentum after the finger has gone, and iOS adds it to
  // whatever sets scrollLeft, which carried "back to now" past now. A scroller
  // that cannot scroll has none, and can still be moved from here.
  const setHeld = (on: boolean) => {
    if (scroller.current) {
      scroller.current.style.overflowX = on ? "hidden" : "";
    }
  };

  const stop = () => {
    cancelAnimationFrame(frame.current);
    setHeld(false);
  };

  const jumpTo = (day: number) => {
    stop();
    if (scroller.current) {
      setHeld(true);
      scroller.current.scrollLeft = scrollForDay(day);
      frame.current = requestAnimationFrame(() => setHeld(false));
    }
  };

  // scroll-behavior: smooth gives no say over duration, and two years under it
  // takes an age.
  const glideTo = (day: number) => {
    const el = scroller.current;
    if (!el) {
      return;
    }
    const from = el.scrollLeft;
    const distance = scrollForDay(day) - from;
    if (
      Math.abs(distance) < 2 ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      jumpTo(day);
      return;
    }
    stop();
    setHeld(true);
    // Grows with distance, but capped so the far end still feels brisk.
    const duration = Math.min(
      700,
      Math.max(280, Math.sqrt(Math.abs(distance)) * 10)
    );
    const started = performance.now();
    const step = (now: number) => {
      // A frame can be stamped earlier than the press that asked for it.
      const t = Math.min(1, Math.max(0, (now - started) / duration));
      // easeOutQuart: leaves quickly, settles softly.
      el.scrollLeft = from + distance * (1 - (1 - t) ** 4);
      // Stay there until the flick that was under way has died down.
      if (t < 1 || now - lastWheel.current < WHEEL_GAP_MS) {
        frame.current = requestAnimationFrame(step);
      } else {
        setHeld(false);
      }
    };
    frame.current = requestAnimationFrame(step);
  };

  /** Carry on at this speed, in px/ms, and slow down the way iOS does. */
  const coast = (speed: number) => {
    const el = scroller.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return;
    }
    stop();
    const from = el.scrollLeft;
    const distance = speed * COAST_PX;
    const started = performance.now();
    const step = (now: number) => {
      const left = DECELERATION ** Math.max(0, now - started);
      el.scrollLeft = from + distance * (1 - left);
      if (Math.abs(distance * left) > 0.5) {
        frame.current = requestAnimationFrame(step);
      }
    };
    frame.current = requestAnimationFrame(step);
  };

  useImperativeHandle(ref, () => ({ glideTo, jumpTo }));

  // Before paint, so the first thing on screen is today and not two years ago.
  useLayoutEffect(() => {
    if (scroller.current) {
      scroller.current.scrollLeft = scrollForDay(0);
      drawRuler(ruler.current, scroller.current.scrollLeft);
    }
    return () => cancelAnimationFrame(frame.current);
  }, [ruler]);

  // A mouse cannot drag a scroll container. Touch is left to the browser, which
  // already has momentum.
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    stop();
    if (e.pointerType !== "touch" && e.button === 0) {
      drag.current = {
        left: e.currentTarget.scrollLeft,
        on: false,
        trail: [],
        x: e.clientX,
        y: e.clientY,
      };
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) {
      return;
    }
    const dx = e.clientX - d.x;
    if (!d.on) {
      if (Math.abs(dx) < 4 || Math.abs(dx) <= Math.abs(e.clientY - d.y)) {
        return;
      }
      d.on = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    // Always keep the last one: a slow machine sends them further apart.
    d.trail = d.trail.filter(
      ({ at }, i) => i === d.trail.length - 1 || e.timeStamp - at < FLICK_MS
    );
    d.trail.push({ at: e.timeStamp, x: e.clientX });
    e.currentTarget.scrollLeft = d.left - dx;
  };

  const onPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    const first = d?.trail[0];
    const last = d?.trail.at(-1);
    // A mouse that stopped before letting go stays put.
    if (
      first &&
      last &&
      last.at > first.at &&
      e.timeStamp - last.at < FLICK_MS
    ) {
      coast((first.x - last.x) / (last.at - first.at));
    }
  };

  return (
    // Hidden from assistive tech, and out of the tab order, because the ruler
    // carries the accessible control. touch-manipulation lets the browser lock
    // to an axis, so a vertical swipe still scrolls the page.
    <div
      aria-hidden="true"
      className="absolute inset-0 flex cursor-grab touch-manipulation [scrollbar-width:none] overflow-x-auto overflow-y-hidden overscroll-x-contain select-none active:cursor-grabbing [&::-webkit-scrollbar]:hidden"
      data-testid="scrubber"
      onPointerCancel={onPointerEnd}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onScroll={(e) => {
        const { scrollLeft } = e.currentTarget;
        drawRuler(ruler.current, scrollLeft);
        onDayChange(dayForScroll(scrollLeft));
      }}
      onWheel={(e) => {
        lastWheel.current = performance.now();
        // Takes over from a coasting drag, but not from "back to now".
        if (!e.currentTarget.style.overflowX) {
          stop();
        }
      }}
      ref={scroller}
      tabIndex={-1}
    >
      {/* Two years either way, and room for each end to reach the needle. */}
      <div
        className="box-content shrink-0"
        style={{ paddingInline: "50%", width: RANGE_DAYS * 2 * DAY_PX }}
      />
    </div>
  );
}

interface MarksProps {
  baseMs: number;
  /** The whole day nearest the needle, so these redraw once a day of travel and
      not on every frame of a scroll. */
  centre: number;
  timeZone?: string;
}

function Marks({ baseMs, centre, timeZone }: MarksProps) {
  const weekday = new Intl.DateTimeFormat(undefined, {
    timeZone,
    weekday: "short",
  });
  const dayNum = new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    timeZone,
  });
  const marks = [];
  const last = Math.min(RANGE_DAYS, centre + LABEL_REACH);
  for (let d = Math.max(-RANGE_DAYS, centre - LABEL_REACH); d <= last; d += 1) {
    const date = new Date(baseMs + d * DAY_MS);
    marks.push(
      <div
        className="absolute top-0 flex -translate-x-1/2 flex-col items-center"
        key={d}
        style={{ left: scrollForDay(d) }}
      >
        <span className="bg-foreground/40 h-3 w-px" />
        <span className="text-muted-foreground mt-1 text-[0.6875rem] whitespace-nowrap">
          {d === 0 ? "Now" : `${weekday.format(date)} ${dayNum.format(date)}`}
        </span>
      </div>
    );
  }
  return marks;
}

interface RulerProps {
  baseMs: number | null;
  day: number;
  onDayChange: (day: number) => void;
  ref: React.Ref<HTMLDivElement>;
  /** Where the viewer is, so the ruler names the same day as the readout. */
  timeZone?: string;
}

const KEY_STEPS: Record<string, number> = {
  ArrowDown: -1,
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: 1,
  PageDown: -7,
  PageUp: 7,
};

export function TimeRuler({
  baseMs,
  day,
  onDayChange,
  ref,
  timeZone,
}: RulerProps) {
  const fullDate = new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    month: "long",
    timeZone,
    weekday: "long",
    year: "numeric",
  });

  const goTo = (next: number) =>
    onDayChange(Math.min(RANGE_DAYS, Math.max(-RANGE_DAYS, next)));

  const centre = Math.round(day);

  return (
    <div
      className="ruler has-focus-visible:ring-ring relative h-9 w-full max-w-[640px] overflow-hidden rounded-lg has-focus-visible:ring-2"
      ref={ref}
    >
      <div className="absolute top-0 left-1/2 translate-x-(--labels)">
        {baseMs !== null && (
          <Marks baseMs={baseMs} centre={centre} timeZone={timeZone} />
        )}
      </div>
      {/* The needle. The ruler moves under it. */}
      <span className="bg-foreground absolute top-0 left-1/2 h-4 w-0.5 -translate-x-1/2 rounded-full" />

      {/* A native range, so VoiceOver can swipe it and the ends clamp. An
          explicit step matters: without one Safari moves 5 percent at a time,
          which here is ten weeks. So it works in whole days, and only the
          words beside it say the time. */}
      <input
        aria-label="Time"
        aria-valuetext={
          baseMs === null ? "Now" : fullDate.format(baseMs + day * DAY_MS)
        }
        className="pointer-events-none absolute inset-0 m-0 size-full opacity-0"
        max={RANGE_DAYS}
        min={-RANGE_DAYS}
        onChange={(e) => goTo(e.target.valueAsNumber)}
        onKeyDown={(e) => {
          const step = KEY_STEPS[e.key];
          if (step === undefined && e.key !== "Home") {
            return;
          }
          e.preventDefault();
          goTo(step === undefined ? 0 : day + step);
        }}
        step={1}
        type="range"
        value={centre}
      />
    </div>
  );
}
