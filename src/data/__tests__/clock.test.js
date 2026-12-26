import { describe, expect, it, vi } from 'vitest';
import { createClock, neverBack } from '../clock.js';

describe('the server\'s time', () => {
  it('is the device\'s until an answer says otherwise, then moves on with the device', () => {
    let device = 1_000_000;
    const clock = createClock(() => device);
    expect(clock.now()).toBe(1_000_000);
    clock.hear(4_600_000);
    expect(clock.now()).toBe(4_600_000);
    device += 5000;
    expect(clock.now()).toBe(4_605_000);
  });

  it('does not shake with every answer: only more than a second counts, either way', () => {
    const clock = createClock(() => 1_000_000);
    for (const [heard, now] of [[1_001_000, 1_000_000], [999_000, 1_000_000], [1_001_001, 1_001_001], [1_000_500, 1_001_001], [998_000, 998_000]]) {
      clock.hear(heard);
      expect(clock.now(), String(heard)).toBe(now);
    }
  });

  it('follows a device clock that is set right while the page is open', () => {
    let device = 3_600_000;
    const clock = createClock(() => device);
    clock.hear(10_000);
    device = 20_000;
    clock.hear(20_000);
    expect(clock.now()).toBe(20_000);
  });

  it('a slow answer does not move it, a wrong clock still does', () => {
    let device = 100_000;
    const clock = createClock(() => device);
    const askedAt = device;
    device = 118_000;
    clock.hear(101_000, askedAt); // the way back took 17 s
    expect(clock.now()).toBe(118_000);
    clock.hear(119_500, askedAt); // the server's clock cannot be ahead of this moment
    expect(clock.now()).toBe(119_500);
    clock.hear(90_000, askedAt); // nor behind the moment of the question
    expect(clock.now()).toBe(90_000);
  });

  it('is not fooled by a device clock that is moved while the question is under way', () => {
    const HOUR = 3_600_000;
    for (const jump of [HOUR, -HOUR]) {
      let device = 10 * HOUR;
      const clock = createClock(() => device);
      const askedAt = device;
      device += jump + 200;
      clock.hear(10 * HOUR + 200, askedAt);
      expect(clock.now()).toBe(10 * HOUR + 200);
    }
  });

  it('tells who listens when the time moved, and only then', () => {
    const clock = createClock(() => 1_000_000);
    const listener = vi.fn();
    const end = clock.subscribe(listener);
    clock.hear(1_000_500);
    expect(listener).not.toHaveBeenCalled();
    clock.hear(2_000_000);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(clock.offset()).toBe(1_000_000);
    end();
    clock.hear(1_000_000);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('ignores an answer without a time', () => {
    const clock = createClock(() => 7);
    for (const heard of [undefined, null, NaN, 'soon']) clock.hear(heard);
    expect(clock.now()).toBe(7);
  });
});

describe('the time for waits', () => {
  it('is the device time, and goes on when the clock is put back', () => {
    let device = 1000;
    const now = neverBack(() => device);
    const seen = [1000, 1500, 9000, 9000 - 5000, 4100, 8000, 20_000].map((time) => { device = time; return now(); });
    expect(seen).toEqual([1000, 1500, 9000, 9000, 9100, 13_000, 25_000]);
  });
});