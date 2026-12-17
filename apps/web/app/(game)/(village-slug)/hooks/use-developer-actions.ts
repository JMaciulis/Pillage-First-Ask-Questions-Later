import { useMutation } from '@tanstack/react-query';
import { use } from 'react';
import type { DeveloperSettings } from '@pillage-first/types/models/developer-settings';
import type { HeroItem } from '@pillage-first/types/models/hero-item';
import type { Resource } from '@pillage-first/types/models/resource';
import { useCurrentVillage } from 'app/(game)/(village-slug)/hooks/current-village/use-current-village';
import { useHero } from 'app/(game)/(village-slug)/hooks/use-hero';
import { VillageSlugContext } from 'app/(game)/(village-slug)/providers/village-slug-context';
import {
  actionQueueCacheKey,
  collectableQuestCountCacheKey,
  culturePointsCacheKey,
  currentVillageCacheKey,
  developerSettingsCacheKey,
  effectsCacheKey,
  eventsCacheKey,
  heroCacheKey,
  heroInventoryCacheKey,
  heroLoadoutCacheKey,
  loyaltyCacheKey,
  questsCacheKey,
  raidedTotalCacheKey,
  scheduledBuildingUpgradesCacheKey,
  serverCacheKey,
  villageCelebrationCacheKey,
  villageTroopsCacheKey,
} from 'app/(game)/constants/query-keys';
import { ApiContext } from 'app/(game)/providers/api-context';
import { invalidateQueries } from 'app/utils/react-query';

type UpdateDeveloperSettingArgs = {
  developerSettingName: keyof DeveloperSettings;
  value: DeveloperSettings[keyof DeveloperSettings];
};

type UpdateVillageResourcesArgs = {
  villageId: number;
  resource: Resource;
  amount: 100 | 1000 | 10_000;
  direction: 'add' | 'subtract';
};

type SpawnHeroItemArgs = {
  itemId: HeroItem['id'];
  amount: number;
};

type AdjustLoyaltyArgs = { amount: number };

// Local testing (fork): TraviSim build order import
type ImportBuildOrderArgs = {
  orders: Record<string, unknown>[];
  hero?: boolean;
  seed?: string;
};
export type ImportBuildOrderResult = {
  scheduled: number;
  quests: number;
  trades: number;
  actions: number;
  skipped: {
    index: number;
    kind: 'already-built' | 'unsupported';
    reason: string;
  }[];
  stoppedAt: { index: number; reason: string } | null;
};
type AdjustCulturePointsArgs = { amount: -10_000 | -1000 | 1000 | 10_000 };

export const useDeveloperActions = () => {
  const { apiClient } = use(ApiContext);
  const { villageSlug } = use(VillageSlugContext);
  const { hero } = useHero();
  const { currentVillage } = useCurrentVillage();

  const { mutate: updateDeveloperSetting } = useMutation<
    void,
    Error,
    UpdateDeveloperSettingArgs
  >({
    mutationFn: async ({ developerSettingName, value }) => {
      await apiClient.patch('/developer-settings/:developerSettingName', {
        path: {
          developerSettingName,
        },
        body: {
          value,
        },
      });
    },
    onSuccess: async (
      _,
      { developerSettingName },
      _onMutateResult,
      context,
    ) => {
      // Local testing (fork): these switches change production and CP
      if (
        developerSettingName === 'isHeroProductionDisabled' ||
        developerSettingName === 'isTravianVillageCulturePointsEnabled'
      ) {
        await context.client.invalidateQueries();
        return;
      }

      await invalidateQueries(context, [
        [developerSettingsCacheKey],
        ...(developerSettingName === 'isInstantCelebrationsEnabled'
          ? [[villageCelebrationCacheKey]]
          : []),
      ]);
    },
  });

  const { mutate: updateVillageResources } = useMutation<
    void,
    Error,
    UpdateVillageResourcesArgs
  >({
    mutationFn: async ({ villageId, resource, amount, direction }) => {
      await apiClient.patch('/developer/villages/:villageId/resources', {
        path: {
          villageId,
        },
        body: {
          resource,
          amount,
          direction,
        },
      });
    },
    onSuccess: async (_, _args, _onMutateResult, context) => {
      await invalidateQueries(context, [[currentVillageCacheKey, villageSlug]]);
    },
  });

  const { mutate: adjustCulturePoints } = useMutation<
    void,
    Error,
    AdjustCulturePointsArgs
  >({
    mutationFn: async ({ amount }) => {
      await apiClient.patch('/developer/me/culture-points', {
        body: { amount },
      });
    },
    onSuccess: async (_, _args, _onMutateResult, context) => {
      await invalidateQueries(context, [[culturePointsCacheKey]]);
    },
  });

  const { mutate: spawnHeroItem } = useMutation<void, Error, SpawnHeroItemArgs>(
    {
      mutationFn: async ({ itemId, amount }) => {
        await apiClient.patch('/developer/heroes/:heroId/spawn-item', {
          path: {
            heroId: hero.id,
          },
          body: {
            itemId,
            amount,
          },
        });
      },
      onSuccess: async (_, _args, _onMutateResult, context) => {
        await invalidateQueries(context, [
          [heroLoadoutCacheKey],
          [heroInventoryCacheKey],
        ]);
      },
    },
  );

  const { mutate: incrementHeroAdventurePoints } = useMutation<void>({
    mutationFn: async () => {
      await apiClient.patch(
        '/developer/heroes/:heroId/increment-adventure-points',
        {
          path: {
            heroId: hero.id,
          },
        },
      );
    },
    onSuccess: async (_, _args, _onMutateResult, context) => {
      await invalidateQueries(context, [['adventure-points']]);
    },
  });

  const { mutate: levelUpHero } = useMutation<void>({
    mutationFn: async () => {
      await apiClient.patch('/developer/heroes/:heroId/level-up', {
        path: {
          heroId: hero.id,
        },
      });
    },
    onSuccess: async (_, _args, _onMutateResult, context) => {
      await invalidateQueries(context, [[heroCacheKey]]);
    },
  });

  const { mutate: killHero } = useMutation<void>({
    mutationFn: async () => {
      await apiClient.patch('/developer/heroes/:heroId/kill', {
        path: {
          heroId: hero.id,
        },
      });
    },
    onSuccess: async (_, _args, _onMutateResult, context) => {
      await invalidateQueries(context, [
        [heroCacheKey],
        [villageTroopsCacheKey, currentVillage.tileId],
        [effectsCacheKey, currentVillage.tileId],
      ]);
    },
  });

  const { mutate: adjustLoyalty } = useMutation<void, Error, AdjustLoyaltyArgs>(
    {
      mutationFn: async ({ amount }) => {
        await apiClient.patch('/developer/tiles/:tileId/loyalty', {
          path: { tileId: currentVillage.tileId },
          body: { amount },
        });
      },
      onSuccess: async (_, _args, _onMutateResult, context) => {
        await invalidateQueries(context, [[loyaltyCacheKey]]);
      },
    },
  );

  const { mutate: importBuildOrder } = useMutation<
    ImportBuildOrderResult,
    Error,
    ImportBuildOrderArgs
  >({
    mutationFn: async ({ orders, hero, seed }) => {
      const { data } = await apiClient.post(
        '/developer/villages/:villageId/build-order',
        {
          path: { villageId: currentVillage.id },
          // The file's contents are checked by the API's schema
          body: { orders, hero, seed } as never,
        },
      );

      return data;
    },
    onSuccess: async (_, _args, _onMutateResult, context) => {
      await invalidateQueries(context, [
        [developerSettingsCacheKey],
        [scheduledBuildingUpgradesCacheKey],
        [eventsCacheKey],
        [currentVillageCacheKey],
        [effectsCacheKey],
        [culturePointsCacheKey],
        [serverCacheKey],
        [questsCacheKey],
        [collectableQuestCountCacheKey],
        [actionQueueCacheKey],
        [raidedTotalCacheKey],
      ]);
    },
  });

  return {
    importBuildOrder,
    adjustCulturePoints,
    updateDeveloperSetting,
    updateVillageResources,
    spawnHeroItem,
    levelUpHero,
    incrementHeroAdventurePoints,
    killHero,
    adjustLoyalty,
  };
};
