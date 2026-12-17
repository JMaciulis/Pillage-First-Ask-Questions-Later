import type { Building } from '@pillage-first/types/models/building';
import type { CulturePointsCelebrationType } from '@pillage-first/types/models/celebration';
import type { ResourceBundle } from '@pillage-first/types/models/resource';
import type {
  CulturePointsRequirementSpeed,
  Server,
} from '@pillage-first/types/models/server';
import { calculateTotalCulturePointsForLevel } from './buildings';

const CULTURE_POINTS_REQUIREMENT_BASE = 2000;
const CULTURE_POINTS_REQUIREMENT_GROWTH = 1.4;
const MAX_CULTURE_POINTS_REQUIREMENT_SPEED_FACTOR = 7;

export const CULTURE_POINTS_CELEBRATION_COSTS = {
  small: [6400, 6650, 5940, 1340],
  large: [29_700, 33_250, 32_000, 6700],
} satisfies Record<CulturePointsCelebrationType, ResourceBundle>;

const CULTURE_POINTS_CELEBRATION_LIMITS = {
  small: 500,
  large: 2000,
} satisfies Record<CulturePointsCelebrationType, number>;

export const calculateCulturePointsCelebrationReward = (
  celebrationType: CulturePointsCelebrationType,
  dailyProduction: number,
): number => {
  return Math.min(
    dailyProduction,
    CULTURE_POINTS_CELEBRATION_LIMITS[celebrationType],
  );
};

const CULTURE_POINTS_CELEBRATION_BASE_DURATIONS = {
  small: 24 * 60 * 60 * 1000,
  large: 60 * 60 * 60 * 1000,
} satisfies Record<CulturePointsCelebrationType, number>;

export const calculateCulturePointsForBuildingField = (
  buildingId: Building['id'],
  level: number,
): number => {
  return calculateTotalCulturePointsForLevel(buildingId, level);
};

export const calculateCulturePointsCelebrationDuration = ({
  celebrationType,
  townHallLevel,
  serverSpeed,
}: {
  celebrationType: CulturePointsCelebrationType;
  townHallLevel: number;
  serverSpeed: Server['configuration']['speed'];
}): number => {
  const baseDuration =
    CULTURE_POINTS_CELEBRATION_BASE_DURATIONS[celebrationType];
  const townHallModifier = 0.964 ** Math.max(0, townHallLevel - 1);

  return Math.ceil((baseDuration * townHallModifier) / serverSpeed);
};

const calculateCulturePointsRequirementSpeedFactor = (
  speed: CulturePointsRequirementSpeed,
): number => {
  return MAX_CULTURE_POINTS_REQUIREMENT_SPEED_FACTOR ** ((speed - 1) / 4);
};

// Local testing (fork): Travian's starting CP and village 2 CP by server speed,
// used when the "Travian CP for village 2" developer setting is on.
export const TRAVIAN_CULTURE_POINTS_BY_SPEED = {
  1: { starting: 500, secondVillage: 2000 },
  2: { starting: 250, secondVillage: 800 },
  3: { starting: 167, secondVillage: 500 },
  5: { starting: 100, secondVillage: 300 },
  10: { starting: 50, secondVillage: 200 },
} satisfies Record<
  Server['configuration']['speed'],
  { starting: number; secondVillage: number }
>;

// Local testing (fork): Travian's CP to found village N (index N) by server
// speed, like TraviSim. Used for village 3 and up when the "Travian CP for
// village 2" developer setting is on.
export const TRAVIAN_VILLAGE_CULTURE_POINTS_BY_SPEED = {
  1: [0, 0, 2000, 8000, 20000, 39000, 65000, 99000, 141000, 191000, 251000],
  2: [0, 0, 800, 3900, 10000, 19400, 32400, 49300, 70300, 95500, 125300],
  3: [0, 0, 500, 2600, 6700, 12900, 21600, 32900, 46900, 63700, 83500],
  5: [0, 0, 300, 1600, 4000, 7800, 13000, 19700, 28100, 38200, 50100],
  10: [0, 0, 200, 800, 2000, 3900, 6500, 9900, 14100, 19100, 25100],
} satisfies Record<Server['configuration']['speed'], number[]>;

export const PILLAGE_FIRST_STARTING_CULTURE_POINTS = 500;

export const calculateCulturePointsRequirementForVillageCount = (
  villageCount: number,
  speed: CulturePointsRequirementSpeed,
  secondVillageRequirement?: number,
  travianTable?: readonly number[],
): number => {
  if (villageCount <= 1) {
    return 0;
  }

  if (travianTable !== undefined && villageCount < travianTable.length) {
    return travianTable[villageCount];
  }

  if (villageCount === 2 && secondVillageRequirement !== undefined) {
    return secondVillageRequirement;
  }

  const exponent =
    (villageCount - 2) * calculateCulturePointsRequirementSpeedFactor(speed);

  return (
    Math.ceil(
      (CULTURE_POINTS_REQUIREMENT_BASE *
        CULTURE_POINTS_REQUIREMENT_GROWTH ** exponent) /
        1000,
    ) * 1000
  );
};
