// TBG display mode (fork): the control panel over the map (load a run, play / pause / seek, open
// the stats window) and the details of the clicked town, shrine or free city at the cursor time.

import { type ReactNode, useMemo } from 'react';
import { FaCrown, FaHouse } from 'react-icons/fa6';
import {
  GiBarracksTent,
  GiCash,
  GiCrossedSwords,
  GiFlagObjective,
  GiHammerNails,
  GiMagnifyingGlass,
  GiRun,
  GiShield,
  GiSwordwoman,
  GiWheat,
} from 'react-icons/gi';
import { Icon } from 'app/components/icon';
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
        <span
          className="inline-flex w-24 items-center gap-1"
          style={{ color: AXIS[axis].colour }}
        >
          {AXIS[axis].icon}
          {axis}
        </span>
        <span className="h-2.5 flex-1 rounded bg-muted">
          <span
            className="block h-2.5 rounded"
            style={{
              width: `${Math.round((vector[axis] ?? 0) * 100)}%`,
              background: AXIS[axis].colour,
            }}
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
  const colour = allianceColour(run, alliance) ?? '#5f5f5f';
  const lord = run.header.lords.find((l) => l.id === town.lord);
  const directives = events
    .filter((e) => e.type === 'directive')
    .slice(-4)
    .reverse();
  const builds = groupRuns(
    events
      .filter(
        (e) =>
          e.type === 'build_start' ||
          e.type === 'train_start' ||
          e.type === 'research_start',
      )
      .slice(-60),
  )
    .slice(-12)
    .reverse();
  const fights = events
    .filter((e) =>
      ['battle', 'order_report', 'town_taken', 'town_founded'].includes(e.type),
    )
    .slice(-8)
    .reverse();
  return (
    <div className="flex flex-col gap-3">
      <header
        className="-mx-3 -mt-3 rounded-t-md px-3 py-2 text-white"
        style={{ background: colour }}
      >
        <div className="flex items-center gap-1.5 text-sm font-semibold">
          {town.capital && <FaCrown className="text-[#f2c94c]" />}
          {town.name}
          <span className="font-normal opacity-90">
            ({town.x}|{town.y})
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 opacity-95">
          <PersonaBadge persona={lord?.persona ?? '?'} />
          lord {town.lord} ·{' '}
          {run.header.alliances.find((a) => a.id === alliance)?.name} · pop{' '}
          {town.pop}
        </div>
      </header>
      <ControlBar value={town.control} />
      <Section title="Vector sent to the mayor">
        <VectorBars vector={town.vector} />
      </Section>
      <Section title="Lord's orders">
        {town.orders.length === 0 ? (
          <p className="text-muted-foreground">none</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {town.orders.map((o) => (
              <OrderChip
                key={o.id}
                kind={o.kind}
                text={`${o.target} · ${o.size}${o.at ? ` · lands d${day(o.at)}` : ''} · expires d${day(o.expires)}`}
              />
            ))}
          </ul>
        )}
      </Section>
      <Section title="Last directives">
        <ul className="flex flex-col gap-1">
          {directives.map((d) => (
            <li
              key={`${d.t}`}
              className="flex items-center gap-2"
            >
              <span className="w-12 text-muted-foreground tabular-nums">
                d{day(d.t)}
              </span>
              <AxisStack values={d.vector as Record<string, number>} />
              <span className="flex flex-wrap gap-1">
                {(d.orders as { kind: string; target: string }[]).map((o) => (
                  <KindTag
                    key={`${o.kind}${o.target}`}
                    kind={o.kind}
                    text={o.target}
                  />
                ))}
              </span>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Now">
        <div className="flex flex-wrap gap-1">
          {(['wood', 'clay', 'iron', 'crop'] as const).map((r) => (
            <span
              key={r}
              className="inline-flex items-center gap-1 rounded border border-border px-1.5 tabular-nums"
            >
              <Icon
                type={r === 'crop' ? 'wheat' : r}
                className="size-3.5"
                shouldShowTooltip={false}
              />
              {n(town.resources[r] ?? 0)}
            </span>
          ))}
        </div>
        <TroopRow
          label="Home"
          icon={<FaHouse />}
          units={town.troops_home}
        />
        <TroopRow
          label="Away"
          icon={<GiRun />}
          units={town.troops_away}
        />
        <TroopRow
          label="Training"
          icon={<GiBarracksTent />}
          units={town.training}
        />
        {town.building.length > 0 && (
          <p className="flex items-center gap-1">
            <GiHammerNails className="text-muted-foreground" />
            {town.building
              .map(
                (b) =>
                  `${pretty(b.building)} → ${b.level}, done d${day(b.done)}`,
              )
              .join(', ')}
          </p>
        )}
        <div className="mt-1">
          <span className="text-muted-foreground">Spent so far</span>
          <AxisStack
            values={town.spent}
            wide
          />
        </div>
      </Section>
      <Section title="Build orders (newest first)">
        <ul className="flex flex-col gap-0.5">
          {builds.map((g) => (
            <li
              key={`${g.first.t}-${describe(g.first)}`}
              className="flex items-center gap-1.5 border-l-4 pl-1.5"
              style={{ borderColor: AXIS[String(g.first.axis)]?.colour }}
            >
              <span className="w-12 text-muted-foreground tabular-nums">
                d{day(g.last.t)}
              </span>
              <BuildIcon e={g.first} />
              <span className="flex-1">{describeShort(g.first)}</span>
              {g.count > 1 && (
                <span className="rounded bg-muted px-1 tabular-nums">
                  ×{g.count}
                </span>
              )}
            </li>
          ))}
        </ul>
      </Section>
      {fights.length > 0 && (
        <Section title="Battles and orders">
          <ul className="flex flex-col gap-0.5">
            {fights.map((e) => (
              <EventRow
                key={`${e.t}-${e.type}-${describe(e)}`}
                e={e}
              />
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
};

// -- small visual pieces -----------------------------------------------------------------------

export const AXIS: Record<string, { colour: string; icon: ReactNode }> = {
  economy: { colour: '#3f9d2f', icon: <GiWheat /> },
  expansion: { colour: '#8e5bd6', icon: <GiFlagObjective /> },
  military: { colour: '#e0413e', icon: <GiCrossedSwords /> },
  defence: { colour: '#257de0', icon: <GiShield /> },
};

const PERSONA: Record<string, { colour: string; icon: ReactNode }> = {
  builder: { colour: '#3f9d2f', icon: <GiHammerNails /> },
  expander: { colour: '#8e5bd6', icon: <GiFlagObjective /> },
  raider: { colour: '#e0413e', icon: <GiCrossedSwords /> },
  turtle: { colour: '#257de0', icon: <GiShield /> },
};

const PersonaBadge = ({ persona }: { persona: string }) => (
  <span
    className="inline-flex items-center gap-1 rounded-full bg-white px-1.5 font-medium"
    style={{ color: PERSONA[persona]?.colour ?? '#191919' }}
  >
    {PERSONA[persona]?.icon}
    {persona}
  </span>
);

const Section = ({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) => (
  <section className="flex flex-col gap-1">
    <h4 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
      {title}
    </h4>
    {children}
  </section>
);

const ControlBar = ({ value }: { value: number }) => (
  <div className="flex items-center gap-2">
    <span className="w-14 text-muted-foreground">control</span>
    <span className="h-2 flex-1 rounded bg-muted">
      <span
        className="block h-2 rounded"
        style={{
          width: `${Math.max(0, Math.min(100, value))}%`,
          background:
            value >= 99 ? '#3f9d2f' : value >= 50 ? '#d4a017' : '#e0413e',
        }}
      />
    </span>
    <span className="w-12 text-right tabular-nums">
      {Math.round(value)}/100
    </span>
  </div>
);

// one bar split by axis share (directive vectors, spending)
const AxisStack = ({
  values,
  wide = false,
}: {
  values: Record<string, number>;
  wide?: boolean;
}) => {
  let total = 0;
  for (const a of AXES) {
    total += values[a] ?? 0;
  }
  return (
    <span
      className={`flex h-3 overflow-hidden rounded ${wide ? 'w-full' : 'w-28'}`}
      title={AXES.map((a) => `${a} ${n(values[a] ?? 0)}`).join(' · ')}
    >
      {AXES.map((a) => (
        <span
          key={a}
          style={{
            width: `${total ? ((values[a] ?? 0) / total) * 100 : 0}%`,
            background: AXIS[a].colour,
          }}
        />
      ))}
    </span>
  );
};

const ORDER_KIND: Record<
  string,
  { colour: string; icon: ReactNode; label: string }
> = {
  attack: { colour: '#ec4647', icon: <GiCrossedSwords />, label: 'Attack' },
  raid: { colour: '#f47230', icon: <GiSwordwoman />, label: 'Raid' },
  reinforce: { colour: '#257de0', icon: <GiShield />, label: 'Reinforce' },
  hold: { colour: '#7b4fd1', icon: <GiShield />, label: 'Hold' },
  ship: { colour: '#d4a017', icon: <GiCash />, label: 'Ship' },
  found: { colour: '#3f9d2f', icon: <GiFlagObjective />, label: 'Found' },
};

const KindTag = ({ kind, text }: { kind: string; text: string }) => {
  const k = ORDER_KIND[kind] ?? { colour: '#5f5f5f', icon: null, label: kind };
  return (
    <span
      className="inline-flex items-center gap-1 rounded px-1 text-white"
      style={{ background: k.colour }}
      title={k.label}
    >
      {k.icon}
      {text.startsWith('tile:') ? 'tile' : text}
    </span>
  );
};

const OrderChip = ({ kind, text }: { kind: string; text: string }) => {
  const k = ORDER_KIND[kind] ?? { colour: '#5f5f5f', icon: null, label: kind };
  return (
    <li
      className="flex items-center gap-1.5 rounded border-l-4 bg-muted/40 px-1.5 py-0.5"
      style={{ borderColor: k.colour }}
    >
      <span style={{ color: k.colour }}>{k.icon}</span>
      <strong>{k.label}</strong> {text}
    </li>
  );
};

const unitIcon = (u: string) =>
  u.toLowerCase().replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

const TroopRow = ({
  label,
  icon,
  units,
}: {
  label: string;
  icon: ReactNode;
  units: Record<string, number> | undefined;
}) => {
  const list = Object.entries(units ?? {}).filter(([, c]) => c > 0);
  return (
    <p className="flex flex-wrap items-center gap-1.5">
      <span className="inline-flex w-16 items-center gap-1 text-muted-foreground">
        {icon}
        {label}
      </span>
      {list.length === 0 && <span className="text-muted-foreground">-</span>}
      {list.map(([u, c]) => (
        <span
          key={u}
          className="inline-flex items-center gap-0.5 tabular-nums"
          title={pretty(u.toLowerCase())}
        >
          <Icon
            // biome-ignore lint/suspicious/noExplicitAny: unit ids map onto PF icon names
            type={unitIcon(u) as any}
            className="size-3.5"
            shouldShowTooltip={false}
          />
          {c}
        </span>
      ))}
    </p>
  );
};

const pretty = (s: string) => s.replaceAll('_', ' ');

// build time in game time: "12 min", "4.4 h"
const dur = (seconds: number) =>
  seconds < 3600
    ? `${Math.round(seconds / 60)} min`
    : `${(seconds / 3600).toFixed(1)} h`;

const describeShort = (e: TbgLine): string => {
  switch (e.type) {
    case 'build_start':
      return `${pretty(String(e.building))} → ${e.level} · ${dur(Number(e.done) - e.t)}`;
    case 'train_start':
      return `${e.count} ${pretty(String(e.unit).toLowerCase())}`;
    case 'research_start':
      return `research ${pretty(String(e.unit).toLowerCase())}`;
    default:
      return describe(e);
  }
};

const BuildIcon = ({ e }: { e: TbgLine }) => {
  if (e.type === 'train_start') {
    return (
      <Icon
        // biome-ignore lint/suspicious/noExplicitAny: unit ids map onto PF icon names
        type={unitIcon(String(e.unit)) as any}
        className="size-3.5"
        shouldShowTooltip={false}
      />
    );
  }
  if (e.type === 'research_start') {
    return <GiMagnifyingGlass />;
  }
  return <GiHammerNails />;
};

// "train 5 phalanx" fourteen times in a row -> one line ×14
const groupRuns = (list: TbgLine[]) => {
  const out: { first: TbgLine; last: TbgLine; count: number }[] = [];
  for (const e of list) {
    const prev = out.at(-1);
    const key = e.type === 'train_start' ? `${e.type}${e.unit}` : '';
    const prevKey =
      prev && prev.first.type === 'train_start'
        ? `${prev.first.type}${prev.first.unit}`
        : null;
    if (prev && key && key === prevKey) {
      prev.last = e;
      prev.count += 1;
    } else {
      out.push({ first: e, last: e, count: 1 });
    }
  }
  return out;
};

const EventRow = ({ e }: { e: TbgLine }) => {
  const good =
    e.type === 'town_founded' ||
    (e.type === 'battle' && e.won === false) ||
    (e.type === 'order_report' && e.result === 'done');
  const bad =
    e.type === 'town_taken' ||
    (e.type === 'battle' && e.won === true) ||
    (e.type === 'order_report' && e.result !== 'done');
  return (
    <li className="flex items-start gap-1.5">
      <span className="w-12 shrink-0 text-muted-foreground tabular-nums">
        d{day(e.t)}
      </span>
      <span
        className="mt-1 size-2 shrink-0 rounded-full"
        style={{ background: good ? '#3f9d2f' : bad ? '#e0413e' : '#9c9c9c' }}
      />
      <span>{describe(e)}</span>
    </li>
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
