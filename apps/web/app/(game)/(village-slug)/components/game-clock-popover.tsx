import { useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuChevronDown, LuClock } from 'react-icons/lu';
import { getGameClockState } from '@pillage-first/utils/game-clock';
import { useCountdown } from 'app/(game)/(village-slug)/hooks/use-countdown';
import { useServer } from 'app/(game)/(village-slug)/hooks/use-server';
import {
  setWorldGameClockRate,
  skipWorldGameTime,
} from 'app/(game)/providers/utils/api-worker-manager';
import { Button } from 'app/components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from 'app/components/ui/popover';

// Local testing (fork): game time since the world was created, with the game
// clock speed and time skip controls in a popover.

const CLOCK_RATES = [1, 10, 60, 360, 1440] as const;
const SKIP_HOURS = [1, 6, 24] as const;

const pad = (value: number) => String(value).padStart(2, '0');

export const GameClockPopover = () => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { server, serverSlug } = useServer();
  const now = useCountdown();
  const [rate, setRate] = useState(() => getGameClockState().rate);

  const elapsedSeconds = Math.max(
    0,
    Math.floor((now - server.createdAt) / 1000),
  );
  const days = Math.floor(elapsedSeconds / 86_400);
  const hours = Math.floor((elapsedSeconds % 86_400) / 3600);
  const minutes = Math.floor((elapsedSeconds % 3600) / 60);
  const seconds = elapsedSeconds % 60;

  const refresh = () => queryClient.invalidateQueries();

  return (
    <Popover>
      <PopoverTrigger
        title={t('Game time since the world was created ({{days}} days)', {
          days: (elapsedSeconds / 86_400).toFixed(2),
        })}
        className="inline-flex items-center justify-center gap-1 rounded-sm border border-[#f1f1f1] dark:border-border p-1 my-1 text-sm tabular-nums whitespace-nowrap cursor-pointer hover:bg-muted"
      >
        <LuClock className="size-4 shrink-0 text-muted-foreground" />
        {days}d {pad(hours)}:{pad(minutes)}:{pad(seconds)}
        <span
          className={clsx(
            'text-xs',
            rate === 1 ? 'text-muted-foreground' : 'font-semibold text-red-500',
          )}
        >
          {rate}x
        </span>
        <LuChevronDown className="size-3 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="flex w-72 flex-col gap-3 p-3"
      >
        <div className="flex flex-col gap-1">
          <span className="text-sm font-semibold">{t('Game clock')}</span>
          <span className="text-xs text-muted-foreground">
            {new Date(now).toLocaleString()}
          </span>
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">{t('Speed')}</span>
          <div className="flex flex-wrap gap-1">
            {CLOCK_RATES.map((option) => (
              <Button
                key={option}
                size="sm"
                variant={option === rate ? 'default' : 'outline'}
                aria-pressed={option === rate}
                onClick={async () => {
                  setRate(option);
                  await setWorldGameClockRate(serverSlug, option);
                  await refresh();
                }}
              >
                {option}x
              </Button>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">
            {t('Jump ahead')}
          </span>
          <div className="flex flex-wrap gap-1">
            {SKIP_HOURS.map((skipHours) => (
              <Button
                key={skipHours}
                size="sm"
                variant="outline"
                onClick={async () => {
                  await skipWorldGameTime(
                    serverSlug,
                    skipHours * 60 * 60 * 1000,
                  );
                  await refresh();
                }}
              >
                +{skipHours}h
              </Button>
            ))}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
};
