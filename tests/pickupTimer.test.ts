import { describe, expect, it } from 'vitest';
import { isOldTimer } from '../amplify/functions/pickup-timeout/timer';

const now = Date.parse('2026-12-20T10:00:00.000Z');

describe('AWS: pickup timers', () => {
  it('ignores the first timer when the same volunteer claimed the pickup again', () => {
    expect(isOldTimer('2026-12-20T12:00:00.000Z', now)).toBe(true);
  });

  it('acts on the timer that belongs to the current deadline, even if it fires slightly early', () => {
    expect(isOldTimer('2026-12-20T10:00:00.900Z', now)).toBe(false);
    expect(isOldTimer('2026-12-20T09:59:00.000Z', now)).toBe(false);
    expect(isOldTimer(undefined, now)).toBe(false);
  });
});
