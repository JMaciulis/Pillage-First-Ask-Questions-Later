import { describe, expect, test } from 'vitest';
import {
  type NpcTradePlanArgs,
  npcTradeRate,
  npcTradeReceived,
  planNpcTrade,
} from '../npc-trade';

// Same rule as TraviSim (travisim/village.py npc_trade_plan). These cases were
// worked out by TraviSim, so both give exactly the same trade.
const TRAVISIM_CASES: (NpcTradePlanArgs & {
  expected: ReturnType<typeof planNpcTrade>;
})[] = [
  {
    buy: 'iron',
    resources: {
      wood: 5000,
      clay: 1000,
      iron: 800,
      wheat: 3000,
    },
    warehouseCapacity: 11800,
    granaryCapacity: 11800,
    marketplaceLevel: 5,
    freeMerchants: 5,
    merchantCapacity: 750,
    expected: {
      given: {
        wood: 2538,
        clay: 0,
        iron: 0,
        wheat: 538,
      },
      received: 1662,
      merchantAmount: 5,
    },
  },
  {
    buy: 'iron',
    resources: {
      wood: 9000,
      clay: 1000,
      iron: 0,
      wheat: 1000,
    },
    warehouseCapacity: 11800,
    granaryCapacity: 11800,
    marketplaceLevel: 2,
    freeMerchants: 2,
    merchantCapacity: 500,
    expected: {
      given: {
        wood: 1000,
        clay: 0,
        iron: 0,
        wheat: 0,
      },
      received: 507,
      merchantAmount: 2,
    },
  },
  {
    buy: 'wheat',
    resources: {
      wood: 6000,
      clay: 6000,
      iron: 6000,
      wheat: 0,
    },
    warehouseCapacity: 11800,
    granaryCapacity: 1200,
    marketplaceLevel: 20,
    freeMerchants: 20,
    merchantCapacity: 1000,
    expected: {
      given: {
        wood: 500,
        clay: 500,
        iron: 500,
        wheat: 0,
      },
      received: 1200,
      merchantAmount: 2,
    },
  },
  {
    buy: 'clay',
    resources: {
      wood: 2345.7,
      clay: 120.2,
      iron: 980.9,
      wheat: 2345.1,
    },
    warehouseCapacity: 7800,
    granaryCapacity: 7800,
    marketplaceLevel: 1,
    freeMerchants: 1,
    merchantCapacity: 750,
    expected: {
      given: {
        wood: 375,
        clay: 0,
        iron: 0,
        wheat: 375,
      },
      received: 375,
      merchantAmount: 1,
    },
  },
  {
    buy: 'wood',
    resources: {
      wood: 1000,
      clay: 1000,
      iron: 1000,
      wheat: 1000,
    },
    warehouseCapacity: 11800,
    granaryCapacity: 11800,
    marketplaceLevel: 13,
    freeMerchants: 13,
    merchantCapacity: 500,
    expected: null,
  },
  {
    buy: 'iron',
    resources: {
      wood: 7777,
      clay: 7776,
      iron: 10,
      wheat: 7775,
    },
    warehouseCapacity: 17600,
    granaryCapacity: 17600,
    marketplaceLevel: 7,
    freeMerchants: 7,
    merchantCapacity: 1000,
    expected: {
      given: {
        wood: 2335,
        clay: 2333,
        iron: 0,
        wheat: 2332,
      },
      received: 3954,
      merchantAmount: 7,
    },
  },
];

describe('npc trade (local testing)', () => {
  test('rate goes from 2:1 at level 1 to 1.25:1 at level 20', () => {
    const rates = Array.from({ length: 20 }, (_, i) => npcTradeRate(i + 1));
    expect(rates).toStrictEqual([
      200, 197, 193, 189, 185, 181, 177, 173, 169, 165, 161, 157, 153, 149, 145,
      141, 137, 133, 129, 125,
    ]);
    expect(npcTradeReceived(1000, 1)).toBe(500);
    expect(npcTradeReceived(1000, 20)).toBe(800);
    expect(() => npcTradeRate(0)).toThrow();
  });

  test.each(TRAVISIM_CASES)(
    'same plan as TraviSim: buy $buy at marketplace $marketplaceLevel',
    ({ expected, ...args }) => {
      expect(planNpcTrade(args)).toStrictEqual(expected);
    },
  );

  test('no free merchants, no trade', () => {
    expect(planNpcTrade({ ...TRAVISIM_CASES[0], freeMerchants: 0 })).toBeNull();
  });
});
