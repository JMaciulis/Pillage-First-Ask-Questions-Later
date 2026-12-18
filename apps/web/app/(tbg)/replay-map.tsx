// TBG replay (fork): the world map drawn only from the run log, with Pillage First's own map art.
// Tiles come from the log header ("map": tile id, x, y, field layout or oasis graphics); NPC villages
// are muted; lords' towns use the Gaul village art with an alliance-coloured border and a name tag;
// free cities use the Natar art; armies on the road are drawn as lines with a moving dot.

import { clsx } from 'clsx';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { FaCrown } from 'react-icons/fa6';
import { decodeGraphicsProperty } from '@pillage-first/utils/map';
import {
  describeSend,
  placeNames,
  SEND_KINDS,
  sendsAt,
  type TbgOverlay,
  type TbgRun,
  tileOfPlace,
} from 'app/(game)/(village-slug)/(map)/tbg/tbg-store';

const ART = '/graphic-packs/default/map';

const tileArt = (art: string | number): string => {
  if (typeof art === 'string') {
    return `${ART}/unoccupied-tiles/${art}.avif`;
  }
  if (art >= 1 && art <= 4) {
    return `${ART}/oasis/wood/0-0-0-${art}.avif`; // map border
  }
  const { oasisResource, oasisGroup, oasisGroupPositions, variant } =
    decodeGraphicsProperty(art);
  return `${ART}/oasis/${oasisResource}/${oasisGroup}-${oasisGroupPositions}-${variant}.avif`;
};

const villageSize = (pop: number) =>
  pop < 250 ? 'sm' : pop < 750 ? 'md' : 'lg';

type Grid = {
  min: number;
  max: number;
  px: number;
};

const pos = (g: Grid, x: number, y: number) => ({
  left: (x - g.min) * g.px,
  top: (g.max - y) * g.px,
});

// The ground: every tile's artwork and the muted NPC villages. Drawn once per zoom level.
const Ground = memo(({ run, grid }: { run: TbgRun; grid: Grid }) => {
  const npcByTile = useMemo(() => {
    const out = new Map<number, { tribe: string; population: number }>();
    for (const npc of run.header.npc_villages ?? []) {
      const tile = run.tileOf.get(npc.id);
      if (tile !== undefined) {
        out.set(tile, npc);
      }
    }
    return out;
  }, [run]);
  return (
    <>
      {(run.header.map ?? []).map(([id, x, y, art]) => {
        const npc = npcByTile.get(id);
        return (
          <div
            key={id}
            className="absolute border border-black/10 bg-no-repeat bg-contain pointer-events-none"
            style={{
              ...pos(grid, x, y),
              width: grid.px,
              height: grid.px,
              backgroundImage: `url(${tileArt(art)})`,
            }}
          >
            {npc && (
              <div
                className="absolute inset-0 bg-no-repeat bg-contain opacity-55 grayscale-[70%]"
                style={{
                  backgroundImage: `url(${ART}/villages/${npc.tribe}/${villageSize(npc.population)}.avif)`,
                }}
              />
            )}
          </div>
        );
      })}
    </>
  );
});

const Place = ({
  place,
  x,
  y,
  grid,
  selected,
  onClick,
}: {
  place: TbgOverlay;
  x: number;
  y: number;
  grid: Grid;
  selected: boolean;
  onClick: () => void;
}) => {
  const colour = place.colour ?? '#5f5f5f';
  const art =
    place.kind === 'town'
      ? `${ART}/villages/gauls/${place.size}.avif`
      : place.kind === 'free-city'
        ? `${ART}/villages/natars/lg.avif`
        : null;
  const showName = grid.px >= 48;
  return (
    <button
      type="button"
      onClick={onClick}
      title={place.label}
      data-tbg-place={place.key}
      className={clsx(
        'absolute bg-no-repeat bg-contain cursor-pointer focus:outline-hidden',
        // let a drag start on a town too
        'touch-none',
        selected && 'z-20',
      )}
      style={{
        ...pos(grid, x, y),
        width: grid.px,
        height: grid.px,
        backgroundImage: art ? `url(${art})` : undefined,
        boxShadow: `inset 0 0 0 ${grid.px >= 48 ? 3 : 2}px ${colour}${
          selected ? ', 0 0 0 3px #ffffff, 0 0 0 5px #191919' : ''
        }`,
        borderRadius: 2,
      }}
    >
      {place.kind === 'shrine' && (
        <span
          aria-hidden
          className="absolute left-1/2 top-1/2 size-[46%] -translate-x-1/2 -translate-y-1/2 rotate-45 border-[3px] border-[#f2c94c] shadow-md"
          style={{ background: colour }}
        />
      )}
      {place.capital && (
        <FaCrown
          aria-hidden
          className="absolute -top-1.5 left-1/2 -translate-x-1/2 text-[#f2c94c] drop-shadow"
          style={{ fontSize: Math.max(10, grid.px / 4) }}
        />
      )}
      {place.underAttack && (
        <span
          aria-hidden
          className="absolute inset-0 animate-pulse rounded-sm ring-4 ring-[#ec4647]"
        />
      )}
      {showName && place.kind !== 'free-city' && (
        <span
          className="pointer-events-none absolute left-1/2 top-[calc(100%-8px)] z-10 -translate-x-1/2 whitespace-nowrap rounded-sm px-1 text-[10px] leading-4 font-medium text-white shadow"
          style={{ background: colour }}
        >
          {place.kind === 'shrine'
            ? place.label.replace(/^Shrine (\S+).*\((.*)\)$/, '$1 · $2')
            : place.label.replace(/ \(lord \d+\)$/, '')}
        </span>
      )}
    </button>
  );
};

export const ReplayMap = ({
  run,
  t,
  overlay,
  selected,
  zoom,
  focus,
  onPlace,
}: {
  run: TbgRun;
  t: number;
  overlay: Map<number, TbgOverlay>;
  selected: string | null;
  zoom: number;
  focus: { key: string; n: number } | null;
  onPlace: (place: TbgOverlay) => void;
}) => {
  const area = useMemo(() => {
    const xs = (run.header.map ?? []).map(([, x]) => x);
    return { min: Math.min(...xs, -25), max: Math.max(...xs, 25) };
  }, [run]);
  const grid: Grid = { ...area, px: zoom };
  const size = (area.max - area.min + 1) * zoom;
  const scroller = useRef<HTMLDivElement>(null);
  // drag the map with the mouse; a drag doesn't count as a click on a town
  const drag = useRef<{
    x: number;
    y: number;
    left: number;
    top: number;
    moved: boolean;
  } | null>(null);
  const [dragging, setDragging] = useState(false);

  // centre on the selected place (or the map centre when a run loads / the zoom changes)
  const centre = (x: number, y: number) => {
    const el = scroller.current;
    if (!el) {
      return;
    }
    const p = pos(grid, x, y);
    el.scrollTo({
      left: p.left + zoom / 2 - el.clientWidth / 2,
      top: p.top + zoom / 2 - el.clientHeight / 2,
      behavior: 'smooth',
    });
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: centre when the run or zoom changes
  useEffect(() => {
    const key = selected ? tileOfPlace(run, selected) : undefined;
    const xy = key === undefined ? undefined : run.xyOf.get(key);
    centre(xy?.[0] ?? 0, xy?.[1] ?? 0);
  }, [run, zoom]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: centre on a place picked from the list
  useEffect(() => {
    if (!focus) {
      return;
    }
    const tile = tileOfPlace(run, focus.key);
    const xy = tile === undefined ? undefined : run.xyOf.get(tile);
    if (xy) {
      centre(xy[0], xy[1]);
    }
  }, [focus]);

  // armies on the road now: line in the sender's alliance colour (dash = kind); badge ring = kind
  const names = useMemo(() => placeNames(run, t), [run, t]);
  const moving = useMemo(() => {
    const colourOf = new Map<number, string | null>();
    for (const [tile, place] of overlay) {
      colourOf.set(tile, place.colour);
    }
    const out: {
      key: string;
      from: [number, number];
      to: [number, number];
      at: [number, number];
      colour: string;
      kind: string;
      tip: string;
    }[] = [];
    for (const s of sendsAt(run, t)) {
      const a = tileOfPlace(run, s.from);
      const b = tileOfPlace(run, s.to);
      const from = a === undefined ? undefined : run.xyOf.get(a);
      const to = b === undefined ? undefined : run.xyOf.get(b);
      if (!from || !to || a === undefined) {
        continue;
      }
      const f = (t - s.t) / Math.max(1, s.arrives - s.t);
      const d = describeSend(s, names);
      out.push({
        key: `${s.order}-${s.t}-${s.from}-${s.to}`,
        from,
        to,
        at: [from[0] + (to[0] - from[0]) * f, from[1] + (to[1] - from[1]) * f],
        colour: colourOf.get(a) ?? '#5f5f5f',
        kind: s.kind,
        tip: `${d.title}\n${d.what}\n${d.lands}`,
      });
    }
    return out;
  }, [run, t, overlay, names]);

  const c = (x: number, y: number) => {
    const p = pos(grid, x, y);
    return [p.left + zoom / 2, p.top + zoom / 2];
  };

  return (
    <div
      ref={scroller}
      className={clsx(
        'absolute inset-0 overflow-auto bg-[#7d9c4b] select-none',
        dragging ? 'cursor-grabbing' : 'cursor-grab',
      )}
      data-testid="tbg-replay-map"
      onPointerDown={(e) => {
        if (e.button !== 0 || !scroller.current) {
          return;
        }
        drag.current = {
          x: e.clientX,
          y: e.clientY,
          left: scroller.current.scrollLeft,
          top: scroller.current.scrollTop,
          moved: false,
        };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        const el = scroller.current;
        if (!d || !el) {
          return;
        }
        const dx = e.clientX - d.x;
        const dy = e.clientY - d.y;
        if (!d.moved && Math.hypot(dx, dy) > 4) {
          d.moved = true;
          setDragging(true);
          el.setPointerCapture(e.pointerId);
        }
        if (d.moved) {
          el.scrollLeft = d.left - dx;
          el.scrollTop = d.top - dy;
        }
      }}
      onPointerUp={(e) => {
        if (scroller.current?.hasPointerCapture(e.pointerId)) {
          scroller.current.releasePointerCapture(e.pointerId);
        }
        setDragging(false);
        // keep `moved` until the click that follows, then forget the drag
        setTimeout(() => {
          drag.current = null;
        }, 0);
      }}
      onClickCapture={(e) => {
        if (drag.current?.moved) {
          e.stopPropagation();
          e.preventDefault();
        }
      }}
    >
      <div
        className="relative"
        style={{ width: size, height: size }}
      >
        <Ground
          run={run}
          grid={grid}
        />
        {[...overlay.entries()].map(([tile, place]) => {
          const xy = run.xyOf.get(tile);
          if (!xy) {
            return null;
          }
          return (
            <Place
              key={place.key}
              place={place}
              x={xy[0]}
              y={xy[1]}
              grid={grid}
              selected={place.key === selected}
              onClick={() => onPlace(place)}
            />
          );
        })}
        <svg
          aria-hidden
          className="pointer-events-none absolute inset-0 z-10"
          width={size}
          height={size}
        >
          {moving.map((m) => {
            const [x1, y1] = c(m.from[0], m.from[1]);
            const [x2, y2] = c(m.to[0], m.to[1]);
            const kind = SEND_KINDS[m.kind] ?? SEND_KINDS.attack;
            return (
              <line
                key={m.key}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={m.colour}
                strokeWidth={m.kind === 'attack' ? 2.5 : 1.5}
                strokeOpacity={0.8}
                strokeDasharray={kind.dash}
              />
            );
          })}
          {moving.map((m) => {
            const [x, y] = c(m.at[0], m.at[1]);
            const kind = SEND_KINDS[m.kind] ?? SEND_KINDS.attack;
            const r = Math.max(7, zoom / 6);
            return (
              <g
                key={m.key}
                className="pointer-events-auto cursor-help"
              >
                <title>{m.tip}</title>
                <circle
                  cx={x}
                  cy={y}
                  r={r}
                  fill={m.colour}
                  stroke={kind.colour}
                  strokeWidth={3}
                />
                <text
                  x={x}
                  y={y}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize={r * 1.1}
                  fill="#ffffff"
                  fontWeight={700}
                >
                  {kind.badge}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};
