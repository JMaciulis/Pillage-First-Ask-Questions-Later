import { useQuery } from '@tanstack/react-query';
import { use } from 'react';
import { useTranslation } from 'react-i18next';
import { useCurrentVillage } from 'app/(game)/(village-slug)/hooks/current-village/use-current-village';
import { ApiContext } from 'app/(game)/providers/api-context';
import { Text } from 'app/components/text';

// Local testing (fork): TraviSim's expected numbers next to Pillage First's,
// for every order of the imported build order.

const RESOURCE_LABELS = ['W', 'C', 'I', 'Cr'] as const;

const formatDay = (day: number) => day.toFixed(2);

const percentDiff = (sim: number, actual: number) =>
  sim === 0 ? (actual === 0 ? 0 : 100) : ((actual - sim) / Math.abs(sim)) * 100;

const diffClassName = (percent: number) =>
  Math.abs(percent) > 10 ? 'text-red-500' : 'text-muted-foreground';

export const SimComparison = () => {
  const { t } = useTranslation();
  const { apiClient } = use(ApiContext);
  const { currentVillage } = useCurrentVillage();

  const { data } = useQuery({
    queryKey: ['build-order-comparison', currentVillage.id],
    queryFn: async () => {
      const { data } = await apiClient.get(
        '/developer/villages/:villageId/build-order-comparison',
        { path: { villageId: currentVillage.id } },
      );
      return data;
    },
    refetchInterval: 5000,
  });

  if (!data) {
    return <Text>{t('Loading...')}</Text>;
  }

  if (data.importedAt === null) {
    return (
      <Text>
        {t(
          'No build order imported in this village yet. Use the Import button next to the build queue.',
        )}
      </Text>
    );
  }

  const elapsedDays = (data.now - data.importedAt) / 86_400_000;
  const started = data.rows.filter((row) => row.actual !== null);
  const last = started.at(-1);
  const lastDelayHours =
    last?.sim && last.actual ? (last.actual.day - last.sim.day) * 24 : null;
  const hasSimNumbers = data.rows.some((row) => row.sim?.production);
  // Where the sim expected to be by now
  const simExpected = data.rows.filter(
    (row) => row.sim !== null && row.sim.day <= elapsedDays,
  ).length;

  return (
    <div className="flex min-w-0 max-w-full flex-col gap-2">
      <Text>
        {t(
          'Day {{day}} since import. Started {{started}} of {{total}} orders (the sim had started {{expected}} by now).',
          {
            day: formatDay(elapsedDays),
            started: started.length,
            total: data.rows.length,
            expected: simExpected,
          },
        )}
        {lastDelayHours !== null &&
          ` ${t('Last started order is {{hours}} h {{direction}} the sim.', {
            hours: Math.abs(lastDelayHours).toFixed(1),
            direction: lastDelayHours >= 0 ? t('behind') : t('ahead of'),
          })}`}
      </Text>
      {!hasSimNumbers && (
        <Text className="text-red-500">
          {t(
            'This file has no sim production or build times. It was exported with an older TraviSim: pull the latest TraviSim, export again and import the new file.',
          )}
        </Text>
      )}
      <span className="text-xs text-muted-foreground">
        {t(
          'Production per hour (W/C/I/Cr) and stock are taken just before each order is paid. Red: more than 10% off.',
        )}
      </span>
      <div className="max-h-[55vh] max-w-full overflow-auto">
        <table className="w-full text-xs tabular-nums">
          <thead className="sticky top-0 bg-background">
            <tr className="text-left">
              <th className="pr-2">#</th>
              <th className="pr-2">{t('Order')}</th>
              <th className="pr-2">{t('Start day sim / PF')}</th>
              <th className="pr-2">{t('Build min sim / PF')}</th>
              <th>{t('Production/h sim → PF')}</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row) => {
              const { sim, actual } = row;
              const dayDiffHours =
                sim && actual ? (actual.day - sim.day) * 24 : null;
              return (
                <tr
                  key={row.index}
                  className="border-t border-border align-top"
                  title={
                    sim && actual
                      ? `${t('Stock before paying')}: sim ${sim.resources?.join('/') ?? '–'} · PF ${actual.resources.join('/')}`
                      : undefined
                  }
                >
                  <td className="pr-2">{row.index + 1}</td>
                  <td className="pr-2 whitespace-nowrap">
                    {row.type === 'upgrade'
                      ? `${row.name ?? row.pf} → ${row.level}`
                      : row.type === 'quest'
                        ? `${t('Quest reward')}: ${row.name}`
                        : row.type === 'trade'
                          ? `${t('NPC trade')}: ${row.name}`
                          : row.type}
                  </td>
                  <td className="pr-2 whitespace-nowrap">
                    {sim ? formatDay(sim.day) : '–'} /{' '}
                    {actual ? formatDay(actual.day) : '–'}
                    {dayDiffHours !== null && (
                      <span className="text-muted-foreground">
                        {' '}
                        ({dayDiffHours >= 0 ? '+' : ''}
                        {dayDiffHours.toFixed(1)}h)
                      </span>
                    )}
                  </td>
                  <td className="pr-2 whitespace-nowrap">
                    {sim?.buildMinutes ?? '–'} /{' '}
                    {actual?.buildMinutes != null
                      ? Math.round(actual.buildMinutes)
                      : '–'}
                  </td>
                  <td className="whitespace-nowrap">
                    {sim || actual
                      ? RESOURCE_LABELS.map((label, i) => {
                          const simValue = sim?.production?.[i];
                          const actualValue = actual?.production[i];
                          return (
                            <span
                              key={label}
                              className="mr-2"
                            >
                              {label}{' '}
                              {simValue === undefined
                                ? '–'
                                : Math.round(simValue)}
                              {actualValue !== undefined && (
                                <span
                                  className={
                                    simValue === undefined
                                      ? undefined
                                      : diffClassName(
                                          percentDiff(simValue, actualValue),
                                        )
                                  }
                                >
                                  →{Math.round(actualValue)}
                                </span>
                              )}
                            </span>
                          );
                        })
                      : '–'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
