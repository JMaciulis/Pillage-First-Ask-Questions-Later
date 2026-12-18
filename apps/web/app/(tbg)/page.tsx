// TBG replay (fork): open a TraviSim run log straight away, no game world to create. Map drawn from
// the log with PF's art; click a town to open it in PF's resources / village layout; the stats
// window (public/tbg/alliance-stats.html) shares the clock. Open with /tbg or /tbg?log=<url>.

import { clsx } from 'clsx';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { GiWheat } from 'react-icons/gi';
import { GoGraph } from 'react-icons/go';
import { LuMinus, LuPlus } from 'react-icons/lu';
import { MdOutlineHolidayVillage } from 'react-icons/md';
import { PiListBold } from 'react-icons/pi';
import { TbMap2 } from 'react-icons/tb';
import {
  day,
  openStatsWindow,
  RATES,
  Swatch,
  TownDetails,
} from 'app/(game)/(village-slug)/(map)/tbg/tbg-panel';
import {
  allianceColour,
  allianceOfLord,
  describeSend,
  loadTbgLog,
  openTbgTown,
  overlayAt,
  placeNames,
  SEND_KINDS,
  selectTbgPlace,
  sendsAt,
  setTbgClock,
  setTbgView,
  snapshotAt,
  type TbgOverlay,
  type TbgRun,
  type TbgSend,
  tileOfPlace,
  useTbg,
} from 'app/(game)/(village-slug)/(map)/tbg/tbg-store';
import { ReplayMap } from './replay-map';
import { ResourceBar, TownView } from './town-view';

const ZOOMS = [32, 48, 72];

// PF's round main navigation buttons
const NavButton = ({
  label,
  active,
  disabled,
  onClick,
  children,
}: {
  label: string;
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) => (
  <button
    type="button"
    aria-label={label}
    title={label}
    disabled={disabled}
    onClick={onClick}
    className={clsx(
      active
        ? 'before:from-[#7da100] before:to-[#c7e94f]'
        : 'before:from-[#b8b2a9] before:to-[#f1f0ee]',
      'relative isolate overflow-hidden size-14 lg:size-18 rounded-full flex items-center justify-center shadow-lg',
      'before:absolute before:inset-0 before:bg-linear-to-t before:content-[""]',
      'transition-transform active:scale-95 disabled:opacity-40',
    )}
  >
    <span className="relative z-10 size-12 lg:size-15 bg-background rounded-full flex items-center justify-center">
      {children}
    </span>
  </button>
);

// movements to and from the selected place right now
const OnTheRoad = ({
  run,
  t,
  place,
}: {
  run: TbgRun;
  t: number;
  place: string;
}) => {
  const names = placeNames(run, t);
  const all = sendsAt(run, t);
  const lists: [string, TbgSend[]][] = [
    ['Coming in', all.filter((s) => s.to === place)],
    ['Going out', all.filter((s) => s.from === place)],
  ];
  const colourOfTown = (key: string) => {
    const town = snapshotAt(run, t)?.towns.find((x) => x.id === key);
    return town ? allianceColour(run, allianceOfLord(run, town.lord)) : null;
  };
  return (
    <section className="mt-3 flex flex-col gap-2 text-xs">
      {lists.map(([title, list]) => (
        <div key={title}>
          <h4 className="font-medium">
            {title} ({list.length})
          </h4>
          {list.length === 0 && <p className="text-muted-foreground">none</p>}
          <ul className="flex flex-col gap-1">
            {list.slice(0, 40).map((s) => {
              const kind = SEND_KINDS[s.kind] ?? SEND_KINDS.attack;
              const d = describeSend(s, names);
              return (
                <li
                  key={`${s.order}-${s.t}-${s.from}`}
                  className="flex gap-2 rounded border-l-4 bg-muted/40 px-2 py-1"
                  style={{ borderColor: kind.colour }}
                >
                  <span
                    className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white"
                    style={{
                      background: colourOfTown(s.from) ?? '#5f5f5f',
                      boxShadow: `0 0 0 2px ${kind.colour}`,
                    }}
                  >
                    {kind.badge}
                  </span>
                  <span>
                    <strong>{d.title}</strong>
                    <br />
                    {d.what} · {d.lands}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
};

const TownList = ({
  run,
  t,
  selected,
  onPick,
}: {
  run: TbgRun;
  t: number;
  selected: string | null;
  onPick: (key: string) => void;
}) => {
  const snap = snapshotAt(run, t);
  return (
    <div className="flex flex-col gap-3 text-xs">
      {run.header.alliances.map((a) => (
        <section key={a.id}>
          <h3 className="mb-1 flex items-center gap-1.5 font-semibold">
            <Swatch colour={a.colour} /> {a.name}
          </h3>
          {a.lords.map((lordId) => {
            const lord = run.header.lords.find((l) => l.id === lordId);
            const towns = (snap?.towns ?? []).filter((x) => x.lord === lordId);
            return (
              <div
                key={lordId}
                className="mb-1 ml-1"
              >
                <div className="text-muted-foreground">
                  Lord {lordId} · {lord?.persona}
                  {lordId === a.king ? ' · king' : ''}
                </div>
                <ul className="ml-2">
                  {towns.map((town) => (
                    <li key={town.id}>
                      <button
                        type="button"
                        onClick={() => onPick(town.id)}
                        className={clsx(
                          'w-full rounded px-1 text-left hover:bg-accent',
                          selected === town.id && 'bg-accent font-medium',
                        )}
                      >
                        {town.capital ? '♔ ' : ''}
                        {town.name}{' '}
                        <span className="text-muted-foreground">
                          ({town.x}|{town.y}) pop {town.pop}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </section>
      ))}
      <section>
        <h3 className="mb-1 font-semibold">Shrines</h3>
        <ul className="ml-2">
          {run.header.shrines.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => onPick(s.id)}
                className="w-full rounded px-1 text-left hover:bg-accent"
              >
                {s.id} ({s.x}|{s.y}) · {s.points_per_h} pt/h
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
};

const Loader = ({ status }: { status: string }) => {
  const [over, setOver] = useState(false);
  return (
    <label
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const file = e.dataTransfer.files[0];
        if (file) {
          void loadTbgLog(file, file.name);
        }
      }}
      className={clsx(
        'm-auto flex max-w-md cursor-pointer flex-col items-center gap-3 rounded-lg border-2 border-dashed bg-background/95 p-10 text-center shadow',
        over ? 'border-[#7da100]' : 'border-border',
      )}
    >
      <TbMap2 className="text-5xl text-[#7da100]" />
      <strong className="text-lg">TBG replay</strong>
      <span>
        Drop a run log (<code>run-*.jsonl.gz</code>) here or click to pick one.
      </span>
      <span className="text-xs text-muted-foreground">
        Made by <code>python -m travisim.realm.run</code>. Nothing to set up:
        the map and the towns come from the log.
      </span>
      {status && <span className="text-xs">{status}</span>}
      <input
        type="file"
        accept=".gz,.jsonl"
        className="hidden"
        data-testid="tbg-replay-file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            void loadTbgLog(file, file.name);
          }
        }}
      />
    </label>
  );
};

const TbgReplayPage = () => {
  const { run, t, playing, rate, selected, status, view } = useTbg();
  const [zoom, setZoom] = useState(1);
  const [showList, setShowList] = useState(true);
  const [focus, setFocus] = useState<{ key: string; n: number } | null>(null);

  useEffect(() => {
    const url = new URLSearchParams(window.location.search).get('log');
    if (url && !run) {
      fetch(url)
        .then((r) => r.blob())
        .then((b) => loadTbgLog(b, url.split('/').pop() ?? url));
    }
  }, [run]);

  const minute = Math.floor(t / 600);
  const overlay = useMemo(
    () => (run ? overlayAt(run, minute * 600) : new Map<number, TbgOverlay>()),
    [run, minute],
  );
  const snap = run ? snapshotAt(run, t) : null;
  const town = selected?.startsWith('T')
    ? snap?.towns.find((x) => x.id === selected)
    : undefined;
  const layout = useMemo(() => {
    if (!run || !selected) {
      return '4446';
    }
    const tile = tileOfPlace(run, selected);
    const art = run.header.map?.find(([id]) => id === tile)?.[3];
    return typeof art === 'string' ? art : '4446';
  }, [run, selected]);

  const pick = (key: string) => {
    if (key.startsWith('T') && view !== 'map') {
      openTbgTown(key);
    } else {
      selectTbgPlace(key);
    }
    setFocus({ key, n: Date.now() });
  };
  // a click on the map only selects; the bottom buttons open the town's views
  const onPlace = (place: TbgOverlay) => selectTbgPlace(place.key);

  const alliance = town ? allianceOfLord(run!, town.lord) : null;

  return (
    <div className="fixed inset-0 flex flex-col bg-[#eceae6] text-sm text-foreground">
      <title>TBG replay</title>
      {/* control bar */}
      <header className="z-30 flex flex-wrap items-center gap-2 border-b border-border bg-background/95 px-3 py-2 shadow-sm">
        <strong className="mr-1">TBG replay</strong>
        <label className="cursor-pointer rounded border border-border px-2 py-1 hover:bg-accent">
          {run ? 'Load another' : 'Load run log'}
          <input
            type="file"
            accept=".gz,.jsonl"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                void loadTbgLog(file, file.name);
              }
            }}
          />
        </label>
        {run && (
          <>
            <button
              type="button"
              className="min-w-16 rounded border border-border bg-[#7da100] px-2 py-1 font-medium text-white hover:bg-[#728f00]"
              onClick={() => setTbgClock({ playing: !playing })}
            >
              {playing ? 'Pause' : 'Play'}
            </button>
            <select
              value={rate}
              className="rounded border border-border px-1 py-1"
              onChange={(e) => setTbgClock({ rate: Number(e.target.value) })}
            >
              {RATES.map(([v, label]) => (
                <option
                  key={v}
                  value={v}
                >
                  {label}
                </option>
              ))}
            </select>
            <input
              type="range"
              min={0}
              max={run.header.days * 86400}
              step={600}
              value={t}
              className="min-w-40 flex-1"
              aria-label="Game time"
              onChange={(e) => setTbgClock({ t: Number(e.target.value) })}
            />
            <span className="w-20 tabular-nums">day {day(t)}</span>
            <span className="hidden text-muted-foreground lg:inline">
              {run.name} · run {run.header.run}
            </span>
          </>
        )}
      </header>

      <div className="relative flex-1 overflow-hidden">
        {!run && (
          <div className="absolute inset-0 flex">
            <Loader status={status} />
          </div>
        )}

        {run && view === 'map' && (
          <ReplayMap
            run={run}
            t={t}
            overlay={overlay}
            selected={selected}
            zoom={ZOOMS[zoom]}
            focus={focus}
            onPlace={onPlace}
          />
        )}

        {run && view !== 'map' && (
          <div
            className="absolute inset-0 overflow-auto bg-[#eceae6]"
            style={{
              paddingLeft: showList ? 272 : 0,
              paddingRight: selected ? 416 : 0,
            }}
          >
            {town ? (
              <div className="mx-auto flex max-w-5xl flex-col items-center gap-3 px-4 pt-4 pb-28">
                <div className="flex items-center gap-2 text-base font-semibold">
                  <Swatch colour={allianceColour(run, alliance)} />
                  {town.name}
                  <span className="font-normal text-muted-foreground">
                    ({town.x}|{town.y}) · lord {town.lord} ·{' '}
                    {run.header.alliances.find((a) => a.id === alliance)?.name}{' '}
                    · pop {town.pop}
                    {town.capital ? ' · capital' : ''}
                  </span>
                </div>
                <ResourceBar town={town} />
                <TownView
                  town={town}
                  layout={layout}
                  view={view}
                  onVillage={() => setTbgView('village')}
                />
              </div>
            ) : (
              <p className="p-8 text-center">
                {selected
                  ? `${selected} isn't a town at day ${day(t)}.`
                  : 'Pick a town on the map or in the list.'}
              </p>
            )}
          </div>
        )}

        {/* town list */}
        {run && showList && (
          <aside className="absolute top-2 left-2 z-20 max-h-[calc(100%-7rem)] w-64 overflow-y-auto rounded-md border border-border bg-background/95 p-3 shadow">
            <TownList
              run={run}
              t={t}
              selected={selected}
              onPick={pick}
            />
          </aside>
        )}

        {/* details of the selected place */}
        {run && selected && (
          <aside
            className="absolute top-2 right-2 z-20 max-h-[calc(100%-7rem)] w-[400px] overflow-y-auto rounded-md border border-border bg-background/95 p-3 text-xs shadow"
            data-testid="tbg-details"
          >
            <button
              type="button"
              aria-label="Close"
              className="float-right rounded border border-border px-2 hover:bg-accent"
              onClick={() => {
                selectTbgPlace(null);
                setTbgView('map');
              }}
            >
              ×
            </button>
            <TownDetails
              run={run}
              t={t}
              place={selected}
            />
            <OnTheRoad
              run={run}
              t={t}
              place={selected}
            />
          </aside>
        )}

        {/* PF-style bottom navigation */}
        {run && (
          <nav className="absolute bottom-3 left-1/2 z-30 flex -translate-x-1/2 items-center gap-3">
            <NavButton
              label="Town list"
              active={showList}
              onClick={() => setShowList(!showList)}
            >
              <PiListBold className="text-2xl" />
            </NavButton>
            <NavButton
              label="Resources"
              active={view === 'resources'}
              disabled={!town}
              onClick={() => setTbgView('resources')}
            >
              <GiWheat className="text-3xl" />
            </NavButton>
            <NavButton
              label="Village"
              active={view === 'village'}
              disabled={!town}
              onClick={() => setTbgView('village')}
            >
              <MdOutlineHolidayVillage className="text-3xl" />
            </NavButton>
            <NavButton
              label="Map"
              active={view === 'map'}
              onClick={() => setTbgView('map')}
            >
              <TbMap2 className="text-3xl" />
            </NavButton>
            <NavButton
              label="Stats window"
              active={false}
              onClick={openStatsWindow}
            >
              <GoGraph className="text-2xl" />
            </NavButton>
          </nav>
        )}

        {/* zoom + legend on the map */}
        {run && view === 'map' && (
          <div className="absolute bottom-3 right-3 z-30 flex flex-col items-end gap-2">
            <details className="max-w-64 rounded-md border border-border bg-background/95 p-2 text-xs shadow">
              <summary className="cursor-pointer font-medium">Legend</summary>
              {run.header.alliances.map((a) => (
                <div
                  key={a.id}
                  className="flex items-center gap-1.5"
                >
                  <Swatch colour={a.colour} /> {a.name}
                </div>
              ))}
              <div className="mt-1 text-muted-foreground">
                ◆ shrine · ♔ capital · grey = NPC
              </div>
              <div className="mt-1 border-t border-border pt-1">
                On the road: line + dot = sender's alliance, ring + dash = kind.
                Hover a dot for troops.
                {Object.entries(SEND_KINDS).map(([k, v]) => (
                  <div
                    key={k}
                    className="flex items-center gap-1.5"
                  >
                    <span
                      className="inline-flex size-4 items-center justify-center rounded-full bg-[#5f5f5f] text-[9px] font-bold text-white"
                      style={{ boxShadow: `0 0 0 2px ${v.colour}` }}
                    >
                      {v.badge}
                    </span>
                    {v.label}
                  </div>
                ))}
              </div>
            </details>
            <div className="flex gap-1">
              <button
                type="button"
                aria-label="Zoom out"
                disabled={zoom === 0}
                onClick={() => setZoom(zoom - 1)}
                className="rounded-full border border-border bg-background p-2 shadow disabled:opacity-40"
              >
                <LuMinus />
              </button>
              <button
                type="button"
                aria-label="Zoom in"
                disabled={zoom === ZOOMS.length - 1}
                onClick={() => setZoom(zoom + 1)}
                className="rounded-full border border-border bg-background p-2 shadow disabled:opacity-40"
              >
                <LuPlus />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default TbgReplayPage;
