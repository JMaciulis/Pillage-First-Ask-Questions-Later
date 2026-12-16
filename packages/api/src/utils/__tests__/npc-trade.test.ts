import { describe, expect, test } from 'vitest';
import {
  type NpcTradeQuoteArgs,
  npcTradeRate,
  npcTradeReceived,
  quoteNpcTrade,
} from '../npc-trade';

const base: NpcTradeQuoteArgs = {
  sell: 'wood',
  buy: 'iron',
  give: 602,
  resources: { wood: 1000, clay: 1000, iron: 1000, wheat: 1000 },
  warehouseCapacity: 11_800,
  granaryCapacity: 11_800,
  marketplaceLevel: 1,
  freeMerchants: 1,
  merchantCapacity: 750,
};

// Same numbers as TraviSim's tests/test_npc_trade.py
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

  test('sells the amount asked for', () => {
    expect(quoteNpcTrade(base)).toStrictEqual({
      sell: 'wood',
      buy: 'iron',
      given: 602,
      received: 301,
      merchantAmount: 1,
    });
  });

  test('merchants, stock and storage room cap the amount', () => {
    // 2 Roman merchants carry 1000
    expect(
      quoteNpcTrade({
        ...base,
        give: 5000,
        resources: { ...base.resources, wood: 9000 },
        marketplaceLevel: 2,
        freeMerchants: 2,
        merchantCapacity: 500,
      })?.given,
    ).toBe(1000);
    expect(
      quoteNpcTrade({
        ...base,
        give: 700,
        resources: { ...base.resources, wood: 300 },
      })?.given,
    ).toBe(300);
    const full = quoteNpcTrade({
      ...base,
      buy: 'wheat',
      give: 750,
      granaryCapacity: 1200,
      resources: { ...base.resources, wheat: 1100 },
    });
    expect(full?.received).toBe(100);
  });

  test('no trade without merchants, a marketplace or something bought', () => {
    expect(quoteNpcTrade({ ...base, freeMerchants: 0 })).toBeNull();
    expect(quoteNpcTrade({ ...base, marketplaceLevel: 0 })).toBeNull();
    expect(quoteNpcTrade({ ...base, give: 1 })).toBeNull();
    expect(quoteNpcTrade({ ...base, buy: 'wood' })).toBeNull();
  });
});
