import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  getRealNow,
  installGameClock,
  setGameClockRate,
  skipGameTime,
  toRealDelay,
} from '../game-clock';

describe('game clock', () => {
  afterEach(() => {
    vi.useRealTimers();
    installGameClock({
      anchorReal: getRealNow(),
      anchorGame: getRealNow(),
      rate: 1,
    });
  });

  test('runs faster than real time and keeps the moment when the rate changes', () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    const real = getRealNow();
    installGameClock({ anchorReal: real, anchorGame: 5_000_000, rate: 1 });
    expect(Date.now()).toBe(5_000_000);

    setGameClockRate(60);
    vi.advanceTimersByTime(1000);
    expect(Date.now()).toBe(5_060_000);
    expect(toRealDelay(60_000)).toBe(1000);
  });

  test('skips ahead', () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    const real = getRealNow();
    installGameClock({ anchorReal: real, anchorGame: 1_000_000, rate: 2 });
    skipGameTime(3_600_000);
    expect(Date.now()).toBe(4_600_000);
    vi.advanceTimersByTime(10);
    expect(Date.now()).toBe(4_600_020);
  });
});
