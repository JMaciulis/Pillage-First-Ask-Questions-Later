// Local testing (fork): TraviSim rules for raids and scouting.
//
// Pillage First raids only take loot so far, and scouts do nothing. With the
// "TraviSim combat" setting on (an imported TraviSim run with raids or scouts
// turns it on), a raid fights first with Pillage First's own combat engine
// (resolveCombat, until now only used by the combat simulator), and a movement
// of scouts only is resolved as scouting with TraviSim's rule (see
// travisim/combat.py: 35 scouting points per attacking scout against the
// defending scouts' infantry defence times the wall bonus, raid loss formula).
// Both write reports with Pillage First's report tables.

import { z } from 'zod';
import { PLAYER_ID } from '@pillage-first/game-assets/player';
import {
  calculateTotalCarryCapacity,
  calculateTotalUnitWheatConsumption,
} from '@pillage-first/game-assets/utils/troops';
import { getUnitDefinition } from '@pillage-first/game-assets/utils/units';
import { getWallBuildingId } from '@pillage-first/game-assets/village';
import type { BattleUnit } from '@pillage-first/types/models/battle';
import type { GameEvent } from '@pillage-first/types/models/game-event';
import { tribeSchema } from '@pillage-first/types/models/tribe';
import type { Troop } from '@pillage-first/types/models/troop';
import type { UnitId } from '@pillage-first/types/models/unit';
import type { DbFacade } from '@pillage-first/utils/facades/database';
import { calculateComputedEffect } from '@pillage-first/utils/game/calculate-computed-effect';
import {
  calculateCombatLossRates,
  getBuildingDefence,
} from '@pillage-first/utils/game/combat';
import { resolveCombat } from '../combat-engine';
import type { CreateEvents } from '../http/events/resolver';
import {
  selectAllRelevantEffectsByIdQuery,
  updateWheatProductionByTroopsAndTileIdEffectQuery,
} from '../queries/effect-queries';
import { selectCombatDefensesQuery } from '../queries/troop-movement-queries';
import { selectTribeByVillageId } from '../queries/village-queries';
import { getCombatInput, stealResourcesFromTarget } from './combat';
import { addRaidedLoot } from './raided-total';
import { insertBattleReport, insertScoutingReport } from './report';
import {
  calculateResourceSiteResourcesAt,
  updateResourceSiteResourcesAt,
} from './resource-site';
import { combatDefensesSchema } from './zod/battle-schemas';
import { apiEffectsJsonSchema } from './zod/effect-schemas';

export const SCOUT_ATTACK = 35;

const ensureSettingsTable = (database: DbFacade): void => {
  database.exec({
    sql: `
      CREATE TABLE IF NOT EXISTS travisim_settings (
        key TEXT PRIMARY KEY,
        value INTEGER NOT NULL
      );
    `,
  });
};

export const isTravisimCombatEnabled = (database: DbFacade): boolean => {
  const exists =
    database.selectValue({
      sql: "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'travisim_settings';",
      schema: z.number(),
    }) === 1;
  if (!exists) {
    return false;
  }
  return (
    database.selectValue({
      sql: "SELECT COALESCE(MAX(value), 0) FROM travisim_settings WHERE key = 'combat';",
      schema: z.number(),
    }) === 1
  );
};

export const setTravisimCombatEnabled = (
  database: DbFacade,
  enabled: boolean,
): void => {
  ensureSettingsTable(database);
  database.exec({
    sql: `
      INSERT INTO travisim_settings (key, value) VALUES ('combat', $value)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value;
    `,
    bind: { $value: enabled ? 1 : 0 },
  });
};

type OffensiveMovement =
  | GameEvent<'troopMovementRaid'>
  | GameEvent<'troopMovementAttack'>;

const villageIdByTileId = (database: DbFacade, tileId: number) =>
  database.selectValue({
    sql: 'SELECT id FROM villages WHERE tile_id = $tile_id;',
    bind: { $tile_id: tileId },
    schema: z.number().nullable(),
  }) ?? null;

export const getCrannyCapacity = (
  database: DbFacade,
  villageId: number | null,
  tileId: number,
): number => {
  if (villageId === null) {
    return 0;
  }
  const effects = database.selectValue({
    sql: selectAllRelevantEffectsByIdQuery,
    bind: { $effect_id: 'crannyCapacity', $village_id: villageId },
    schema: apiEffectsJsonSchema,
  })!;
  if (!effects.some(({ type }) => type === 'base')) {
    return 0;
  }
  return calculateComputedEffect('crannyCapacity', effects, tileId).total;
};

// Upkeep of dead troops stops (the effect holds what the village's troops eat).
const removeUpkeep = (
  database: DbFacade,
  tileId: number,
  troops: { unitId: UnitId; amount: number }[],
  timestamp: number,
): void => {
  const upkeep = calculateTotalUnitWheatConsumption(troops);
  if (upkeep === 0) {
    return;
  }
  updateResourceSiteResourcesAt(database, tileId, timestamp);
  database.exec({
    sql: updateWheatProductionByTroopsAndTileIdEffectQuery,
    bind: { $tile_id: tileId, $increase_amount: -upkeep },
  });
};

// Set the defenders at home in the target village to their amounts after
// the battle (only the village's own troops: NPC villages have no others).
const setHomeTroops = (
  database: DbFacade,
  tileId: number,
  after: Map<UnitId, number>,
): void => {
  for (const [unitId, amount] of after) {
    const bind = { $unit_id: unitId, $tile_id: tileId, $amount: amount };
    database.exec({
      sql:
        amount > 0
          ? `UPDATE troops SET amount = $amount
             WHERE unit_id = (SELECT id FROM unit_ids WHERE unit = $unit_id)
               AND tile_id = $tile_id AND source_tile_id = $tile_id;`
          : `DELETE FROM troops
             WHERE unit_id = (SELECT id FROM unit_ids WHERE unit = $unit_id)
               AND tile_id = $tile_id AND source_tile_id = $tile_id
               AND $amount = 0;`,
      bind,
    });
  }
};

// Survivors keep their rows (tile, source) in order; losses come off the end.
const survivingTroops = (
  troops: Troop[],
  after: Map<UnitId, number>,
): Troop[] => {
  const left = new Map(after);
  const result: Troop[] = [];
  for (const troop of troops) {
    const amount = Math.min(troop.amount, left.get(troop.unitId) ?? 0);
    left.set(troop.unitId, (left.get(troop.unitId) ?? 0) - amount);
    if (amount > 0) {
      result.push({ ...troop, amount });
    }
  }
  return result;
};

const countTroops = (troops: { amount: number }[]): number => {
  let total = 0;
  for (const { amount } of troops) {
    total += amount;
  }
  return total;
};

const lossOutcome = (before: number, after: number) =>
  after === before ? 'NoLoss' : after === 0 ? 'FullLoss' : 'SomeLoss';

const sendHome = (
  database: DbFacade,
  createEvents: CreateEvents,
  event: OffensiveMovement,
  troops: Troop[],
  loot: [number, number, number, number],
): void => {
  if (troops.length === 0) {
    return;
  }
  createEvents<'troopMovementReturn'>(database, {
    villageId: event.villageId,
    troops,
    startsAt: event.resolvesAt,
    targetTileId: event.originTileId,
    originTileId: event.targetTileId,
    type: 'troopMovementReturn',
    originalMovementType: event.type,
    loot,
  });
};

export const resolveTravisimRaid = (
  database: DbFacade,
  createEvents: CreateEvents,
  event: GameEvent<'troopMovementRaid'>,
): void => {
  const { resolvesAt, originTileId, targetTileId, troops } = event;
  const input = getCombatInput(database, event);
  const result = resolveCombat(input);

  const attackerAfter = new Map<UnitId, number>();
  const attackerLost: { unitId: UnitId; amount: number }[] = [];
  for (const unit of result.attacker.units) {
    attackerAfter.set(unit.unitId, unit.amountAfter);
    attackerLost.push({
      unitId: unit.unitId,
      amount: unit.amountBefore - unit.amountAfter,
    });
  }
  const defenderAfter = new Map<UnitId, number>();
  const defenderLost: { unitId: UnitId; amount: number }[] = [];
  for (const unit of result.defender.units) {
    defenderAfter.set(unit.unitId, unit.amountAfter);
    defenderLost.push({
      unitId: unit.unitId,
      amount: unit.amountBefore - unit.amountAfter,
    });
  }

  const targetVillageId = villageIdByTileId(database, targetTileId);
  setHomeTroops(database, targetTileId, defenderAfter);
  removeUpkeep(database, originTileId, attackerLost, resolvesAt);
  removeUpkeep(database, targetTileId, defenderLost, resolvesAt);

  const survivors = survivingTroops(troops, attackerAfter);
  const loot = stealResourcesFromTarget(
    database,
    targetVillageId,
    targetTileId,
    resolvesAt,
    calculateTotalCarryCapacity(survivors),
    getCrannyCapacity(database, targetVillageId, targetTileId),
  );
  sendHome(database, createEvents, event, survivors, loot);
  addRaidedLoot(database, event.villageId, loot);

  const before = countTroops(troops);
  const after = countTroops(survivors);
  const defender = database.selectValue({
    sql: 'SELECT player_id FROM villages WHERE tile_id = $tile_id;',
    bind: { $tile_id: targetTileId },
    schema: z.number().nullable(),
  });
  const toReportUnits = (units: BattleUnit[]) =>
    units.filter(({ unitId }) => unitId !== 'HERO');

  insertBattleReport(database, {
    villageId: event.villageId,
    timestamp: resolvesAt,
    outcome: `attacker${lossOutcome(before, after)}`,
    originTileId,
    targetTileId,
    isRaid: true,
    loot,
    attackerPoints: result.statistics.attacker.points,
    defenderPoints: result.statistics.defender.points,
    loyaltyBefore: null,
    loyaltyAfter: null,
    conquest: null,
    villageDestroyed: false,
    trapsDestroyed: 0,
    rescuedUnits: [],
    capturedAnimals: [],
    stolenItems: [],
    attacker: {
      playerId: PLAYER_ID,
      tileId: originTileId,
      units: toReportUnits(result.attacker.units),
      hero: null,
    },
    defender: {
      playerId: defender ?? null,
      tileId: targetTileId,
      // Like Travian, the defenders are only seen if someone comes back
      units: after > 0 ? toReportUnits(result.defender.units) : [],
      hero: null,
    },
    reinforcements: [],
    siegeResults: [],
  });
};

export const isScoutingMovement = (event: OffensiveMovement): boolean =>
  event.scoutingTarget !== undefined &&
  event.troops.length > 0 &&
  event.troops.every(
    ({ unitId }) => getUnitDefinition(unitId).tier === 'scout',
  );

export const resolveTravisimScouting = (
  database: DbFacade,
  createEvents: CreateEvents,
  event: OffensiveMovement,
): void => {
  const { resolvesAt, originTileId, targetTileId, troops } = event;
  const target = event.scoutingTarget ?? 'resources';
  const targetVillageId = villageIdByTileId(database, targetTileId);

  const defenders = database.selectObjects({
    sql: `
      SELECT ui.unit AS unitId, tr.amount
      FROM troops tr JOIN unit_ids ui ON ui.id = tr.unit_id
      WHERE tr.tile_id = $tile_id AND tr.source_tile_id = $tile_id;
    `,
    bind: { $tile_id: targetTileId },
    schema: z.strictObject({ unitId: z.string(), amount: z.number() }),
  }) as { unitId: UnitId; amount: number }[];

  const tribe = database.selectValue({
    sql: `
      SELECT ti.tribe FROM villages v
        JOIN players p ON p.id = v.player_id
        JOIN tribe_ids ti ON ti.id = p.tribe_id
      WHERE v.tile_id = $tile_id;
    `,
    bind: { $tile_id: targetTileId },
    schema: z.string().nullable(),
  });

  const defenses =
    targetVillageId === null
      ? { wallLevel: 0, residenceLevel: 0, stonemasonLevel: 0 }
      : database.selectObject({
          sql: selectCombatDefensesQuery,
          bind: { $village_id: targetVillageId },
          schema: combatDefensesSchema,
        })!;

  const scouts = countTroops(troops);
  const attack = SCOUT_ATTACK * scouts;
  const wallMultiplier =
    tribe === null
      ? 1
      : getBuildingDefence(
          tribe as Parameters<typeof getBuildingDefence>[0],
          defenses.wallLevel,
          0,
        ).wallMultiplier;
  let defence = 0;
  let defending = 0;
  for (const { unitId, amount } of defenders) {
    const unit = getUnitDefinition(unitId);
    if (unit.tier === 'scout') {
      defence += unit.infantryDefence * amount;
      defending += amount;
    }
  }
  defence *= wallMultiplier;

  const rates =
    defending === 0
      ? { attacker: 0, defender: 0 }
      : calculateCombatLossRates(
          'raid',
          Math.round(attack),
          Math.round(defence),
          scouts + defending,
        );

  const attackerAfter = new Map<UnitId, number>();
  for (const { unitId, amount } of troops) {
    attackerAfter.set(unitId, amount - Math.round(amount * rates.attacker));
  }
  const defenderAfter = new Map<UnitId, number>();
  for (const { unitId, amount } of defenders) {
    if (getUnitDefinition(unitId).tier === 'scout') {
      defenderAfter.set(unitId, amount - Math.round(amount * rates.defender));
    }
  }
  setHomeTroops(database, targetTileId, defenderAfter);
  removeUpkeep(
    database,
    originTileId,
    troops.map(({ unitId, amount }) => ({
      unitId,
      amount: amount - (attackerAfter.get(unitId) ?? 0),
    })),
    resolvesAt,
  );

  const survivors = survivingTroops(troops, attackerAfter);
  sendHome(database, createEvents, event, survivors, [0, 0, 0, 0]);
  const successful = survivors.length > 0;
  const left = countTroops(survivors);

  const site = successful
    ? calculateResourceSiteResourcesAt(database, targetTileId, resolvesAt)
    : null;
  const defendersAfter = defenders.map(({ unitId, amount }) => ({
    unitId,
    amount: defenderAfter.get(unitId) ?? amount,
  }));

  insertScoutingReport(database, {
    villageId: event.villageId,
    timestamp: resolvesAt,
    outcome: `scoutAttacker${lossOutcome(scouts, left)}`,
    originTileId,
    targetTileId,
    perspective: 'attacker',
    successful,
    target,
    attacker: {
      tribe: database.selectValue({
        sql: selectTribeByVillageId,
        bind: { $village_id: event.villageId },
        schema: tribeSchema,
      })!,
      units: troops.map(({ unitId, amount }) => ({
        unitId,
        amountBefore: amount,
        amountAfter: attackerAfter.get(unitId) ?? 0,
      })),
    },
    defender: {
      tribe: (tribe ?? 'nature') as never,
      units:
        successful && target === 'defensiveStructures' ? defendersAfter : [],
    },
    ...(site && target === 'resources'
      ? {
          resources: {
            wood: Math.floor(site.currentWood),
            clay: Math.floor(site.currentClay),
            iron: Math.floor(site.currentIron),
            wheat: Math.floor(site.currentWheat),
          },
        }
      : {}),
    ...(successful && target === 'defensiveStructures' && tribe !== null
      ? {
          defensiveStructures: [
            {
              buildingId: getWallBuildingId(
                tribe as Parameters<typeof getWallBuildingId>[0],
              ),
              level: defenses.wallLevel,
            },
          ],
        }
      : {}),
  });
};
