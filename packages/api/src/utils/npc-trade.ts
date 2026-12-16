import { z } from 'zod';
import type { Resource, Resources } from '@pillage-first/types/models/resource';
import type { DbFacade } from '@pillage-first/utils/facades/database';
import type { CreateEvents } from '../http/events/resolver';
import { getVillageMerchantStats } from './marketplace';
import {
  calculateResourceSiteResourcesAt,
  subtractResourceSiteResourcesAt,
} from './resource-site';
import { getVillageTileId } from './village';

// Local testing (fork): NPC trade in the Marketplace, the same rule as
// TraviSim (travisim/village.py `npc_trade`). Not in Pillage First or Travian.
//
// - Buy one resource with the other three. Merchants = Marketplace level, each
//   carries the tribe's merchant capacity of what is given.
// - Rate, in resources given per 100 received (whole numbers): 200 at level 1,
//   down to 125 at level 20. What you get is rounded down.
// - The village gives from its largest stocks first, taking them down to a
//   common level, and stops when the bought resource reaches that level, the
//   free merchants are full, or its storage is full.
// - Instant. The merchants it needed are busy for 2 h / server speed.
//
// Keep in step with TraviSim: tests in __tests__/npc-trade.test.ts use the
// same cases as TraviSim's tests/test_npc_trade.py.

export const NPC_TRADE_RATE_L1 = 200;
export const NPC_TRADE_RATE_L20 = 125;
export const NPC_TRADE_BUSY_MS = 2 * 60 * 60 * 1000;
const MAX_MARKETPLACE_LEVEL = 20;

export const RESOURCE_ORDER: Resource[] = ['wood', 'clay', 'iron', 'wheat'];

export const npcTradeRate = (marketplaceLevel: number): number => {
  if (marketplaceLevel < 1) {
    throw new Error('NPC trade needs a marketplace');
  }
  const drop = NPC_TRADE_RATE_L1 - NPC_TRADE_RATE_L20;
  return (
    NPC_TRADE_RATE_L1 -
    Math.floor((drop * (marketplaceLevel - 1)) / (MAX_MARKETPLACE_LEVEL - 1))
  );
};

export const npcTradeReceived = (given: number, marketplaceLevel: number) =>
  Math.floor((given * 100) / npcTradeRate(marketplaceLevel));

const sum = (numbers: Iterable<number>): number => {
  let total = 0;
  for (const n of numbers) {
    total += n;
  }
  return total;
};

// The level the largest stocks come down to when `taken` is taken from the top
const waterLevel = (stocks: number[], taken: number): number => {
  const sorted = [...stocks].sort((a, b) => b - a);
  for (let k = 1; k <= sorted.length; k += 1) {
    const top = sum(sorted.slice(0, k));
    const level = (top - taken) / k;
    if (k === sorted.length || level >= sorted[k]) {
      return Math.max(level, 0);
    }
  }
  return 0;
};

// Whole amounts to take, `total` in all, largest stocks first (taken down to a
// common level; what rounding leaves goes to the largest, in resource order)
const takeFromTop = (
  stock: Map<Resource, number>,
  total: number,
): Map<Resource, number> => {
  const level = waterLevel([...stock.values()], total);
  const given = new Map<Resource, number>();
  for (const [resource, amount] of stock) {
    given.set(resource, Math.max(Math.floor(amount - level), 0));
  }
  let left = total - sum(given.values());
  const order = [...stock.keys()].sort(
    (a, b) => stock.get(b)! - given.get(b)! - (stock.get(a)! - given.get(a)!),
  );
  for (const resource of order) {
    if (left <= 0) {
      break;
    }
    if (stock.get(resource)! - given.get(resource)! > 0) {
      given.set(resource, given.get(resource)! + 1);
      left -= 1;
    }
  }
  return given;
};

export type NpcTradePlanArgs = {
  buy: Resource;
  // current stock (may have fractions)
  resources: Resources;
  warehouseCapacity: number;
  granaryCapacity: number;
  marketplaceLevel: number;
  freeMerchants: number;
  merchantCapacity: number;
};

export type NpcTradePlan = {
  given: Resources;
  received: number;
  merchantAmount: number;
};

export const planNpcTrade = ({
  buy,
  resources,
  warehouseCapacity,
  granaryCapacity,
  marketplaceLevel,
  freeMerchants,
  merchantCapacity,
}: NpcTradePlanArgs): NpcTradePlan | null => {
  if (marketplaceLevel < 1 || freeMerchants < 1) {
    return null;
  }
  const rate = npcTradeRate(marketplaceLevel);
  const capacity = buy === 'wheat' ? granaryCapacity : warehouseCapacity;
  const room = Math.floor(capacity - resources[buy]);
  if (room < 1) {
    return null;
  }
  const x = Math.floor(resources[buy]);
  const stock = new Map<Resource, number>();
  for (const resource of RESOURCE_ORDER) {
    if (resource !== buy) {
      stock.set(resource, Math.max(Math.floor(resources[resource]), 0));
    }
  }
  const stocks = [...stock.values()];
  const top = Math.min(
    freeMerchants * merchantCapacity,
    Math.floor((room * rate) / 100),
    sum(stocks),
  );
  // Largest total given that keeps `buy` at or below the givers' level
  let lo = 0;
  let hi = top;
  while (lo < hi) {
    const mid = Math.floor((lo + hi + 1) / 2);
    if (x + Math.floor((mid * 100) / rate) <= waterLevel(stocks, mid)) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  const received = Math.floor((lo * 100) / rate);
  if (received < 1) {
    return null;
  }
  const taken = takeFromTop(stock, lo);
  const given: Resources = { wood: 0, clay: 0, iron: 0, wheat: 0 };
  for (const [resource, amount] of taken) {
    given[resource] = amount;
  }
  return {
    given,
    received,
    merchantAmount: Math.ceil(lo / merchantCapacity),
  };
};

const getServerSpeed = (database: DbFacade): number =>
  database.selectValue({
    sql: 'SELECT speed FROM servers LIMIT 1;',
    schema: z.number(),
  })!;

const getPlanArgs = (
  database: DbFacade,
  villageId: number,
  buy: Resource,
  current: ReturnType<typeof calculateResourceSiteResourcesAt>,
): NpcTradePlanArgs => {
  const { merchant, marketplaceLevel, usedMerchantAmount } =
    getVillageMerchantStats(database, villageId);
  return {
    buy,
    resources: {
      wood: current.currentWood,
      clay: current.currentClay,
      iron: current.currentIron,
      wheat: current.currentWheat,
    },
    warehouseCapacity: current.warehouseCapacity,
    granaryCapacity: current.granaryCapacity,
    marketplaceLevel,
    freeMerchants: marketplaceLevel - usedMerchantAmount,
    merchantCapacity: merchant.merchantCapacity,
  };
};

export type NpcTradePreview = {
  marketplaceLevel: number;
  freeMerchants: number;
  rate: number | null;
  plan: NpcTradePlan | null;
};

export const previewNpcTrade = (
  database: DbFacade,
  villageId: number,
  buy: Resource,
  timestamp: number,
): NpcTradePreview => {
  const current = calculateResourceSiteResourcesAt(
    database,
    getVillageTileId(database, villageId),
    timestamp,
  );
  const args = getPlanArgs(database, villageId, buy, current);
  return {
    marketplaceLevel: args.marketplaceLevel,
    freeMerchants: args.freeMerchants,
    rate:
      args.marketplaceLevel > 0 ? npcTradeRate(args.marketplaceLevel) : null,
    plan: planNpcTrade(args),
  };
};

// Trade now (at `timestamp`). Returns the trade, or null if nothing could be
// bought (no marketplace, no free merchants, or nothing to trade).
export const executeNpcTrade = (
  database: DbFacade,
  createEvents: CreateEvents,
  villageId: number,
  buy: Resource,
  timestamp: number,
): NpcTradePlan | null => {
  let plan: NpcTradePlan | null = null;

  subtractResourceSiteResourcesAt(
    database,
    getVillageTileId(database, villageId),
    timestamp,
    (current) => {
      plan = planNpcTrade(getPlanArgs(database, villageId, buy, current));
      if (plan === null) {
        return [0, 0, 0, 0] as const;
      }
      const { given, received } = plan;
      // A negative amount adds: the bought resource
      return RESOURCE_ORDER.map((resource) =>
        resource === buy ? -received : given[resource],
      );
    },
  );

  if (plan === null) {
    return null;
  }
  const { given, received, merchantAmount } = plan as NpcTradePlan;

  createEvents<'npcTrade'>(database, {
    type: 'npcTrade',
    villageId,
    merchantAmount,
    resources: given,
    buy,
    received,
    startsAt: timestamp,
    duration: Math.ceil(NPC_TRADE_BUSY_MS / getServerSpeed(database)),
  });

  return plan;
};
