import { useTranslation } from 'react-i18next';
import { GiCrossedSwords, GiSpyglass } from 'react-icons/gi';
import {
  LuArrowLeftRight,
  LuGraduationCap,
  LuPartyPopper,
  LuScroll,
  LuSwords,
  LuTent,
} from 'react-icons/lu';
import { useActionQueue } from 'app/(game)/(village-slug)/hooks/use-action-queue';

// Local testing (fork): the imported TraviSim build order's other actions,
// shown under the building queue so nothing the replay does is hidden.

type Entry = ReturnType<typeof useActionQueue>['entries'][number];

const ActionIcon = ({ type }: { type: Entry['type'] }) => {
  const className = 'shrink-0 text-lg text-muted-foreground';
  switch (type) {
    case 'research':
      return <LuGraduationCap className={className} />;
    case 'train':
      return <LuSwords className={className} />;
    case 'raid':
      return <GiCrossedSwords className={className} />;
    case 'scout':
      return <GiSpyglass className={className} />;
    case 'trade':
    case 'ship':
      return <LuArrowLeftRight className={className} />;
    case 'settler':
    case 'found':
      return <LuTent className={className} />;
    case 'celebration':
      return <LuPartyPopper className={className} />;
    default:
      return <LuScroll className={className} />;
  }
};

const ActionText = ({ entry }: { entry: Entry }) => {
  const { t } = useTranslation();
  const unit = entry.unitId ? t(`UNITS.${entry.unitId}.NAME`) : '';
  switch (entry.type) {
    case 'research':
      return <>{t('Research {{unit}}', { unit })}</>;
    case 'train':
      return <>{t('Train {{count}} {{unit}}', { count: entry.count, unit })}</>;
    case 'raid':
      return (
        <>
          {t('Raid {{target}} with {{count}} {{unit}}', {
            target: entry.targetName ?? '?',
            count: entry.count,
            unit,
          })}
        </>
      );
    case 'scout':
      return (
        <>
          {t('Scout {{what}} of {{target}} ({{count}})', {
            what: entry.what === 'defences' ? t('defences') : t('resources'),
            target: entry.targetName ?? '?',
            count: entry.count,
          })}
        </>
      );
    case 'trade':
      return (
        <>
          {t('NPC trade: sell {{count}} {{sell}} for {{buy}}', {
            count: entry.count,
            sell: entry.sell,
            buy: entry.buy,
          })}
        </>
      );
    case 'settler':
      return <>{t('Train 1 settler')}</>;
    case 'celebration':
      return <>{t('Small celebration')}</>;
    case 'found':
      return (
        <>
          {t('Found a village at {{target}}', {
            target: entry.targetName ?? '?',
          })}
        </>
      );
    case 'ship':
      return (
        <>
          {t('Send {{count}} resources to city {{target}}', {
            count: entry.count,
            target: entry.targetName ?? '?',
          })}
        </>
      );
    default:
      return <>{t('Claim quest {{quest}}', { quest: entry.questId })}</>;
  }
};

export const ActionQueueList = () => {
  const { t } = useTranslation();
  const { total, entries } = useActionQueue();

  if (total === 0) {
    return null;
  }

  return (
    <div className="flex max-w-full flex-col gap-1 rounded-xs rounded-l-none bg-background/80 p-1 shadow-xs">
      <span className="px-1 text-xs font-semibold text-muted-foreground">
        {t('Waiting actions')}: {total}
      </span>
      <ul className="flex max-h-[30vh] flex-col gap-1 overflow-y-auto overscroll-contain">
        {entries.map((entry) => (
          <li
            key={`${entry.type}-${entry.orderIndex}`}
            className="flex items-center gap-2 rounded-tr rounded-br border-r border-t border-b border-border bg-background px-2 py-1 text-sm"
          >
            <ActionIcon type={entry.type} />
            <span className="flex min-w-0 flex-col">
              <span className="truncate">
                <ActionText entry={entry} />
              </span>
              {(entry.lastError || entry.simTick !== null) && (
                <span className="truncate text-xs text-muted-foreground">
                  {entry.simTick !== null &&
                    t('sim day {{day}}', {
                      day: (entry.simTick / 1440).toFixed(2),
                    })}
                  {entry.lastError && (
                    <span className="text-amber-600">
                      {' '}
                      · {t('waiting')}: {entry.lastError}
                    </span>
                  )}
                </span>
              )}
            </span>
          </li>
        ))}
        {total > entries.length && (
          <li className="px-1 text-xs text-muted-foreground">
            {t('{{count}} more', { count: total - entries.length })}
          </li>
        )}
      </ul>
    </div>
  );
};
