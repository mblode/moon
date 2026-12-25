"use client";

import { ArrowLeftIcon, ArrowRightIcon } from "blode-icons-react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  type ScrubberHandle,
  TimeRuler,
  TimeScrubber,
} from "@/components/time-scrubber";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { isSupermoon, nextRise, solveMoon } from "@/lib/astro";
import { guessPlace, locate, PLACES, type Place } from "@/lib/location";
import { cn } from "@/lib/utils";

// WebGL has nothing to render on the server, and r3f has no SSR path.
const MoonScene = dynamic(() => import("@/components/moon-scene"), {
  ssr: false,
});

const DAY_MS = 86_400_000;
/** The moon's upper edge clears the horizon while its centre is still just
 *  below. `npm run verify` checks that nextRise always lands above this, so the
    page cannot say "rises" of a moon that is already up. */
const HORIZON_DEG = -0.23;

// Formatted in the timezone of the place you are viewing from, so the clock is
// the one you would be reading if you were standing there. That removes the
// need to print an offset like GMT+10 next to a London view.
const dateTimeIn = (tz: string | undefined, withYear: boolean) =>
  new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: tz,
    year: withYear ? "numeric" : undefined,
  });
const yearIn = (date: Date, tz?: string) =>
  date.toLocaleDateString("en", { timeZone: tz, year: "numeric" });

/** The time, with the weekday when it is not the day already on screen. */
function riseTime(rise: Date, date: Date, timeZone?: string): string {
  const dayOf = (d: Date) => d.toLocaleDateString("en", { timeZone });
  return rise.toLocaleString(undefined, {
    hour: "numeric",
    minute: "2-digit",
    timeZone,
    weekday: dayOf(rise) === dayOf(date) ? undefined : "short",
  });
}

const COMPASS = [
  "north",
  "north-east",
  "east",
  "south-east",
  "south",
  "south-west",
  "west",
  "north-west",
];
const compassOf = (az: number) =>
  COMPASS[Math.round((((az % 360) + 360) % 360) / 45) % 8];

/** Never show "100% lit" beside "Waxing Gibbous". */
function litLabel(fraction: number, phaseName: string): string {
  if (phaseName === "Full Moon") {
    return "100% lit";
  }
  if (phaseName === "New Moon") {
    return "0% lit";
  }
  return `${Math.min(99, Math.max(1, Math.round(fraction * 100)))}% lit`;
}

export function MoonApp() {
  // Cache Components makes Date.now() during render a hard build error, and a
  // timezone read on the server would not match the client anyway. Both resolve
  // after hydration; Melbourne is the deterministic default until then.
  const [nowMs, setNowMs] = useState<number | null>(null);
  const [place, setPlace] = useState<Place>(PLACES[0]);
  const [offsetDays, setOffsetDays] = useState(0);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- the timezone only exists on the client
    setPlace(guessPlace(Intl.DateTimeFormat().resolvedOptions().timeZone));
    // "Now" has to keep moving, or the page silently drifts from the sky.
    let timer: number;
    const tick = () => {
      setNowMs(Date.now());
      timer = window.setTimeout(tick, 60_000 - (Date.now() % 60_000));
    };
    tick();
    return () => clearTimeout(timer);
  }, []);

  const [locationError, setLocationError] = useState(false);
  const choiceRef = useRef(0);

  const requestLocation = useCallback(async (explicit = false) => {
    choiceRef.current += 1;
    const choice = choiceRef.current;
    if (explicit) {
      setLocationError(false);
    }
    try {
      const { lat, lon } = await locate();
      if (choice === choiceRef.current) {
        setPlace({ lat, lon, name: "Your location" });
      }
    } catch {
      if (explicit && choice === choiceRef.current) {
        setLocationError(true);
      }
    }
  }, []);

  // Only ask silently if the user has already granted it; otherwise wait for
  // them to choose "Use my location" rather than firing a prompt on first paint.
  useEffect(() => {
    (async () => {
      try {
        const status = await navigator.permissions?.query({
          name: "geolocation",
        });
        if (status?.state === "granted" && choiceRef.current === 0) {
          await requestLocation();
        }
      } catch {
        // Permissions API unsupported; the picker still works.
      }
    })();
  }, [requestLocation]);

  const date = useMemo(
    () => new Date((nowMs ?? 0) + offsetDays * DAY_MS),
    [nowMs, offsetDays]
  );

  const sol = useMemo(
    () => solveMoon({ date, lat: place.lat, lon: place.lon }),
    [date, place.lat, place.lon]
  );

  const scrubber = useRef<ScrubberHandle>(null);
  const ruler = useRef<HTMLDivElement>(null);

  const ready = nowMs !== null;
  const atNow = offsetDays === 0;
  const lit = litLabel(sol.illumFraction, sol.phaseName);
  const title =
    sol.phaseName === "Full Moon" && isSupermoon(date)
      ? "Supermoon"
      : sol.phaseName;
  // The range runs two years either way, so name the year once it is not this one.
  const otherYear =
    yearIn(date, place.tz) !== yearIn(new Date(nowMs ?? 0), place.tz);
  // Answers "can I see it, and where do I look" without a bare number to decode.
  let whereToLook = `${compassOf(sol.azimuthDeg)}, ${Math.max(0, Math.round(sol.altitudeDeg))}° up`;
  if (sol.altitudeDeg <= HORIZON_DEG) {
    const rise = nextRise({ date, lat: place.lat, lon: place.lon });
    whereToLook = rise
      ? `rises ${riseTime(rise, date, place.tz)}`
      : "below the horizon";
  }

  return (
    <section className="short:grid-cols-2 short:grid-rows-[1fr_auto_auto_1fr] relative isolate grid h-svh grid-cols-1 grid-rows-[minmax(0,1fr)_auto_auto] pt-[env(safe-area-inset-top)] pb-[max(1rem,env(safe-area-inset-bottom))]">
      <div
        aria-label={
          ready
            ? `The moon, ${title.toLowerCase()}, ${lit}, seen from ${place.name}`
            : "The moon"
        }
        className={cn(
          "short:row-span-full relative transition-opacity duration-700",
          ready ? "opacity-100" : "opacity-0"
        )}
        role="img"
      >
        {/* Absolute so the canvas contributes no intrinsic height. three bakes
            a pixel height onto the <canvas>, and an in-flow one would pin the
            row at whatever height it was last given after a rotation. */}
        <div className="absolute inset-0">
          {ready && <MoonScene sol={sol} />}
        </div>
      </div>

      <div className="px-gutter short:row-start-2 short:col-start-2 grid grid-cols-1 justify-items-center gap-3 text-center">
        {/* The padding clears "back to now", and the type shrinks with the box
            so the longest phase name stays on one line down to 320px. */}
        <div className="@container relative w-full max-w-[640px] px-7">
          {/* Until the clock is read on the client, `sol` is solved for the
              Unix epoch, so the prerendered HTML carried a 1970 phase that
              crawlers and cached copies showed as tonight's. Hold each line's
              height with a no-break space instead. */}
          <p className="m-0 text-[clamp(1rem,8cqi,1.375rem)] tracking-[-0.011em] tabular-nums">
            {ready ? (
              <>
                {title} <span className="px-[0.15em] opacity-40">·</span> {lit}
              </>
            ) : (
              "\u00A0"
            )}
          </p>
          <p className="text-muted-foreground m-0 text-sm tabular-nums">
            {ready ? dateTimeIn(place.tz, otherYear).format(date) : "\u00A0"}
          </p>

          {/* Beside the readout, on the side it takes you toward. The after:
              box brings the target to 44px. */}
          {!atNow && (
            <Button
              aria-label="Back to now"
              className={cn(
                "absolute top-1/2 z-2 -translate-y-1/2 rounded-full after:absolute after:-inset-1.5",
                offsetDays > 0 ? "-left-2" : "-right-2"
              )}
              onClick={() => scrubber.current?.glideTo(0)}
              size="icon-sm"
              variant="outline"
            >
              {offsetDays > 0 ? <ArrowLeftIcon /> : <ArrowRightIcon />}
            </Button>
          )}
        </div>
        {/* Only the phase name is announced. React mutates this text node just
            four times per full sweep, so it self-throttles; putting the live
            numbers in here would queue an announcement per drag event. */}
        <output className="sr-only">{ready ? title : ""}</output>

        <TimeRuler
          baseMs={nowMs}
          day={offsetDays}
          onDayChange={(day) => {
            setOffsetDays(day);
            scrubber.current?.jumpTo(day);
          }}
          ref={ruler}
          timeZone={place.tz}
        />
      </div>

      {/* Over the moon and the text, under the two controls. */}
      {ready && (
        <TimeScrubber
          onDayChange={setOffsetDays}
          ref={scrubber}
          ruler={ruler}
        />
      )}

      {/* Two equal columns, so the picker holds still while the text beside it
          changes length. */}
      <div className="px-gutter text-muted-foreground short:row-start-3 short:col-start-2 pointer-events-none z-1 grid grid-cols-2 items-center gap-x-3 pt-2 text-sm">
        <Select
          onValueChange={(value: string) => {
            if (value === "__locate") {
              requestLocation(true);
              return;
            }
            const found = PLACES.find((p: Place) => p.name === value);
            if (found) {
              choiceRef.current += 1;
              setLocationError(false);
              setPlace(found);
            }
          }}
          value={PLACES.some((p) => p.name === place.name) ? place.name : ""}
        >
          <SelectTrigger
            aria-label="View from"
            className="pointer-events-auto h-11 w-full max-w-40 justify-self-end"
            size="sm"
          >
            <SelectValue placeholder={place.name} />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="__locate">Use my location</SelectItem>
            </SelectGroup>
            <SelectSeparator />
            <SelectGroup>
              <SelectLabel>Cities</SelectLabel>
              {PLACES.map((p) => (
                <SelectItem key={p.name} value={p.name}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <span className="tabular-nums">{ready ? whereToLook : ""}</span>
        {locationError && (
          <span className="col-span-2 pt-2 text-center" role="status">
            Couldn&apos;t get your location. Pick a city instead.
          </span>
        )}
      </div>
    </section>
  );
}
