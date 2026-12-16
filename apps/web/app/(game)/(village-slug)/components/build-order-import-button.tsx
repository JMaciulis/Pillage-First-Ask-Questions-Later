import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { LuFileUp } from 'react-icons/lu';
import { toast } from 'sonner';
import {
  type ImportBuildOrderResult,
  useDeveloperActions,
} from 'app/(game)/(village-slug)/hooks/use-developer-actions';

// Local testing (fork): load a TraviSim build order (JSON from
// `python -m travisim.export`) into this village's building queue.

export const BuildOrderImportButton = () => {
  const { t } = useTranslation();
  const { importBuildOrder } = useDeveloperActions();
  const inputRef = useRef<HTMLInputElement>(null);

  const describeImport = ({
    scheduled,
    quests,
    trades,
    actions,
    skipped,
    stoppedAt,
  }: ImportBuildOrderResult) => {
    const parts = [t('Queued {{count}} upgrades.', { count: scheduled })];
    if (quests > 0) {
      parts.push(
        t('{{count}} quest rewards are claimed in order as they come up.', {
          count: quests,
        }),
      );
    }
    if (trades > 0 && actions === 0) {
      parts.push(
        t(
          '{{count}} NPC trades are made in order, each when the build slot is free.',
          { count: trades },
        ),
      );
    }
    if (actions > 0) {
      parts.push(
        t(
          '{{count}} research, training, raid and scouting orders and {{trades}} NPC trades run in file order with the upgrades, never before the sim did them. See them in the action queue.',
          { count: actions, trades },
        ),
      );
    }
    const alreadyBuilt = skipped.filter(({ kind }) => kind === 'already-built');
    if (alreadyBuilt.length > 0) {
      parts.push(
        t('Already built in this village: {{buildings}}.', {
          buildings: alreadyBuilt
            .map(({ reason }) => {
              const [buildingId, level] = reason.split(' ');
              return `${t(`BUILDINGS.${buildingId}.NAME`)} ${level}`;
            })
            .join(', '),
        }),
      );
    }
    const settlers = skipped.filter(({ reason }) => reason === 'settler');
    const celebrations = skipped.filter(
      ({ reason }) => reason === 'celebration',
    );
    if (settlers.length > 0 || celebrations.length > 0) {
      parts.push(
        t(
          'Not in the queue: {{settlers}} settlers, {{celebrations}} celebrations. Start them by hand for now (Residence, Town Hall).',
          { settlers: settlers.length, celebrations: celebrations.length },
        ),
      );
    }
    if (stoppedAt) {
      parts.push(
        t('Stopped at order {{index}}: {{reason}}', {
          index: stoppedAt.index + 1,
          reason: stoppedAt.reason,
        }),
      );
    }
    return parts.join(' ');
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) {
      return;
    }

    try {
      const data = JSON.parse(await file.text());
      const orders = Array.isArray(data) ? data : data.orders;
      // travisim-build-order/2 files say the sim had PF's hero production
      const hero = !Array.isArray(data) && data.hero === true;
      // travisim-build-order/4 files name the seed their neighbours come from
      const seed =
        !Array.isArray(data) && typeof data.seed === 'string'
          ? data.seed
          : undefined;
      if (!Array.isArray(orders)) {
        toast.error(t('The file has no "orders" list.'));
        return;
      }
      const toastId = toast.loading(t('Loading build order...'));
      importBuildOrder(
        { orders, hero, seed },
        {
          onSuccess: (result) => {
            const message = describeImport(result);
            if (result.stoppedAt) {
              toast.warning(message, { id: toastId, duration: 15_000 });
            } else {
              toast.success(message, { id: toastId, duration: 10_000 });
            }
          },
          onError: (error) => {
            toast.error(error.message, { id: toastId });
          },
        },
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => {
          handleFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <button
        aria-label={t('Import build order')}
        title={t(
          'Import a TraviSim build order (JSON) into this village. Turns on the waiting queue, one building slot, no hero production and Travian CP for village 2.',
        )}
        className="inline-flex flex-col items-center gap-0.5 rounded-xs border border-border bg-muted px-0.5 py-1 text-muted-foreground transition-colors hover:text-foreground"
        onClick={() => inputRef.current?.click()}
        type="button"
      >
        <LuFileUp className="text-2xl" />
        <span className="min-w-7 text-center text-xs font-semibold leading-none">
          {t('Import')}
        </span>
      </button>
    </>
  );
};
