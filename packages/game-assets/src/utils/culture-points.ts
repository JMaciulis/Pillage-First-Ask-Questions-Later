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

export const PILLAGE_FIRST_STARTING_CULTURE_POINTS = 500;

export const calculateCulturePointsRequirementForVillageCount = (
  villageCount: number,
  speed: CulturePointsRequirementSpeed,
  secondVillageRequirement?: number,
): number => {
  if (villageCount <= 1) {
    return 0;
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
