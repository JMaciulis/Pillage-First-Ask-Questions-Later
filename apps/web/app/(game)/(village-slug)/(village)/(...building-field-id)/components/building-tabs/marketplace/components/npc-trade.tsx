import { useMutation, useQuery } from '@tanstack/react-query';
import { use, useState } from 'react';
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
import { Input } from 'app/components/ui/input';
import { invalidateQueries } from 'app/utils/react-query';

// Local testing (fork): NPC trade, the TraviSim rule. Sell one resource for
// another; the rate gets better with the Marketplace level, and the merchants
// are busy for 2 h / server speed afterwards.

const RESOURCES: Resource[] = ['wood', 'clay', 'iron', 'wheat'];
const npcTradePreviewCacheKey = 'npc-trade-preview';

export const NpcTrade = () => {
  const { t } = useTranslation();
  const { apiClient } = use(ApiContext);
  const { currentVillage } = useCurrentVillage();
  const [sell, setSell] = useState<Resource>('wood');
  const [buy, setBuy] = useState<Resource>('iron');
  const [give, setGive] = useState(750);

  const label: Record<Resource, string> = {
    wood: t('wood'),
    clay: t('clay'),
    iron: t('iron'),
    wheat: t('wheat'),
  };

  const isValid = sell !== buy && give > 0;
  const trade = { sell, buy, give };

  const { data: preview } = useQuery({
    queryKey: [npcTradePreviewCacheKey, currentVillage.id, sell, buy, give],
    queryFn: async () => {
      const { data } = await apiClient.get('/villages/:villageId/npc-trade', {
        path: { villageId: currentVillage.id },
        query: trade,
      });
      return data;
    },
    enabled: isValid,
    refetchInterval: 5000,
  });

  const { mutate: makeTrade, isPending } = useMutation({
    mutationFn: async () => {
      const { data } = await apiClient.post('/villages/:villageId/npc-trade', {
        path: { villageId: currentVillage.id },
        body: trade,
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

  const plan = isValid ? (preview?.plan ?? null) : null;

  const resourceButtons = (
    selected: Resource,
    onSelect: (resource: Resource) => void,
  ) =>
    RESOURCES.map((resource) => (
      <Button
        key={resource}
        size="sm"
        variant={resource === selected ? 'default' : 'outline'}
        aria-pressed={resource === selected}
        onClick={() => onSelect(resource)}
      >
        {label[resource]}
      </Button>
    ));

  return (
    <div className="flex flex-col gap-2">
      <Text as="h3">{t('NPC trade')}</Text>
      <Text className="text-sm text-muted-foreground">
        {t(
          'Sell one resource for another. Rate 2:1 at level 1, 1.25:1 at level 20. Instant; the merchants are busy for 2 hours / server speed.',
        )}
        {preview?.rate
          ? ` ${t('Now: {{rate}} for 100.', { rate: preview.rate })}`
          : ''}
      </Text>
      <div className="flex flex-wrap items-center gap-1">
        <Text className="w-10 text-sm">{t('Sell')}</Text>
        {resourceButtons(sell, setSell)}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <Text className="w-10 text-sm">{t('Buy')}</Text>
        {resourceButtons(buy, setBuy)}
      </div>
      <div className="flex items-center gap-2">
        <Input
          aria-label={t('Amount to sell')}
          className="max-w-32"
          type="number"
          min={1}
          value={give}
          onChange={(event) => setGive(Math.max(0, Number(event.target.value)))}
        />
        <Button
          size="sm"
          disabled={!plan || isPending}
          onClick={() => makeTrade()}
        >
          {t('Trade')}
        </Button>
      </div>
      <Text className="text-sm">
        {plan
          ? `${formatNumber(plan.given)} ${label[plan.sell]} → ${formatNumber(plan.received)} ${label[plan.buy]} (${t('{{count}} merchants', { count: plan.merchantAmount })})`
          : t('Nothing to trade')}
      </Text>
    </div>
  );
};
