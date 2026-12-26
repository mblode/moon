"use client";

import { Combobox } from "@base-ui/react/combobox";
import { Dialog } from "@base-ui/react/dialog";
import {
  ChevronDownIcon,
  CrossMediumIcon,
  Target1Icon,
  MapPinFilledIcon,
  SearchIcon,
} from "blode-icons-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  type Atlas,
  type City,
  MAP_HEIGHT,
  MAP_WIDTH,
  openAtlas,
  toMap,
} from "@/lib/atlas";
import type { Place } from "@/lib/location";
import { cn } from "@/lib/utils";

/**
 * The map's width at which the panel is just short enough to fit under the moon.
 * The first is for a moon as tall as its box allows, and the second for one as
 * wide as the screen allows.
 */
const MAP_ROOM =
  "calc(max(25svh + 3.8rem, 125svh - 100vw - 6.7rem) - env(safe-area-inset-bottom, 0px))";

/**
 * Where you are looking from: a pin on a map of city lights, or a search.
 *
 * The panel sits under the moon and never covers it, because the point is to
 * drag the pin across the world and watch the moon turn.
 */

/** Keeps the panel above an on-screen keyboard. iOS slides the keyboard over the
    page without resizing it, so nothing in CSS knows it is there. */
function useKeyboardInset(open: boolean) {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const view = window.visualViewport;
    if (!(open && view)) {
      return;
    }
    const measure = () => {
      const hidden = window.innerHeight - view.height - view.offsetTop;
      // Pinch zoom shrinks it too, and is no keyboard.
      setInset(view.scale > 1.01 ? 0 : Math.max(0, Math.round(hidden)));
    };
    measure();
    view.addEventListener("resize", measure);
    view.addEventListener("scroll", measure);
    return () => {
      view.removeEventListener("resize", measure);
      view.removeEventListener("scroll", measure);
    };
  }, [open]);
  return open ? inset : 0;
}

interface PinMapProps {
  atlas: Atlas | null;
  onPick: (city: City) => void;
  place: Place;
}

function PinMap({ atlas, onPick, place }: PinMapProps) {
  const [dragging, setDragging] = useState(false);
  const last = useRef<City>(null);

  const moveTo = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!atlas) {
      return;
    }
    const box = e.currentTarget.getBoundingClientRect();
    const within = (share: number) => Math.min(1, Math.max(0, share));
    const city = atlas.nearest(
      within((e.clientX - box.left) / box.width) * MAP_WIDTH,
      within((e.clientY - box.top) / box.height) * MAP_HEIGHT
    );
    if (city !== last.current) {
      last.current = city;
      onPick(city);
    }
  };

  const { x, y } = toMap(place);
  return (
    // Hidden from assistive tech: the search beside it does the same job.
    <div
      aria-hidden="true"
      className="relative mx-auto aspect-[5/2] w-full cursor-crosshair touch-none select-none"
      data-testid="map"
      style={{ maxWidth: MAP_ROOM }}
      onPointerCancel={() => setDragging(false)}
      onPointerDown={(e) => {
        if (e.button === 0) {
          e.currentTarget.setPointerCapture(e.pointerId);
          last.current = null;
          moveTo(e);
        }
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          setDragging(true);
          moveTo(e);
        }
      }}
      onPointerUp={() => setDragging(false)}
    >
      {atlas && (
        <svg
          className="animate-in fade-in absolute inset-0 size-full overflow-visible duration-500"
          viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`}
        >
          <path className="fill-foreground/8" d={atlas.coast} />
          <g className="fill-none stroke-[oklch(0.88_0.08_85)] [stroke-linecap:round]">
            <path
              className="opacity-45"
              d={atlas.lights[0]}
              strokeWidth={0.6}
            />
            <path
              className="opacity-70"
              d={atlas.lights[1]}
              strokeWidth={0.9}
            />
            <path d={atlas.lights[2]} strokeWidth={1.5} />
          </g>
        </svg>
      )}
      {atlas && (
        // The point of the pin, so everything hangs off the place itself.
        <div
          className="pointer-events-none absolute size-0"
          style={{
            left: `${(x / MAP_WIDTH) * 100}%`,
            top: `${(y / MAP_HEIGHT) * 100}%`,
          }}
        >
          {/* A new key lands a new pin. While it is held it only moves. */}
          <MapPinFilledIcon
            className={cn(
              "text-foreground absolute -bottom-0.5 -left-3.5 size-7 origin-bottom drop-shadow-[0_1px_3px_rgb(0_0_0/0.9)] transition-transform duration-150",
              dragging ? "-translate-y-2 scale-125" : "pin-drop"
            )}
            key={dragging ? "held" : `${place.lat},${place.lon}`}
          />
        </div>
      )}
    </div>
  );
}

interface PlacePickerProps {
  /** Said in place of the caption when your location cannot be found. */
  error: string;
  /** Waiting on the browser, or on you to answer it. */
  locating: boolean;
  now: Date | null;
  onLocate: () => void;
  onPick: (place: Place) => void;
  place: Place;
}

export function PlacePicker({
  error,
  locating,
  now,
  onLocate,
  onPick,
  place,
}: PlacePickerProps) {
  const [open, setOpen] = useState(false);
  const [atlas, setAtlas] = useState<Atlas | null>(null);
  const [query, setQuery] = useState("");
  const [failed, setFailed] = useState(false);
  const popup = useRef<HTMLDivElement>(null);
  const inset = useKeyboardInset(open);

  const results = useMemo(() => atlas?.search(query) ?? [], [atlas, query]);
  const searching = query.trim() !== "";

  const load = async () => {
    setFailed(false);
    try {
      setAtlas(await openAtlas());
    } catch {
      setFailed(true);
    }
  };

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    setQuery("");
    if (next && !atlas) {
      load();
    }
  };

  const where = "where" in place ? ` ${place.where}` : "";
  const clock = now?.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: place.tz,
  });

  return (
    <Dialog.Root onOpenChange={onOpenChange} open={open}>
      <Dialog.Trigger
        aria-label={`View from ${place.name}`}
        className={cn(
          buttonVariants({ size: "input-sm", variant: "input" }),
          "pointer-events-auto h-11 max-w-full min-w-40 justify-between pr-3"
        )}
      >
        <span className="truncate">{place.name}</span>
        <ChevronDownIcon className="size-4 opacity-50" />
      </Dialog.Trigger>
      <Dialog.Portal>
        {/* Clear, so the moon stays in full view. A tap on it closes the panel. */}
        <Dialog.Backdrop className="fixed inset-0 z-100" />
        <Dialog.Popup
          className="bg-popover text-popover-foreground border-border shadow-soft data-closed:animate-out data-closed:fade-out data-closed:slide-out-to-bottom-4 data-open:animate-in data-open:fade-in data-open:slide-in-from-bottom-8 short:left-1/2 short:max-w-none short:right-[max(0.75rem,env(safe-area-inset-right))] fixed inset-x-3 bottom-[calc(max(0.75rem,env(safe-area-inset-bottom))+var(--keyboard))] z-110 mx-auto flex max-h-[calc(100dvh-1.5rem-var(--keyboard))] max-w-[25rem] flex-col rounded-3xl border p-3 duration-200 outline-none"
          ref={popup}
          style={{ "--keyboard": `${inset}px` } as React.CSSProperties}
        >
          <Dialog.Title className="sr-only">View from</Dialog.Title>
          <Combobox.Root
            autoHighlight
            filter={null}
            inline
            inputValue={query}
            items={results}
            itemToStringLabel={(city: City) => city.name}
            onInputValueChange={(value, { reason }) => {
              if (reason !== "item-press") {
                setQuery(value);
              }
            }}
            onValueChange={(city: City | null) => {
              if (city) {
                onPick(city);
                setQuery("");
                // Puts the keyboard away, so you see the pin land.
                popup.current?.focus();
              }
            }}
            open
            value={null}
          >
            <div className="flex shrink-0 items-center gap-1">
              <div className="relative flex-1">
                <SearchIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
                {/* 16px type, or iOS zooms the page in to it. */}
                <Combobox.Input
                  aria-label="Search for a city"
                  autoComplete="off"
                  autoCorrect="off"
                  className="bg-foreground/5 placeholder:text-muted-foreground focus-visible:ring-ring h-11 w-full rounded-xl pr-11 pl-9 text-base outline-none focus-visible:ring-2"
                  enterKeyHint="go"
                  placeholder="Search for a city"
                  spellCheck={false}
                />
                <Button
                  aria-busy={locating}
                  aria-label="Use my location"
                  className="absolute top-0 right-0 rounded-xl"
                  onClick={onLocate}
                  size="icon-lg"
                  variant="ghost"
                >
                  {locating ? <Spinner /> : <Target1Icon />}
                </Button>
              </div>
              <Dialog.Close
                aria-label="Close"
                render={
                  <Button
                    className="rounded-xl"
                    size="icon-lg"
                    variant="ghost"
                  />
                }
              >
                <CrossMediumIcon />
              </Dialog.Close>
            </div>

            <div
              className={cn(
                "relative mt-3 min-h-0",
                // Little is left above a keyboard on a phone on its side.
                inset > 0 && "overflow-hidden"
              )}
            >
              <div className={cn(searching && "invisible")}>
                <PinMap atlas={atlas} onPick={onPick} place={place} />
                <p className="text-muted-foreground m-0 mt-2 flex min-h-lh justify-between gap-3 px-1 text-sm tabular-nums">
                  {error || (
                    <>
                      <span className="truncate">
                        <span className="text-foreground">{place.name}</span>
                        {where}
                      </span>
                      <span className="shrink-0">{clock}</span>
                    </>
                  )}
                </p>
              </div>
              {/* Over the map and the same size, so the panel never moves. */}
              <div
                className={cn(
                  "absolute inset-0 overflow-y-auto overscroll-contain",
                  !searching && "invisible"
                )}
              >
                <Combobox.Empty className="text-muted-foreground text-center text-sm not-empty:pt-8">
                  {searching && atlas ? "No city by that name." : null}
                </Combobox.Empty>
                {searching && atlas && results.length === 0 && (
                  <Button
                    className="text-foreground mx-auto mt-2 flex"
                    onClick={() => {
                      setQuery("");
                      popup.current?.focus();
                    }}
                    size="lg"
                    variant="outline"
                  >
                    Drop a pin instead
                  </Button>
                )}
                <Combobox.List>
                  {(city: City) => (
                    <Combobox.Item
                      className="data-highlighted:bg-accent flex min-h-11 cursor-default items-center justify-between gap-3 rounded-xl px-3 outline-none select-none"
                      key={`${city.name},${city.lat},${city.lon}`}
                      value={city}
                    >
                      <span className="truncate">{city.name}</span>
                      <span className="text-muted-foreground truncate text-sm">
                        {city.where}
                      </span>
                    </Combobox.Item>
                  )}
                </Combobox.List>
              </div>
              {/* Over the map and the results alike, since both are waiting. */}
              {!atlas && (
                <div className="text-muted-foreground absolute inset-0 grid place-content-center justify-items-center gap-2 text-sm">
                  {failed ? (
                    <>
                      <span role="alert">Couldn’t load the map.</span>
                      <Button
                        className="text-foreground"
                        onClick={load}
                        size="lg"
                        variant="outline"
                      >
                        Try again
                      </Button>
                    </>
                  ) : (
                    // Late, so a quick load never flashes it.
                    <span className="animate-in fade-in fill-mode-both delay-300">
                      Loading the map…
                    </span>
                  )}
                </div>
              )}
            </div>
          </Combobox.Root>
          {/* The map says nothing to a screen reader, so say where it moved to. */}
          <output className="sr-only">
            {error || `${place.name}${where}`}
          </output>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
