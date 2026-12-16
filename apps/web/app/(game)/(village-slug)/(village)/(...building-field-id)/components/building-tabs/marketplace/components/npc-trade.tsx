import { useMutation, useQuery } from '@tanstack/react-query';
import { use } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { Resource } from '@pillage-first/types/models/resource';
import { formatNumber } from '@pillage-first/utils/format';
import { useCurrentVillage } from 'app/(game)/(village-slug)/hooks/current-village/use-current-village';
import {
  currentVillageCacheKey,
  eventsCacheKey,
} from 'app/(game)/constants/query-keys';
import { ApiContext } from 'app/(game)/providers/api-context';
import { Text } from 'app/components/text';
import { Button } from 'app/components/ui/button';
import { invalidateQueries } from 'app/utils/react-query';

// Local testing (fork): NPC trade, the TraviSim rule. Buy one resource with the
// other three; the rate gets better with the Marketplace level, and the
// merchants are busy for 2 h / server speed afterwards.

const RESOURCES: Resource[] = ['wood', 'clay', 'iron', 'wheat'];
const npcTradePreviewCacheKey = 'npc-trade-preview';

const NpcTradeRow = ({ buy }: { buy: Resource }) => {
  const { t } = useTranslation();
  const { apiClient } = use(ApiContext);
  const { currentVillage } = useCurrentVillage();

  const { data: preview } = useQuery({
    queryKey: [npcTradePreviewCacheKey, currentVillage.id, buy],
    queryFn: async () => {
      const { data } = await apiClient.get('/villages/:villageId/npc-trade', {
        path: { villageId: currentVillage.id },
        query: { buy },
      });
      return data;
    },
    refetchInterval: 5000,
  });

  const { mutate: trade, isPending } = useMutation({
    mutationFn: async () => {
      const { data } = await apiClient.post('/villages/:villageId/npc-trade', {
        path: { villageId: currentVillage.id },
        body: { buy },
      });
      return data;
    },
    onSuccess: async (plan, _args, _onMutateResult, context) => {
      if (plan === null) {
        toast.info(t('Nothing to trade right now.'));
      }
      await invalidateQueries(context, [
        [currentVillageCacheKey],
        [eventsCacheKey],
        [npcTradePreviewCacheKey],
      ]);
    },
    onError: (error) => {
      toast.error(error.message);
    },
  });

  const label: Record<Resource, string> = {
    wood: t('wood'),
    clay: t('clay'),
    iron: t('iron'),
    wheat: t('wheat'),
  };
  const plan = preview?.plan ?? null;
  const paid = plan
    ? RESOURCES.filter((resource) => plan.given[resource] > 0)
        .map(
          (resource) =>
            `${formatNumber(plan.given[resource])} ${label[resource]}`,
        )
        .join(', ')
    : null;

  return (
    <div className="flex items-center justify-between gap-2 py-1">
      <Text className="text-sm">
        {plan
          ? `${paid} → ${formatNumber(plan.received)} (${t('{{count}} merchants', { count: plan.merchantAmount })})`
          : t('Nothing to trade')}
      </Text>
      <Button
        size="sm"
        disabled={!plan || isPending}
        onClick={() => trade()}
      >
        {t('Buy {{resource}}', { resource: label[buy] })}
      </Button>
    </div>
  );
};

export const NpcTrade = () => {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-1">
      <Text as="h3">{t('NPC trade')}</Text>
      <Text className="text-sm text-muted-foreground">
        {t(
          'Buy one resource with the other three: the largest stocks are taken down until the bought resource catches up, or the free merchants are full. Rate 2:1 at level 1, 1.25:1 at level 20. Instant; the merchants are busy for 2 hours / server speed.',
        )}
      </Text>
      {RESOURCES.map((buy) => (
        <NpcTradeRow
          key={buy}
          buy={buy}
        />
      ))}
    </div>
  );
};
