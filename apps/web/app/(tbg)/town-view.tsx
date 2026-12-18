// TBG replay (fork): a town at the cursor time in Pillage First's own layout: the resources view (18
// fields on PF's positions and colours, level badges) and the village view (buildings on PF's
// building sites). Read only: everything comes from the run log's hourly snapshot.

import { clsx } from 'clsx';
import type { TbgTownSnapshot } from 'app/(game)/(village-slug)/(map)/tbg/tbg-store';
import { BorderIndicator } from 'app/(game)/(village-slug)/components/border-indicator';
import { Icon } from 'app/components/icon';

// PF building-field.module.scss: field id -> [top, left]
const POSITIONS: Record<number, [string, string]> = {
  1: ['20%', '31%'],
  2: ['10%', '47%'],
  3: ['17%', '65%'],
  4: ['35%', '20%'],
  5: ['30%', '43%'],
  6: ['27%', '55%'],
  7: ['24%', '77%'],
  8: ['54%', '14%'],
  9: ['51%', '26%'],
  10: ['39%', '69%'],
  11: ['39%', '86%'],
  12: ['72%', '19%'],
  13: ['67%', '32%'],
  14: ['71%', '48%'],
  15: ['59%', '76%'],
  16: ['84%', '36%'],
  17: ['90%', '50%'],
  18: ['76%', '62%'],
  19: ['33%', '28%'],
  20: ['24%', '38%'],
  21: ['18%', '49%'],
  22: ['19%', '60%'],
  23: ['22%', '70%'],
  24: ['35%', '78%'],
  25: ['47%', '81%'],
  26: ['61%', '82%'],
  27: ['73%', '78%'],
  28: ['84%', '68%'],
  29: ['75%', '59%'],
  30: ['90%', '53%'],
  31: ['86%', '37%'],
  32: ['73%', '24%'],
  33: ['59%', '19%'],
  34: ['44%', '21%'],
  35: ['65%', '48%'],
  36: ['53%', '38%'],
  37: ['42%', '44%'],
  38: ['37%', '55%'],
  39: ['51%', '66%'],
  40: ['87%', '85%'],
};

// PF occupied-building-field.module.scss: field type per id, then per-layout overrides
type Res = 'wood' | 'clay' | 'iron' | 'wheat';
const BASE: Res[] = [
  'wood',
  'wheat',
  'wood',
  'iron',
  'clay',
  'clay',
  'iron',
  'wheat',
  'wheat',
  'iron',
  'iron',
  'wheat',
  'wheat',
  'wood',
  'wheat',
  'clay',
  'wood',
  'clay',
];
const OVERRIDES: Record<string, Record<number, Res>> = {
  '5436': { 10: 'wood' },
  '5346': { 5: 'wood' },
  '4536': { 10: 'clay' },
  '3546': { 1: 'clay' },
  '4356': { 5: 'iron' },
  '3456': { 1: 'iron' },
  '4437': { 10: 'wheat' },
  '4347': { 5: 'wheat' },
  '3447': { 1: 'wheat' },
  '3339': { 1: 'wheat', 5: 'wheat', 10: 'wheat' },
  '11115': {
    1: 'wheat',
    5: 'wheat',
    6: 'wheat',
    7: 'wheat',
    10: 'wheat',
    11: 'wheat',
    14: 'wheat',
    17: 'wheat',
    18: 'wheat',
  },
};
const FIELD_COLOUR: Record<Res, string> = {
  wood: '#426002',
  clay: '#C29760',
  iron: '#7B90A1',
  wheat: '#FFF600',
};
const SIM_RESOURCE: Record<Res, string> = {
  wood: 'wood',
  clay: 'clay',
  iron: 'iron',
  wheat: 'crop',
};

const fieldTypes = (layout: string): Res[] =>
  BASE.map((r, i) => OVERRIDES[layout]?.[i + 1] ?? r);

// the town's fields on PF's field ids: n-th wood field of the sim -> n-th wood site of the layout
const fieldsOnSites = (town: TbgTownSnapshot, layout: string) => {
  const seen: Record<string, number> = {};
  return fieldTypes(layout).map((res, i) => {
    const k = SIM_RESOURCE[res];
    seen[k] = (seen[k] ?? 0) + 1;
    return {
      id: i + 1,
      res,
      name: `${k}_${seen[k]}`,
      level: town.fields[`${k}_${seen[k]}`] ?? 0,
    };
  });
};

// PF's fixed sites: main building 26, rally point 39, wall 40; the rest fill 19-38 in this order
const BUILDING_ORDER = [
  'warehouse',
  'granary',
  'marketplace',
  'residence',
  'barracks',
  'academy',
  'smithy',
  'stable',
  'cranny',
  'heros_mansion',
  'embassy',
  'town_hall',
  'workshop',
  'sawmill',
  'brickyard',
  'iron_foundry',
  'grain_mill',
  'bakery',
  'warehouse_2',
  'granary_2',
  'cranny_2',
  'cranny_3',
  'cranny_4',
];
const FREE_SITES = Array.from({ length: 21 }, (_, i) => i + 19).filter(
  (id) => id !== 26 && id !== 39,
);

const buildingsOnSites = (town: TbgTownSnapshot) => {
  const out = new Map<number, { name: string; level: number }>();
  const level = (b: string) => town.buildings[b] ?? 0;
  out.set(26, { name: 'main_building', level: level('main_building') });
  out.set(39, { name: 'rally_point', level: level('rally_point') });
  const wall = ['gaul_wall', 'roman_wall', 'teutonic_wall'].find(
    (w) => level(w) > 0,
  );
  out.set(40, { name: wall ?? 'gaul_wall', level: wall ? level(wall) : 0 });
  const rest = [
    ...BUILDING_ORDER.filter((b) => level(b) > 0),
    ...Object.keys(town.buildings).filter(
      (b) =>
        level(b) > 0 &&
        !BUILDING_ORDER.includes(b) &&
        !['main_building', 'rally_point'].includes(b) &&
        !b.endsWith('_wall'),
    ),
  ];
  for (const [i, name] of rest.slice(0, FREE_SITES.length).entries()) {
    out.set(FREE_SITES[i], { name, level: level(name) });
  }
  return out;
};

const pretty = (s: string) => {
  const out = s
    .replace(/_(\d)$/, ' $1')
    .replaceAll('_', ' ')
    .replace('heros', "hero's");
  return out.charAt(0).toUpperCase() + out.slice(1);
};

const Site = ({ id, children }: { id: number; children: React.ReactNode }) => (
  <div
    className="absolute -translate-x-1/2 -translate-y-1/2 flex items-center justify-center"
    style={{ top: POSITIONS[id][0], left: POSITIONS[id][1] }}
  >
    {children}
  </div>
);

const LevelBadge = ({
  level,
  upgrading,
}: {
  level: number;
  upgrading: boolean;
}) => (
  <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none">
    <BorderIndicator
      variant={upgrading ? 'orange' : 'gray'}
      backgroundVariant={upgrading ? 'orange' : 'white'}
    >
      {level}
    </BorderIndicator>
  </div>
);

export const TownView = ({
  town,
  layout,
  view,
  onVillage,
}: {
  town: TbgTownSnapshot;
  layout: string;
  view: 'resources' | 'village';
  onVillage: () => void;
}) => {
  const upgrading = new Set(town.building.map((b) => b.building));
  return (
    <div
      className="relative aspect-16/10 min-w-[460px] max-w-5xl w-full"
      data-testid={`tbg-${view}-view`}
    >
      {view === 'resources' &&
        fieldsOnSites(town, layout).map((f) => (
          <Site
            key={f.id}
            id={f.id}
          >
            <div
              title={`${pretty(f.res)} field, level ${f.level}`}
              className="relative size-10 lg:size-16 rounded-full border border-black/10"
              style={{ backgroundColor: FIELD_COLOUR[f.res] }}
            >
              <LevelBadge
                level={f.level}
                upgrading={upgrading.has(f.name)}
              />
            </div>
          </Site>
        ))}
      {view === 'resources' && (
        <button
          type="button"
          onClick={onVillage}
          className="absolute text-xs lg:size-24 lg:text-sm left-1/2 top-1/2 size-14 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-red-500 bg-background/60"
        >
          Village
        </button>
      )}
      {view === 'village' &&
        [...buildingsOnSites(town)].map(([id, b]) => (
          <Site
            key={id}
            id={id}
          >
            <div
              title={`${pretty(b.name)}, level ${b.level}`}
              className={clsx(
                'relative size-10 lg:size-16 rounded-full border',
                b.level > 0
                  ? 'border-black/10 bg-[#d6c7a1]'
                  : 'border-dashed border-black/30 bg-white/30',
              )}
            >
              {b.level > 0 && (
                <>
                  <LevelBadge
                    level={b.level}
                    upgrading={upgrading.has(b.name)}
                  />
                  <span className="absolute left-1/2 top-[calc(50%+20px)] lg:top-[calc(50%+25px)] -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-xs border border-border bg-background px-0.5 md:px-1 text-3xs md:text-2xs">
                    {pretty(b.name)}
                  </span>
                </>
              )}
            </div>
          </Site>
        ))}
      {view === 'village' &&
        FREE_SITES.filter((id) => !buildingsOnSites(town).has(id)).map((id) => (
          <Site
            key={id}
            id={id}
          >
            <div className="size-10 lg:size-16 rounded-full border border-dashed border-black/20 bg-white/20" />
          </Site>
        ))}
    </div>
  );
};

// PF's top bar style: the town's stock and production
export const ResourceBar = ({ town }: { town: TbgTownSnapshot }) => (
  <div className="flex flex-wrap items-center justify-center gap-2">
    {(['wood', 'clay', 'iron', 'wheat'] as const).map((r) => (
      <div
        key={r}
        className="inline-flex items-center justify-center gap-2 rounded-sm border border-[#f1f1f1] bg-background px-2 py-1 text-sm tabular-nums shadow-sm"
      >
        <Icon
          type={r}
          className="size-4"
          shouldShowTooltip={false}
        />
        <span>{Math.round(town.resources[SIM_RESOURCE[r]] ?? 0)}</span>
        <span className="text-xs text-muted-foreground">
          {Math.round(town.production[SIM_RESOURCE[r]] ?? 0)}/h
        </span>
      </div>
    ))}
  </div>
);
