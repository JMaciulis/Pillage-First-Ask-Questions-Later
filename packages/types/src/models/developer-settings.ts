import { z } from 'zod';

export const developerSettingsSchema = z.strictObject({
  isInstantBuildingConstructionEnabled: z.boolean(),
  isInstantUnitTrainingEnabled: z.boolean(),
  isInstantUnitImprovementEnabled: z.boolean(),
  isInstantUnitResearchEnabled: z.boolean(),
  isInstantUnitTravelEnabled: z.boolean(),
  isFreeBuildingConstructionEnabled: z.boolean(),
  isFreeUnitTrainingEnabled: z.boolean(),
  isFreeUnitImprovementEnabled: z.boolean(),
  isFreeUnitResearchEnabled: z.boolean(),
  isFreeHuntingPartiesEnabled: z.boolean(),
  isInstantHeroReviveEnabled: z.boolean(),
  isFreeCelebrationsEnabled: z.boolean(),
  isInstantCelebrationsEnabled: z.boolean(),
  isFreeHeroReviveEnabled: z.boolean(),
  isWaitingBuildingQueueEnabled: z.boolean(),
  isSingleBuildingQueueEnabled: z.boolean(),
  isHeroProductionDisabled: z.boolean(),
  isTravianVillageCulturePointsEnabled: z.boolean(),
});

export type DeveloperSettings = z.infer<typeof developerSettingsSchema>;
