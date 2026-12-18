// TBG display mode (fork): Pillage First shows a TraviSim lord-world run without simulating it.
//
// The run is a TraviSim event log (format tbg-log/1, JSON Lines, usually gzipped): a header, events
// and an hourly snapshot. PF only reads it: towns, owners, alliance colours, shrines and free cities
// are drawn over the map of the same seed (23223ca711, map size 100), on the tile ids the log names.
// A game-time cursor is shared with the stats window (public/tbg/alliance-stats.html) through
// BroadcastChannel('tbg-clock'): {t, playing, rate}, t in game seconds since the start.

import { useSyncExternalStore } from 'react';

export type TbgLine = { t: number; type: string } & Record<string, unknown>;

export type TbgTownSnapshot = {
  id: string;
  name: string;
  lord: number;
  tile: number;
  x: number;
  y: number;
  capital: boolean;
  pop: number;
  buildings: Record<string, number>;
  fields: Record<string, number>;
  troops_home: Record<string, number>;
  troops_away: Record<string, number>;
  resources: Record<string, number>;
  production: Record<string, number>;
  control: number;
  vector: Record<string, number>;
  orders: {
    id: string;
    kind: string;
    target: string;
    size: string;
    expires: number;
    at?: number;
  }[];
  building: { building: string; level: number; done: number }[];
  training: Record<string, number>;
  settlers: number;
  spent: Record<string, number>;
  reinforcements: Record<string, Record<string, number>>;
};

export type TbgSnapshot = {
  t: number;
  towns: TbgTownSnapshot[];
  alliances: Record<string, number>[];
  shrines: {
    id: string;
    holder: number | null;
    garrison: Record<string, number>;
    stationed: Record<string, Record<string, number>>;
    points: Record<string, number>;
  }[];
  free_cities: { id: string; troops: Record<string, number> }[];
};

export type TbgHeader = {
  format: string;
  seed: string;
  run: number;
  days: number;
  alliances: {
    id: number;
    name: string;
    colour: string;
    king: number;
    lords: number[];
  }[];
  lords: { id: number; persona: string; alliance: number; capital: string }[];
  free_cities: {
    id: string;
    tile: number;
    x: number;
    y: number;
    name: string;
    tribe: string;
  }[];
  shrines: {
    id: string;
    tile: number;
    x: number;
    y: number;
    points_per_h: number;
  }[];
  npc_villages?: {
    id: string;
    x: number;
    y: number;
    population: number;
    tribe: string;
  }[];
  start_towns?: { id: string; tile: number; name: string; lord: number }[];
  // PF artwork of every tile in the area: [tile id, x, y, field layout or oasis graphics]
  map?: [number, number, number, string | number][];
};

// one leg of troops / settlers on the road (from a "send" event)
export type TbgSend = {
  t: number;
  arrives: number;
  kind: string;
  from: string;
  to: string;
  troops: Record<string, number>;
  resources: Record<string, number>;
  settlers: number;
  order: string;
};

// what each movement kind means, its colour (ring + line) and one-letter badge
export const SEND_KINDS: Record<
  string,
  { label: string; colour: string; badge: string; dash?: string }
> = {
  attack: { label: 'Attack', colour: '#ec4647', badge: '⚔' },
  raid: { label: 'Raid', colour: '#f47230', badge: 'R', dash: '4 3' },
  reinforce: {
    label: 'Reinforcement',
    colour: '#257de0',
    badge: '⛨',
    dash: '1 3',
  },
  hold: {
    label: 'Shrine garrison',
    colour: '#7b4fd1',
    badge: '⛨',
    dash: '1 3',
  },
  ship: { label: 'Resources', colour: '#d4a017', badge: '$', dash: '6 3' },
  found: {
    label: 'Settlers',
    colour: '#ffffff',
    badge: '⚑',
    dash: '6 2 1 2',
  },
};

// movements on the road at time t (newest first)
export const sendsAt = (run: TbgRun, t: number): TbgSend[] => {
  let lo = 0;
  let hi = run.sends.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (run.sends[mid].t <= t) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  const out: TbgSend[] = [];
  for (let i = lo - 1; i >= 0; i -= 1) {
    const s = run.sends[i];
    if (t - s.t > 2 * 86400) {
      break;
    }
    if (s.arrives > t) {
      out.push(s);
    }
  }
  return out;
};

export const describeSend = (s: TbgSend, names: Map<string, string>) => {
  const what = [
    Object.entries(s.troops)
      .filter(([, c]) => c > 0)
      .map(([u, c]) => `${c} ${u.toLowerCase().replaceAll('_', ' ')}`)
      .join(', '),
    s.settlers ? `${s.settlers} settlers` : '',
    s.kind === 'ship' || s.kind === 'found'
      ? Object.entries(s.resources)
          .map(([r, v]) => `${v} ${r}`)
          .join(', ')
      : '',
  ]
    .filter(Boolean)
    .join(' + ');
  const name = (k: string) =>
    names.get(k) ?? (k.startsWith('tile:') ? 'empty tile' : k);
  return {
    title: `${SEND_KINDS[s.kind]?.label ?? s.kind}: ${name(s.from)} → ${name(s.to)}`,
    what: what || 'nothing',
    lands: `lands day ${(s.arrives / 86400).toFixed(2)}`,
  };
};

// readable names of every place at time t: towns (with their lord), shrines, free cities, NPCs
export const placeNames = (run: TbgRun, t: number): Map<string, string> => {
  const out = new Map<string, string>();
  for (const npc of run.header.npc_villages ?? []) {
    out.set(npc.id, 'NPC village');
  }
  for (const city of run.header.free_cities) {
    out.set(city.id, `free city ${city.name}`);
  }
  for (const shrine of run.header.shrines) {
    out.set(shrine.id, `shrine ${shrine.id}`);
  }
  for (const town of snapshotAt(run, t)?.towns ?? []) {
    out.set(town.id, `${town.name} (lord ${town.lord})`);
  }
  return out;
};

export type TbgRun = {
  name: string;
  blob: Blob;
  header: TbgHeader;
  snapshots: TbgSnapshot[];
  // town key -> its events (build_start, train_start, directive, order_report, battle), in time order
  townEvents: Map<string, TbgLine[]>;
  // ownership changes between snapshots
  ownership: TbgLine[];
  battles: TbgLine[];
  sends: TbgSend[];
  // place key (T1, F3, S0, N123, tile:5513) -> PF tile id; tile id -> [x, y]
  tileOf: Map<string, number>;
  xyOf: Map<number, [number, number]>;
};

export type TbgOverlay = {
  kind: 'town' | 'shrine' | 'free-city';
  key: string;
  label: string;
  colour: string | null; // alliance colour; null = neutral
  size: 'sm' | 'md' | 'lg';
  capital: boolean;
  underAttack: boolean;
};

type State = {
  run: TbgRun | null;
  t: number;
  playing: boolean;
  rate: number; // game seconds per real second
  selected: string | null; // place key
  status: string;
  view: TbgView;
};

// the standalone replay page: the world map or the clicked town's PF-style views
export type TbgView = 'map' | 'resources' | 'village';

let state: State = {
  run: null,
  t: 0,
  playing: false,
  rate: 3600,
  selected: null,
  status: '',
  view: 'map',
};
const listeners = new Set<() => void>();

const emit = (next: Partial<State>) => {
  state = { ...state, ...next };
  for (const l of listeners) {
    l();
  }
};

const channel =
  typeof BroadcastChannel === 'undefined'
    ? null
    : new BroadcastChannel('tbg-clock');

const broadcast = () => {
  channel?.postMessage({
    t: state.t,
    playing: state.playing,
    rate: state.rate,
  });
};

if (channel) {
  channel.onmessage = (event: MessageEvent) => {
    const data = event.data ?? {};
    if (data.type === 'hello' && state.run) {
      // a stats window opened: hand it the same log and the clock
      channel.postMessage({
        type: 'log',
        blob: state.run.blob,
        name: state.run.name,
      });
      broadcast();
      return;
    }
    if (typeof data.t === 'number') {
      emit({
        t: data.t,
        playing: Boolean(data.playing),
        rate: Number(data.rate) || state.rate,
      });
    }
  };
}

// -- loading ---------------------------------------------------------------------------------------

const isGzip = async (blob: Blob) => {
  const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  return head[0] === 0x1f && head[1] === 0x8b;
};

const readText = async (blob: Blob) => {
  if (!(await isGzip(blob))) {
    return await blob.text();
  }
  const stream = blob.stream().pipeThrough(new DecompressionStream('gzip'));
  return await new Response(stream).text();
};

const TOWN_EVENTS = new Set([
  'build_start',
  'train_start',
  'research_start',
  'directive',
  'order_report',
  'npc_trade',
]);

export const parseTbgLog = (text: string, name: string, blob: Blob): TbgRun => {
  let header: TbgHeader | null = null;
  const snapshots: TbgSnapshot[] = [];
  const townEvents = new Map<string, TbgLine[]>();
  const ownership: TbgLine[] = [];
  const battles: TbgLine[] = [];
  const sends: TbgSend[] = [];
  const push = (key: string, line: TbgLine) => {
    const list = townEvents.get(key);
    if (list) {
      list.push(line);
    } else {
      townEvents.set(key, [line]);
    }
  };
  for (const raw of text.split('\n')) {
    if (!raw) {
      continue;
    }
    const line = JSON.parse(raw) as TbgLine;
    if (line.type === 'header') {
      header = line as unknown as TbgHeader;
    } else if (line.type === 'snapshot') {
      snapshots.push(line as unknown as TbgSnapshot);
    } else if (line.type === 'town_founded' || line.type === 'town_taken') {
      ownership.push(line);
      push(String(line.town), line);
    } else if (line.type === 'send') {
      sends.push({
        t: line.t,
        arrives: Number(line.arrives),
        kind: String(line.kind),
        from: String(line.from),
        to: String(line.to),
        troops: (line.troops as Record<string, number>) ?? {},
        resources: (line.resources as Record<string, number>) ?? {},
        settlers: Number(line.settlers ?? 0),
        order: String(line.order ?? ''),
      });
    } else if (line.type === 'battle') {
      battles.push(line);
      push(String(line.place), line);
    } else if (TOWN_EVENTS.has(line.type) && typeof line.town === 'string') {
      push(line.town, line);
    }
  }
  if (!header || header.format !== 'tbg-log/1') {
    throw new Error('not a TraviSim tbg-log/1 file');
  }
  const tileOf = new Map<string, number>();
  const xyOf = new Map<number, [number, number]>();
  const byXy = new Map<string, number>();
  for (const [id, x, y] of header.map ?? []) {
    xyOf.set(id, [x, y]);
    byXy.set(`${x}|${y}`, id);
  }
  for (const town of header.start_towns ?? []) {
    tileOf.set(town.id, town.tile);
  }
  for (const e of ownership) {
    if (e.type === 'town_founded') {
      tileOf.set(String(e.town), Number(e.tile));
    }
  }
  for (const place of [...header.shrines, ...header.free_cities]) {
    tileOf.set(place.id, place.tile);
    xyOf.set(place.tile, xyOf.get(place.tile) ?? [place.x, place.y]);
  }
  for (const npc of header.npc_villages ?? []) {
    const tile = byXy.get(`${npc.x}|${npc.y}`);
    if (tile !== undefined) {
      tileOf.set(npc.id, tile);
    }
  }
  return {
    name,
    blob,
    header,
    snapshots,
    townEvents,
    ownership,
    battles,
    sends,
    tileOf,
    xyOf,
  };
};

export const tileOfPlace = (run: TbgRun, key: string): number | undefined =>
  key.startsWith('tile:') ? Number(key.slice(5)) : run.tileOf.get(key);

export const setTbgView = (view: TbgView) => emit({ view });

// open a town in the PF-style resources view
export const openTbgTown = (key: string) =>
  emit({ selected: key, view: 'resources' });

export const loadTbgLog = async (blob: Blob, name: string) => {
  emit({ status: `Loading ${name}…` });
  try {
    const run = parseTbgLog(await readText(blob), name, blob);
    emit({
      run,
      t: 0,
      playing: false,
      selected: null,
      status: '',
      view: 'map',
    });
    channel?.postMessage({ type: 'log', blob, name });
  } catch (error) {
    emit({ status: `Could not read ${name}: ${(error as Error).message}` });
  }
};

export const closeTbgLog = () => {
  emit({ run: null, playing: false, selected: null, status: '', view: 'map' });
};

// -- clock -----------------------------------------------------------------------------------------

export const setTbgClock = (
  next: Partial<Pick<State, 't' | 'playing' | 'rate'>>,
) => {
  const max = state.run ? state.run.header.days * 86400 : 0;
  const t = Math.max(0, Math.min(max, next.t ?? state.t));
  emit({ ...next, t });
  broadcast();
};

export const selectTbgPlace = (key: string | null) => emit({ selected: key });

let lastFrame = 0;
let lastBroadcast = 0;
const frame = (now: number) => {
  const dt = lastFrame ? (now - lastFrame) / 1000 : 0;
  lastFrame = now;
  if (state.playing && state.run) {
    const max = state.run.header.days * 86400;
    const t = Math.min(max, state.t + dt * state.rate);
    emit({ t, playing: t < max });
    if (now - lastBroadcast > 1000) {
      broadcast();
      lastBroadcast = now;
    }
  }
  requestAnimationFrame(frame);
};
if (typeof requestAnimationFrame !== 'undefined') {
  requestAnimationFrame(frame);
}

// -- reading the run at a time ---------------------------------------------------------------------

const lastIndexAtOrBefore = <T extends { t: number }>(list: T[], t: number) => {
  let lo = 0;
  let hi = list.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].t <= t) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
};

export const snapshotAt = (run: TbgRun, t: number): TbgSnapshot | null => {
  const i = lastIndexAtOrBefore(run.snapshots, t);
  return i >= 0 ? run.snapshots[i] : null;
};

export const eventsUntil = (run: TbgRun, key: string, t: number): TbgLine[] => {
  const list = run.townEvents.get(key) ?? [];
  return list.slice(0, lastIndexAtOrBefore(list, t) + 1);
};

export const allianceOfLord = (run: TbgRun, lord: number) =>
  run.header.lords.find((l) => l.id === lord)?.alliance ?? null;

export const allianceColour = (run: TbgRun, alliance: number | null) =>
  alliance === null
    ? null
    : (run.header.alliances.find((a) => a.id === alliance)?.colour ?? null);

const sizeOf = (pop: number): TbgOverlay['size'] =>
  pop < 250 ? 'sm' : pop < 750 ? 'md' : 'lg';

// Everything to draw over the map at time t, by PF tile id.
export const overlayAt = (run: TbgRun, t: number): Map<number, TbgOverlay> => {
  const out = new Map<number, TbgOverlay>();
  const snap = snapshotAt(run, t);
  const owners = new Map<
    string,
    { lord: number; tile: number; pop: number; name: string; capital: boolean }
  >();
  for (const town of snap?.towns ?? []) {
    owners.set(town.id, {
      lord: town.lord,
      tile: town.tile,
      pop: town.pop,
      name: town.name,
      capital: town.capital,
    });
  }
  const from = snap ? snap.t : -1;
  for (const e of run.ownership) {
    if (e.t <= from) {
      continue;
    }
    if (e.t > t) {
      break;
    }
    const key = String(e.town);
    if (e.type === 'town_founded') {
      owners.set(key, {
        lord: Number(e.lord),
        tile: Number(e.tile),
        pop: 2,
        name: String(e.name ?? key),
        capital: false,
      });
    } else {
      const known = owners.get(key);
      if (known) {
        known.lord = Number(e.to);
      }
    }
  }
  const attacked = new Set<string>();
  for (let i = lastIndexAtOrBefore(run.battles, t); i >= 0; i -= 1) {
    const b = run.battles[i];
    if (t - b.t > 3600) {
      break;
    }
    attacked.add(String(b.place));
  }
  for (const [key, town] of owners) {
    const alliance = allianceOfLord(run, town.lord);
    out.set(town.tile, {
      kind: 'town',
      key,
      label: `${town.name} (lord ${town.lord})`,
      colour: allianceColour(run, alliance),
      size: sizeOf(town.pop),
      capital: town.capital,
      underAttack: attacked.has(key),
    });
  }
  for (const shrine of run.header.shrines) {
    const holder =
      snap?.shrines.find((s) => s.id === shrine.id)?.holder ?? null;
    out.set(shrine.tile, {
      kind: 'shrine',
      key: shrine.id,
      label: `Shrine ${shrine.id} (${shrine.points_per_h} pt/h)`,
      colour: allianceColour(run, holder),
      size: shrine.points_per_h > 1 ? 'lg' : 'md',
      capital: false,
      underAttack: attacked.has(shrine.id),
    });
  }
  for (const city of run.header.free_cities) {
    out.set(city.tile, {
      kind: 'free-city',
      key: city.id,
      label: `Free city ${city.id}: ${city.name}`,
      colour: null,
      size: 'md',
      capital: false,
      underAttack: attacked.has(city.id),
    });
  }
  return out;
};

// -- React -----------------------------------------------------------------------------------------

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useTbg = () =>
  useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  );
