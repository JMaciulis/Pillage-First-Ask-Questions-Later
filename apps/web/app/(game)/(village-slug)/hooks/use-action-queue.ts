import { useSuspenseQuery } from '@tanstack/react-query';
import { use } from 'react';
import { useCurrentVillage } from 'app/(game)/(village-slug)/hooks/current-village/use-current-village';
import { actionQueueCacheKey } from 'app/(game)/constants/query-keys';
import { ApiContext } from 'app/(game)/providers/api-context';

// Local testing (fork): the imported build order's waiting actions (research,
// training, raids, scouting, NPC trades, quest claims), first 30 in file order.
export const useActionQueue = () => {
  const { apiClient } = use(ApiContext);
  const { currentVillage } = useCurrentVillage();

  const { data } = useSuspenseQuery({
    queryKey: [actionQueueCacheKey, currentVillage.id],
    queryFn: async () => {
      const { data } = await apiClient.get(
        '/developer/villages/:villageId/action-queue',
        {
          path: {
            villageId: currentVillage.id,
          },
        },
      );

      return data;
    },
    // Quest claims and trades have no event of their own: look again now and then
    refetchInterval: 10_000,
  });

  return data;
};
