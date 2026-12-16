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
// - Sell one resource for another. Merchants = Marketplace level, each carries
//   the tribe's merchant capacity of what is given.
// - Rate, in resources given per 100 received (whole numbers): 200 at level 1,
//   down to 125 at level 20. What you get is rounded down.
// - The amount is the player's (TraviSim: just enough for what the next order
//   is missing), capped by the free merchants, the stock and storage room.
// - Instant. The merchants it needed are busy for 2 h / server speed.
//
// Keep in step with TraviSim (travisim/village.py npc_trade_quote).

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

export type NpcTradeQuoteArgs = {
  sell: Resource;
  buy: Resource;
  // what the player wants to sell
  give: number;
  // current stock (may have fractions)
  resources: Resources;
  warehouseCapacity: number;
  granaryCapacity: number;
  marketplaceLevel: number;
  freeMerchants: number;
  merchantCapacity: number;
};

export type NpcTradePlan = {
  sell: Resource;
  buy: Resource;
  given: number;
  received: number;
  merchantAmount: number;
};

// Sell up to `give`: never more than the free merchants carry, than the stock,
// or than buys what fits in storage. Null if nothing would be bought.
export const quoteNpcTrade = ({
  sell,
  buy,
  give,
  resources,
  warehouseCapacity,
  granaryCapacity,
  marketplaceLevel,
  freeMerchants,
  merchantCapacity,
}: NpcTradeQuoteArgs): NpcTradePlan | null => {
  if (sell === buy || marketplaceLevel < 1 || freeMerchants < 1) {
    return null;
  }
  const rate = npcTradeRate(marketplaceLevel);
  const capacity = buy === 'wheat' ? granaryCapacity : warehouseCapacity;
  const room = Math.floor(capacity - resources[buy]);
  const given = Math.min(
    Math.floor(give),
    freeMerchants * merchantCapacity,
    Math.floor(resources[sell]),
    Math.floor((Math.max(room, 0) * rate) / 100),
  );
  const received = Math.floor((Math.max(given, 0) * 100) / rate);
  if (received < 1) {
    return null;
  }
  return {
    sell,
    buy,
    given,
    received,
    merchantAmount: Math.ceil(given / merchantCapacity),
  };
};

const getServerSpeed = (database: DbFacade): number =>
  database.selectValue({
    sql: 'SELECT speed FROM servers LIMIT 1;',
    schema: z.number(),
  })!;

const getQuoteArgs = (
  database: DbFacade,
  villageId: number,
  trade: { sell: Resource; buy: Resource; give: number },
  current: ReturnType<typeof calculateResourceSiteResourcesAt>,
): NpcTradeQuoteArgs => {
  const { merchant, marketplaceLevel, usedMerchantAmount } =
    getVillageMerchantStats(database, villageId);
  return {
    ...trade,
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
  merchantCapacity: number;
  rate: number | null;
  plan: NpcTradePlan | null;
};

export const previewNpcTrade = (
  database: DbFacade,
  villageId: number,
  trade: { sell: Resource; buy: Resource; give: number },
  timestamp: number,
): NpcTradePreview => {
  const current = calculateResourceSiteResourcesAt(
    database,
    getVillageTileId(database, villageId),
    timestamp,
  );
  const args = getQuoteArgs(database, villageId, trade, current);
  return {
    marketplaceLevel: args.marketplaceLevel,
    freeMerchants: args.freeMerchants,
    merchantCapacity: args.merchantCapacity,
    rate:
      args.marketplaceLevel > 0 ? npcTradeRate(args.marketplaceLevel) : null,
    plan: quoteNpcTrade(args),
  };
};

// Trade now (at `timestamp`), up to `give`. Returns the trade, or null if
// nothing could be bought (no marketplace, no free merchants, nothing to sell
// or no room).
export const executeNpcTrade = (
  database: DbFacade,
  createEvents: CreateEvents,
  villageId: number,
  trade: { sell: Resource; buy: Resource; give: number },
  timestamp: number,
): NpcTradePlan | null => {
  let plan: NpcTradePlan | null = null;

  subtractResourceSiteResourcesAt(
    database,
    getVillageTileId(database, villageId),
    timestamp,
    (current) => {
      plan = quoteNpcTrade(getQuoteArgs(database, villageId, trade, current));
      if (plan === null) {
        return [0, 0, 0, 0] as const;
      }
      const { sell, buy, given, received } = plan;
      // A negative amount adds: the bought resource
      return RESOURCE_ORDER.map((resource) =>
        resource === sell ? given : resource === buy ? -received : 0,
      );
    },
  );

  if (plan === null) {
    return null;
  }
  const { sell, buy, given, received, merchantAmount } = plan as NpcTradePlan;
  const resources: Resources = { wood: 0, clay: 0, iron: 0, wheat: 0 };
  resources[sell] = given;

  createEvents<'npcTrade'>(database, {
    type: 'npcTrade',
    villageId,
    merchantAmount,
    resources,
    buy,
    received,
    startsAt: timestamp,
    duration: Math.ceil(NPC_TRADE_BUSY_MS / getServerSpeed(database)),
  });

  return plan;
};
