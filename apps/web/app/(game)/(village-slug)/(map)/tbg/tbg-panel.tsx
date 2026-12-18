// TBG display mode (fork): the control panel over the map (load a run, play / pause / seek, open
// the stats window) and the details of the clicked town, shrine or free city at the cursor time.

import { useMemo } from 'react';
import {
  allianceColour,
  allianceOfLord,
  closeTbgLog,
  eventsUntil,
  loadTbgLog,
  selectTbgPlace,
  setTbgClock,
  snapshotAt,
  type TbgLine,
  type TbgRun,
  useTbg,
} from './tbg-store';

export const RATES: [number, string][] = [
  [600, '10 min/s'],
  [3600, '1 h/s'],
  [21600, '6 h/s'],
  [86400, '1 day/s'],
];
const AXES = ['economy', 'expansion', 'military', 'defence'];

export const day = (t: number) => (t / 86400).toFixed(2);
export const n = (v: number) =>
  Math.abs(v) >= 1e6
    ? `${(v / 1e6).toFixed(2)}M`
    : Math.abs(v) >= 1e4
      ? `${Math.round(v / 1e3)}k`
      : String(Math.round(v));
export const troops = (t: Record<string, number> | undefined) =>
  Object.entries(t ?? {})
    .filter(([, c]) => c > 0)
    .map(([u, c]) => `${c} ${u.toLowerCase().replaceAll('_', ' ')}`)
    .join(', ') || 'none';

export const Swatch = ({ colour }: { colour: string | null }) => (
  <span
    className="inline-block size-3 rounded-full border border-border align-middle"
    style={{ background: colour ?? '#9c9c9c' }}
  />
);

export const openStatsWindow = () => {
  window.open('/tbg/alliance-stats.html', 'tbg-stats', 'width=1400,height=900');
};

const describe = (e: TbgLine): string => {
  switch (e.type) {
    case 'build_start':
      return `build ${String(e.building).replaceAll('_', ' ')} to level ${e.level} (${e.axis})`;
    case 'train_start':
      return `train ${e.count} ${String(e.unit).toLowerCase().replaceAll('_', ' ')} (${e.axis})`;
    case 'research_start':
      return `research ${String(e.unit).toLowerCase().replaceAll('_', ' ')}`;
    case 'npc_trade':
      return `NPC trade ${e.given} ${e.sell} → ${e.received} ${e.buy}`;
    case 'order_report':
      return `order ${e.order} (${e.kind} ${e.target}): ${e.result}`;
    case 'town_founded':
      return `founded by lord ${e.lord}`;
    case 'town_taken':
      return `taken: lord ${e.from} → lord ${e.to}`;
    case 'battle':
      return `${e.mode} by lord ${e.attacker}: ${e.won ? 'attackers won' : 'defenders held'}${
        Number(e.control_drop) > 0 ? `, control −${e.control_drop}` : ''
      }`;
    default:
      return e.type;
  }
};

const VectorBars = ({ vector }: { vector: Record<string, number> }) => (
  <div className="flex flex-col gap-1">
    {AXES.map((axis) => (
      <div
        key={axis}
        className="flex items-center gap-2"
      >
        <span className="w-20 text-muted-foreground">{axis}</span>
        <span className="h-2 flex-1 rounded bg-muted">
          <span
            className="block h-2 rounded bg-primary"
            style={{ width: `${Math.round((vector[axis] ?? 0) * 100)}%` }}
          />
        </span>
        <span className="w-10 text-right tabular-nums">
          {(vector[axis] ?? 0).toFixed(2)}
        </span>
      </div>
    ))}
  </div>
);

export const TownDetails = ({
  run,
  t,
  place,
}: {
  run: TbgRun;
  t: number;
  place: string;
}) => {
  const snap = snapshotAt(run, t);
  const events = eventsUntil(run, place, t);
  if (place.startsWith('S')) {
    const shrine = run.header.shrines.find((s) => s.id === place);
    const now = snap?.shrines.find((s) => s.id === place);
    return (
      <div className="flex flex-col gap-2">
        <h3 className="font-semibold">
          Shrine {place} ({shrine?.x}|{shrine?.y}), {shrine?.points_per_h} pt/h
        </h3>
        <p>
          Holder: <Swatch colour={allianceColour(run, now?.holder ?? null)} />{' '}
          {now?.holder == null
            ? 'nobody'
            : run.header.alliances.find((a) => a.id === now.holder)?.name}
        </p>
        <p>Neutral garrison: {troops(now?.garrison)}</p>
        <StationedByAlliance
          run={run}
          towns={snap?.towns ?? []}
          stationed={now?.stationed ?? {}}
        />
        <div className="flex flex-wrap items-center gap-1">
          Points:
          {Object.entries(now?.points ?? {}).length === 0 && ' none yet'}
          {Object.entries(now?.points ?? {}).map(([a, p]) => {
            const al = run.header.alliances.find((x) => String(x.id) === a);
            return (
              <span
                key={a}
                className="rounded px-1.5 text-white"
                style={{ background: al?.colour ?? '#5f5f5f' }}
              >
                {al?.name} {p}
              </span>
            );
          })}
        </div>
        <Recent events={events} />
      </div>
    );
  }
  if (place.startsWith('F')) {
    const city = run.header.free_cities.find((c) => c.id === place);
    const now = snap?.free_cities.find((c) => c.id === place);
    return (
      <div className="flex flex-col gap-2">
        <h3 className="font-semibold">
          Free city {place}: {city?.name} ({city?.x}|{city?.y})
        </h3>
        <p>Defends, regrows troops, can't be taken.</p>
        <p>Troops: {troops(now?.troops)}</p>
        <Recent events={events} />
      </div>
    );
  }
  const town = snap?.towns.find((x) => x.id === place);
  if (!town) {
    return (
      <p>
        {place} doesn't exist yet at day {day(t)}.
      </p>
    );
  }
  const alliance = allianceOfLord(run, town.lord);
  const lord = run.header.lords.find((l) => l.id === town.lord);
  const directives = events
    .filter((e) => e.type === 'directive')
    .slice(-3)
    .reverse();
  const builds = events
    .filter(
      (e) =>
        e.type === 'build_start' ||
        e.type === 'train_start' ||
        e.type === 'research_start',
    )
    .slice(-15)
    .reverse();
  return (
    <div className="flex flex-col gap-2">
      <h3 className="font-semibold">
        <Swatch colour={allianceColour(run, alliance)} /> {town.name} ({town.x}|
        {town.y}){town.capital ? ' · capital' : ''}
      </h3>
      <p className="text-muted-foreground">
        Lord {town.lord} ({lord?.persona}),{' '}
        {run.header.alliances.find((a) => a.id === alliance)?.name} · pop{' '}
        {town.pop} · control {town.control}/100 · as of day {day(snap?.t ?? 0)}
      </p>
      <section>
        <h4 className="font-medium">Vector sent to the mayor</h4>
        <VectorBars vector={town.vector} />
      </section>
      <section>
        <h4 className="font-medium">Lord's open orders</h4>
        {town.orders.length === 0 ? (
          <p className="text-muted-foreground">none</p>
        ) : (
          <ul className="ml-4 list-disc">
            {town.orders.map((o) => (
              <li key={o.id}>
                {o.id}: {o.kind} {o.target} ({o.size})
                {o.at ? `, land day ${day(o.at)}` : ''}, expires day{' '}
                {day(o.expires)}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h4 className="font-medium">Last directives</h4>
        <ul className="ml-4 list-disc">
          {directives.map((d) => (
            <li key={`${d.t}`}>
              day {day(d.t)}:{' '}
              {AXES.map((a) =>
                ((d.vector as Record<string, number>)[a] ?? 0).toFixed(2),
              ).join(' / ')}
              {(d.orders as { kind: string; target: string }[]).length > 0 &&
                ` · ${(d.orders as { kind: string; target: string }[]).map((o) => `${o.kind} ${o.target}`).join(', ')}`}
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h4 className="font-medium">Now</h4>
        <p>
          Building:{' '}
          {town.building
            .map((b) => `${b.building.replaceAll('_', ' ')} ${b.level}`)
            .join(', ') || 'nothing'}
          {' · '}Training: {troops(town.training)}
        </p>
        <p>Home: {troops(town.troops_home)}</p>
        <p>Away: {troops(town.troops_away)}</p>
        <p>
          Resources:{' '}
          {Object.entries(town.resources)
            .map(([r, v]) => `${r} ${n(v)}`)
            .join(' · ')}
        </p>
        <p>
          Spent: {AXES.map((a) => `${a} ${n(town.spent[a] ?? 0)}`).join(' · ')}
        </p>
      </section>
      <section>
        <h4 className="font-medium">Build orders (newest first)</h4>
        <ul className="ml-4 list-disc">
          {builds.map((e) => (
            <li key={`${e.t}-${describe(e)}`}>
              day {day(e.t)}: {describe(e)}
            </li>
          ))}
        </ul>
      </section>
      <Recent
        events={events.filter((e) =>
          ['battle', 'order_report', 'town_taken', 'town_founded'].includes(
            e.type,
          ),
        )}
      />
    </div>
  );
};

// troops at a shrine, one colour-coded block per alliance (biggest first), towns inside
const StationedByAlliance = ({
  run,
  towns,
  stationed,
}: {
  run: TbgRun;
  towns: { id: string; name: string; lord: number }[];
  stationed: Record<string, Record<string, number>>;
}) => {
  const byTown = new Map(towns.map((x) => [x.id, x]));
  const groups = new Map<
    number | null,
    { home: string; name: string; units: Record<string, number> }[]
  >();
  for (const [home, units] of Object.entries(stationed)) {
    const town = byTown.get(home);
    const alliance = town ? allianceOfLord(run, town.lord) : null;
    const list = groups.get(alliance) ?? [];
    list.push({
      home,
      name: town ? `${town.name} (lord ${town.lord})` : home,
      units,
    });
    groups.set(alliance, list);
  }
  const total = (list: { units: Record<string, number> }[]) => {
    const out: Record<string, number> = {};
    for (const { units } of list) {
      for (const [u, c] of Object.entries(units)) {
        out[u] = (out[u] ?? 0) + c;
      }
    }
    return out;
  };
  const sum = (u: Record<string, number>) => {
    let out = 0;
    for (const c of Object.values(u)) {
      out += c;
    }
    return out;
  };
  const sorted = [...groups.entries()].sort(
    (a, b) => sum(total(b[1])) - sum(total(a[1])),
  );
  if (sorted.length === 0) {
    return <p>Stationed: nobody</p>;
  }
  return (
    <div className="flex flex-col gap-1.5">
      <span>Stationed:</span>
      {sorted.map(([alliance, list]) => {
        const colour = allianceColour(run, alliance) ?? '#5f5f5f';
        const name =
          run.header.alliances.find((a) => a.id === alliance)?.name ??
          'unknown';
        return (
          <details
            key={String(alliance)}
            className="rounded border-l-4 bg-muted/40 px-2 py-1"
            style={{ borderColor: colour }}
          >
            <summary className="cursor-pointer">
              <span
                className="mr-1 rounded px-1.5 font-medium text-white"
                style={{ background: colour }}
              >
                {name}
              </span>
              {list.length} towns · {troops(total(list))}
            </summary>
            <ul className="mt-1 ml-4 list-disc">
              {list
                .sort((a, b) => sum(b.units) - sum(a.units))
                .map((x) => (
                  <li key={x.home}>
                    {x.name}: {troops(x.units)}
                  </li>
                ))}
            </ul>
          </details>
        );
      })}
    </div>
  );
};

const Recent = ({ events }: { events: TbgLine[] }) => {
  const last = events.slice(-8).reverse();
  if (last.length === 0) {
    return null;
  }
  return (
    <section>
      <h4 className="font-medium">Recent events</h4>
      <ul className="ml-4 list-disc">
        {last.map((e) => (
          <li key={`${e.t}-${e.type}-${describe(e)}`}>
            day {day(e.t)}: {describe(e)}
          </li>
        ))}
      </ul>
    </section>
  );
};

export const TbgPanel = () => {
  const { run, t, playing, rate, selected, status } = useTbg();
  const legend = useMemo(() => run?.header.alliances ?? [], [run]);
  return (
    <>
      <div
        className="absolute top-2 left-1/2 z-20 flex -translate-x-1/2 flex-wrap items-center gap-2 rounded-md border border-border bg-background/95 px-3 py-2 text-xs shadow"
        data-testid="tbg-panel"
      >
        <strong>TBG run</strong>
        <label className="cursor-pointer rounded border border-border px-2 py-1 hover:bg-accent">
          {run ? 'Load another' : 'Load run log'}
          <input
            type="file"
            accept=".gz,.jsonl"
            className="hidden"
            data-testid="tbg-file"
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
              className="rounded border border-border px-2 py-1 hover:bg-accent"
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
              className="w-56"
              onChange={(e) => setTbgClock({ t: Number(e.target.value) })}
            />
            <span className="w-16 tabular-nums">day {day(t)}</span>
            <button
              type="button"
              className="rounded border border-border px-2 py-1 hover:bg-accent"
              onClick={openStatsWindow}
            >
              Stats window
            </button>
            <button
              type="button"
              className="rounded border border-border px-2 py-1 hover:bg-accent"
              onClick={closeTbgLog}
            >
              Close
            </button>
            <span className="flex gap-2">
              {legend.map((a) => (
                <span key={a.id}>
                  <Swatch colour={a.colour} /> {a.name}
                </span>
              ))}
            </span>
          </>
        )}
        {status && <span className="text-muted-foreground">{status}</span>}
      </div>
      {run && selected && (
        <aside
          className="absolute top-16 right-2 z-20 max-h-[80%] w-[420px] overflow-y-auto rounded-md border border-border bg-background/95 p-3 text-xs shadow"
          data-testid="tbg-details"
        >
          <button
            type="button"
            className="float-right rounded border border-border px-2 hover:bg-accent"
            onClick={() => selectTbgPlace(null)}
          >
            ×
          </button>
          <TownDetails
            run={run}
            t={t}
            place={selected}
          />
        </aside>
      )}
    </>
  );
};
