import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import { prepareTestDatabase } from '@pillage-first/api/testing';
import type { DbFacade } from '@pillage-first/utils/facades/database';
import { getPlayerCulturePointsRequirementContext } from '../../../utils/culture-points';
import {
  getDeveloperSettings,
  updateDeveloperSettings,
} from '../developer-tools-controllers';
import { createControllerArgs } from './utils/controller-args';

const heroProduction = (database: DbFacade) =>
  database.selectObjects({
    sql: `
      SELECT ei.effect, e.value
      FROM effects e
        JOIN effect_ids ei ON ei.id = e.effect_id
      WHERE e.source_id = (SELECT id FROM effect_source_ids WHERE source = 'hero')
        AND e.source_specifier = 0
        AND ei.effect IN ('woodProduction', 'clayProduction', 'ironProduction', 'wheatProduction')
      ORDER BY ei.effect;
    `,
    schema: z.strictObject({ effect: z.string(), value: z.number() }),
  });

const toggle = (
  database: DbFacade,
  developerSettingName: string,
  value: boolean,
) =>
  updateDeveloperSettings(
    database,
    createControllerArgs({ path: { developerSettingName }, body: { value } }),
  );

const culturePoints = (database: DbFacade) =>
  database.selectValue({
    sql: 'SELECT culture_points FROM culture_points LIMIT 1;',
    schema: z.number(),
  });

describe('local testing switches', () => {
  test('hero production switch zeroes and restores the hero bonus', async () => {
    using database = await prepareTestDatabase();
    const before = heroProduction(database);
    expect(before).toHaveLength(4);
    expect(before.every(({ value }) => value > 0)).toBe(true);

    toggle(database, 'isHeroProductionDisabled', true);
    expect(heroProduction(database).every(({ value }) => value === 0)).toBe(
      true,
    );
    expect(
      (
        getDeveloperSettings(database, createControllerArgs({})) as {
          isHeroProductionDisabled: boolean;
        }
      ).isHeroProductionDisabled,
    ).toBe(true);

    toggle(database, 'isHeroProductionDisabled', false);
    expect(heroProduction(database)).toEqual(before);
  });

  test('Travian CP switch sets village 2 to 500 and starting CP to 167 at 3x', async () => {
    using database = await prepareTestDatabase();
    database.exec({ sql: 'UPDATE servers SET speed = 3;' });
    database.exec({ sql: 'UPDATE culture_points SET culture_points = 500;' });

    expect(
      getPlayerCulturePointsRequirementContext(database)
        .nextVillageCulturePointsRequirement,
    ).toBe(2000);

    toggle(database, 'isTravianVillageCulturePointsEnabled', true);
    expect(
      getPlayerCulturePointsRequirementContext(database)
        .nextVillageCulturePointsRequirement,
    ).toBe(500);
    expect(culturePoints(database)).toBe(167);

    // Switching on twice does not take the CP twice
    toggle(database, 'isTravianVillageCulturePointsEnabled', true);
    expect(culturePoints(database)).toBe(167);

    toggle(database, 'isTravianVillageCulturePointsEnabled', false);
    expect(culturePoints(database)).toBe(500);
    expect(
      getPlayerCulturePointsRequirementContext(database)
        .nextVillageCulturePointsRequirement,
    ).toBe(2000);
  });
});
