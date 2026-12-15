// Local testing (fork): a game clock that can run faster than real time and
// jump ahead. Game code reads the time with Date.now(), so installing the
// clock replaces Date.now in this thread. The UI thread and the API worker
// each install the same state, so both agree on the game time.

export type GameClockState = {
  // Real time (ms) when the state was set
  anchorReal: number;
  // Game time (ms) at anchorReal
  anchorGame: number;
  // Game ms per real ms (1 = normal)
  rate: number;
};

// Real wall-clock time. Not Date.now, which this module replaces.
const realNow = (): number => performance.timeOrigin + performance.now();

let state: GameClockState = {
  anchorReal: realNow(),
  anchorGame: realNow(),
  rate: 1,
};

const gameNow = (): number =>
  Math.floor(state.anchorGame + (realNow() - state.anchorReal) * state.rate);

export const getRealNow = (): number => realNow();

export const getGameClockState = (): GameClockState => ({ ...state });

export const installGameClock = (next: GameClockState): void => {
  state = { ...next, rate: next.rate > 0 ? next.rate : 1 };
  Date.now = gameNow;
};

// The same game moment, with a new rate from now on
export const setGameClockRate = (rate: number): GameClockState => {
  const now = gameNow();
  installGameClock({ anchorReal: realNow(), anchorGame: now, rate });
  return getGameClockState();
};

// Jump the game time ahead by `ms`
export const skipGameTime = (ms: number): GameClockState => {
  const now = gameNow();
  installGameClock({
    anchorReal: realNow(),
    anchorGame: now + Math.max(0, ms),
    rate: state.rate,
  });
  return getGameClockState();
};

// How long to wait in real time for `gameMs` of game time to pass
export const toRealDelay = (gameMs: number): number =>
  Math.max(0, gameMs) / state.rate;
