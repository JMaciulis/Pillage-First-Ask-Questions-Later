import ApiWorker from '@pillage-first/api?worker&url';
import type { Server } from '@pillage-first/types/models/server';
import { deserializeError } from '@pillage-first/utils/errors';
import {
  type GameClockState,
  getGameClockState,
  getRealNow,
  installGameClock,
  setGameClockRate,
  skipGameTime,
} from '@pillage-first/utils/game-clock';
import {
  isDatabaseInitializationErrorNotificationMessageEvent,
  isDatabaseInitializationSuccessNotificationMessageEvent,
} from 'app/(game)/providers/guards/api-notification-event-guards';

type WorkerNotificationListener = (event: MessageEvent) => void;

export type ApiWorkerHandle = {
  apiWorker: Worker;
  closeApiWorker: () => Promise<void>;
  subscribeToApiWorkerNotifications: (
    listener: WorkerNotificationListener,
  ) => () => void;
};

const apiWorkerHandles = new Map<Server['slug'], Promise<ApiWorkerHandle>>();

const createApiWorkerHandle = (
  serverSlug: Server['slug'],
  worker: Worker,
  notificationPort: MessagePort,
): ApiWorkerHandle => {
  let subscriberCount = 0;
  let isClosed = false;
  // Multiple UI paths can request shutdown during navigation/unmount; only send one close request to the worker.
  let closePromise: Promise<void> | null = null;

  const subscribeToApiWorkerNotifications = (
    listener: WorkerNotificationListener,
  ) => {
    notificationPort.addEventListener('message', listener);

    if (subscriberCount === 0) {
      worker.postMessage({ type: 'WORKER_START_NOTIFICATION_POSTING' });
    }

    subscriberCount += 1;

    return () => {
      notificationPort.removeEventListener('message', listener);
      subscriberCount = Math.max(0, subscriberCount - 1);

      if (!isClosed && subscriberCount === 0) {
        worker.postMessage({ type: 'WORKER_STOP_NOTIFICATION_POSTING' });
      }
    };
  };

  const closeApiWorker = () => {
    if (isClosed) {
      return Promise.resolve();
    }

    // Reuse the in-flight close so duplicate callers wait for the same database/OPFS cleanup.
    closePromise ??= new Promise<void>((resolve) => {
      const handleClose = ({ data }: MessageEvent) => {
        if (data?.type !== 'WORKER_CLOSE_SUCCESS') {
          return;
        }

        notificationPort.removeEventListener('message', handleClose);
        isClosed = true;
        subscriberCount = 0;
        notificationPort.close();
        worker.terminate();
        apiWorkerHandles.delete(serverSlug);
        resolve();
      };

      notificationPort.addEventListener('message', handleClose);
      worker.postMessage({ type: 'WORKER_CLOSE' });
    });

    return closePromise;
  };

  return {
    apiWorker: worker,
    closeApiWorker,
    subscribeToApiWorkerNotifications,
  };
};

const createWorkerWithReadySignal = (
  serverSlug: Server['slug'],
): Promise<ApiWorkerHandle> => {
  return new Promise((resolve, reject) => {
    const worker = new Worker(ApiWorker, { type: 'module' });
    const { port1, port2 } = new MessageChannel();

    port1.start();

    const handleWorkerInitializationMessage = (event: MessageEvent) => {
      if (isDatabaseInitializationSuccessNotificationMessageEvent(event)) {
        port1.removeEventListener('message', handleWorkerInitializationMessage);
        resolve(createApiWorkerHandle(serverSlug, worker, port1));
      }

      if (isDatabaseInitializationErrorNotificationMessageEvent(event)) {
        port1.removeEventListener('message', handleWorkerInitializationMessage);

        const { error } = event.data;
        port1.close();
        worker.terminate();

        reject(deserializeError(error));
      }
    };

    port1.addEventListener('message', handleWorkerInitializationMessage);

    worker.postMessage(
      {
        type: 'WORKER_INIT',
        serverSlug,
        gameClock: installStoredGameClock(serverSlug),
      },
      [port2],
    );
  });
};

export const getApiWorkerHandle = async (
  serverSlug: Server['slug'],
): Promise<ApiWorkerHandle> => {
  const existingHandle = apiWorkerHandles.get(serverSlug);

  // Just check whether the handle exists, parent will await it
  if (existingHandle !== undefined) {
    return existingHandle;
  }

  const handle = createWorkerWithReadySignal(serverSlug).catch((error) => {
    apiWorkerHandles.delete(serverSlug);
    throw error;
  });

  apiWorkerHandles.set(serverSlug, handle);

  return handle;
};

export const closeAllApiWorkers = async (): Promise<void> => {
  const handles = [...apiWorkerHandles.values()];

  await Promise.allSettled(
    handles.map(async (handle) => {
      const { closeApiWorker } = await handle;
      await closeApiWorker();
    }),
  );
};

// Local testing (fork): game clock speed and time skips, kept per world in
// localStorage. While no tab has the world open, its time runs at 1x.
type StoredGameClock = { offset: number; rate: number; lastGame: number };

const gameClockStorageKey = (serverSlug: Server['slug']) =>
  `pillage-first:game-clock:${serverSlug}`;

const persistGameClock = (serverSlug: Server['slug']): void => {
  const realNow = getRealNow();
  const gameNow = Date.now();
  const { rate } = getGameClockState();

  try {
    localStorage.setItem(
      gameClockStorageKey(serverSlug),
      JSON.stringify({
        offset: gameNow - realNow,
        rate,
        lastGame: gameNow,
      } satisfies StoredGameClock),
    );
  } catch {
    // Storage full or blocked: the clock still works for this session
  }
};

let persistInterval: ReturnType<typeof setInterval> | null = null;

const installStoredGameClock = (serverSlug: Server['slug']): GameClockState => {
  let stored: StoredGameClock | null = null;

  try {
    stored = JSON.parse(
      localStorage.getItem(gameClockStorageKey(serverSlug)) ?? 'null',
    );
  } catch {
    stored = null;
  }

  const realNow = getRealNow();
  // Game time never goes back, even if the last save was missed
  const gameNow = stored
    ? Math.max(realNow + stored.offset, stored.lastGame)
    : realNow;

  installGameClock({
    anchorReal: realNow,
    anchorGame: gameNow,
    rate: stored?.rate ?? 1,
  });

  if (persistInterval !== null) {
    clearInterval(persistInterval);
  }
  persistInterval = setInterval(() => persistGameClock(serverSlug), 1000);
  globalThis.addEventListener?.('pagehide', () => persistGameClock(serverSlug));

  return getGameClockState();
};

const sendGameClockToWorker = async (serverSlug: Server['slug']) => {
  persistGameClock(serverSlug);
  const handle = apiWorkerHandles.get(serverSlug);
  if (!handle) {
    return;
  }
  const { apiWorker } = await handle;
  apiWorker.postMessage({
    type: 'WORKER_SET_GAME_CLOCK',
    gameClock: getGameClockState(),
  });
};

export const setWorldGameClockRate = (
  serverSlug: Server['slug'],
  rate: number,
): Promise<void> => {
  setGameClockRate(rate);
  return sendGameClockToWorker(serverSlug);
};

export const skipWorldGameTime = (
  serverSlug: Server['slug'],
  ms: number,
): Promise<void> => {
  skipGameTime(ms);
  return sendGameClockToWorker(serverSlug);
};
