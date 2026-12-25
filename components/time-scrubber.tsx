"use client";

import { useImperativeHandle, useLayoutEffect, useRef } from "react";

/**
 * Time runs sideways, in the manner of the iOS Weather moon view.
 *
 * One native scroller covers the moon and the readout, so the browser supplies
 * the momentum, the settling and the stop at each end. The ruler is only a
 * picture of where that scroller is.
 *
 * Steps are one day apart on purpose. The scene frame is zenith-up, so the disk
 * rolls once per day as the earth turns; sub-day steps walk straight through
 * that roll and the moon tumbles (up to 54 degrees per hourly step near
 * transit). Holding the time of day constant leaves only the slow drift.
 */
const DAY_PX = 56;
const DAY_MS = 86_400_000;
const RANGE_DAYS = 730;
const DAYS = Array.from({ length: RANGE_DAYS * 2 + 1 }, (_, i) => i);

/** Scroll position that centres a day, and its inverse. Neither depends on the
    scroller's width, so rotating a phone cannot change the date. */
const scrollForDay = (day: number) => (day + RANGE_DAYS) * DAY_PX;
const dayForScroll = (scrollLeft: number) =>
  Math.min(
    RANGE_DAYS,
    Math.max(-RANGE_DAYS, Math.round(scrollLeft / DAY_PX) - RANGE_DAYS)
  );

/** Labels either side of the needle: more than fit, so a flick stays covered. */
const LABEL_REACH = 20;

export interface ScrubberHandle {
  /** Move by whole days, straight there. For the keyboard. */
  jumpTo: (day: number) => void;
  /** Travel there, through every phase in between. */
  glideTo: (day: number) => void;
}

function drawRuler(ruler: HTMLElement | null, scrollLeft: number) {
  ruler?.style.setProperty("--labels", `${-scrollLeft}px`);
  ruler?.style.setProperty("--ticks", `${-(scrollLeft % DAY_PX)}px`);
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
  const drag = useRef<{ left: number; on: boolean; x: number; y: number }>(
    null
  );

  // Snapping fights anything that sets scrollLeft a little at a time.
  const setSnapping = (on: boolean) => {
    scroller.current?.classList.toggle("snap-none", !on);
  };

  const stop = () => {
    cancelAnimationFrame(frame.current);
    setSnapping(true);
  };

  const jumpTo = (day: number) => {
    stop();
    if (scroller.current) {
      scroller.current.scrollLeft = scrollForDay(day);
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
    setSnapping(false);
    // Grows with distance, but capped so the far end still feels brisk.
    const duration = Math.min(
      700,
      Math.max(280, Math.sqrt(Math.abs(distance)) * 10)
    );
    const started = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - started) / duration);
      // easeOutQuart: leaves quickly, settles softly.
      el.scrollLeft = from + distance * (1 - (1 - t) ** 4);
      if (t < 1) {
        frame.current = requestAnimationFrame(step);
      } else {
        setSnapping(true);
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

  // A mouse cannot drag a scroll container. Touch is left to the browser, whose
  // momentum beats anything we would write.
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    stop();
    if (e.pointerType !== "touch" && e.button === 0) {
      drag.current = {
        left: e.currentTarget.scrollLeft,
        on: false,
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
      setSnapping(false);
    }
    e.currentTarget.scrollLeft = d.left - dx;
  };

  const onPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (drag.current?.on) {
      glideTo(dayForScroll(e.currentTarget.scrollLeft));
    }
    drag.current = null;
  };

  return (
    // Hidden from assistive tech, and out of the tab order, because the ruler
    // carries the accessible control. touch-manipulation lets the browser lock
    // to an axis, so a vertical swipe still scrolls the page.
    <div
      aria-hidden="true"
      className="absolute inset-0 flex cursor-grab touch-manipulation snap-x snap-mandatory [scrollbar-width:none] overflow-x-auto overflow-y-hidden overscroll-x-contain select-none active:cursor-grabbing [&::-webkit-scrollbar]:hidden"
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
      ref={scroller}
      tabIndex={-1}
    >
      {/* Every day is a real snap point. Rendering only the nearby ones put a
          wall at the edge of them, and a long scroll bounced back off it. */}
      <div
        className="box-content flex shrink-0 *:w-14 *:shrink-0 *:snap-center"
        style={{
          paddingInline: `calc(50% - ${DAY_PX / 2}px)`,
          width: DAYS.length * DAY_PX,
        }}
      >
        {DAYS.map((i) => (
          <i key={i} />
        ))}
      </div>
    </div>
  );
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
  const weekday = new Intl.DateTimeFormat(undefined, {
    timeZone,
    weekday: "short",
  });
  const dayNum = new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    timeZone,
  });
  const fullDate = new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "long",
    timeZone,
    weekday: "long",
    year: "numeric",
  });

  const goTo = (next: number) =>
    onDayChange(Math.min(RANGE_DAYS, Math.max(-RANGE_DAYS, next)));

  const labels = [];
  if (baseMs !== null) {
    const last = Math.min(RANGE_DAYS, day + LABEL_REACH);
    for (let d = Math.max(-RANGE_DAYS, day - LABEL_REACH); d <= last; d += 1) {
      const date = new Date(baseMs + d * DAY_MS);
      labels.push(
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
  }

  return (
    <div
      className="ruler has-focus-visible:ring-ring relative h-9 w-full max-w-[640px] overflow-hidden rounded-lg has-focus-visible:ring-2"
      ref={ref}
    >
      <div className="ruler__ticks" />
      <div className="absolute top-0 left-1/2 translate-x-(--labels)">
        {labels}
      </div>
      {/* The needle. The ruler moves under it. */}
      <span className="bg-foreground absolute top-0 left-1/2 h-4 w-0.5 -translate-x-1/2 rounded-full" />

      {/* A native range, so VoiceOver can swipe it and the ends clamp. An
          explicit step matters: without one Safari moves 5 percent at a time,
          which here is ten weeks. */}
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
        value={day}
      />
    </div>
  );
}
