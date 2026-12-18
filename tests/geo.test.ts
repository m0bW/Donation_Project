import { describe, expect, it } from 'vitest';
import {
  TRACKING,
  distanceM,
  estimateEtaMinutes,
  handoffCheck,
  interpolate,
  isImpossibleJump,
  isValidPoint,
  phaseAfterPoint,
  recordPoint,
  resolveSignalLost,
  watchdog,
} from '../shared/geo';
import type { Trip } from '../shared/types';

const jubilee = { lat: 17.4326, lng: 78.4071 };
const ameerpet = { lat: 17.4375, lng: 78.4482 };
const pickup = { ...jubilee, confirmed: true };
const drop = { ...ameerpet, confirmed: true };
const at = (min: number) => new Date(Date.UTC(2026, 11, 19, 10, 0) + min * 60_000).toISOString();

function trip(over: Partial<Trip> = {}): Trip {
  return { volunteerId: 'v', phase: 'to_pickup', consentAt: at(0), startedAt: at(0), distanceTravelledKm: 0, flags: [], ...over };
}

/** A point `metres` north of a place. */
const north = (p: { lat: number; lng: number }, metres: number) => ({ lat: p.lat + metres / 111_320, lng: p.lng });

describe('Live tracking geometry (shared/geo.ts)', () => {
  it('measures distance and rejects broken or impossible points', () => {
    expect(distanceM(jubilee, ameerpet)).toBeGreaterThan(4000);
    expect(distanceM(jubilee, ameerpet)).toBeLessThan(4600);
    expect(isValidPoint({ lat: 91, lng: 78, at: at(0) })).toBe(false);
    expect(isValidPoint({ lat: 17.4, lng: 78.4, at: 'yesterday' })).toBe(false);
    expect(isValidPoint({ lat: 17.4, lng: 78.4, at: at(0) })).toBe(true);
    // 4 km in 10 seconds is ~1,500 km/h.
    expect(isImpossibleJump({ ...jubilee, at: at(0) }, { ...ameerpet, at: new Date(Date.parse(at(0)) + 10_000).toISOString() })).toBe(true);
    // 4 km in 15 minutes is a normal two-wheeler ride.
    expect(isImpossibleJump({ ...jubilee, at: at(0) }, { ...ameerpet, at: at(15) })).toBe(false);
  });

  it('moves the phase when the volunteer reaches each stop, with a wider ring for unconfirmed spots', () => {
    expect(phaseAfterPoint('to_pickup', north(jubilee, 400), pickup, drop)).toBe('to_pickup');
    expect(phaseAfterPoint('to_pickup', north(jubilee, 100), pickup, drop)).toBe('at_pickup');
    // A neighbourhood centre is only roughly where the donor lives.
    expect(phaseAfterPoint('to_pickup', north(jubilee, 1000), { ...jubilee, confirmed: false }, drop)).toBe('at_pickup');
    expect(phaseAfterPoint('to_home', north(ameerpet, 450), pickup, drop)).toBe('arriving');
    expect(phaseAfterPoint('to_home', north(ameerpet, 900), pickup, drop)).toBe('to_home');
  });

  it('estimates arrival from road distance at two-wheeler speed', () => {
    const minutes = estimateEtaMinutes(jubilee, ameerpet);
    expect(minutes).toBeGreaterThanOrEqual(15);
    expect(minutes).toBeLessThanOrEqual(25);
    expect(estimateEtaMinutes(jubilee, jubilee)).toBe(1);
  });

  it('verifies a handoff near a confirmed pin and flags one far away', () => {
    expect(handoffCheck(north(jubilee, 50), pickup)).toMatchObject({ verified: true });
    expect(handoffCheck(north(jubilee, TRACKING.handoffFarM + 200), pickup)).toMatchObject({ verified: false });
    // Without a confirmed pin we can only say how far it was.
    expect(handoffCheck(north(jubilee, 2000), { ...jubilee, confirmed: false }).verified).toBeUndefined();
    expect(handoffCheck(undefined, pickup)).toEqual({});
  });

  it('flags a lost signal at 5 minutes, escalates at 15, and only short gaps clear themselves', () => {
    const t = trip();
    expect(watchdog(t, drop, new Date(at(3))).added).toHaveLength(0);
    const first = watchdog(t, drop, new Date(at(6)));
    expect(first.added.map((f) => f.kind)).toEqual(['signal_lost']);
    t.flags.push(...first.added);
    expect(watchdog(t, drop, new Date(at(10))).added).toHaveLength(0);
    expect(watchdog(t, drop, new Date(at(16))).escalated).toHaveLength(1);
    // A long gap stays open for an admin even after the location returns.
    const back = resolveSignalLost(t, at(17))!;
    expect(back.recoveredAt).toBe(at(17));
    expect(back.resolvedAt).toBeUndefined();
    // A short gap clears itself.
    const short = trip();
    short.flags.push(...watchdog(short, drop, new Date(at(6))).added);
    expect(resolveSignalLost(short, at(7))?.resolvedAt).toBe(at(7));
  });

  it('flags a long stop away from the home and moving away from it', () => {
    const stopped = trip({ phase: 'to_home' });
    const far = north(ameerpet, 3000);
    recordPoint(stopped, { ...far, at: at(0) }, drop);
    recordPoint(stopped, { ...north(far, 20), at: at(22) }, drop);
    expect(watchdog(stopped, drop, new Date(at(22))).added.map((f) => f.kind)).toContain('stopped');

    const away = trip({ phase: 'to_home' });
    recordPoint(away, { ...north(ameerpet, 1000), at: at(0) }, drop);
    recordPoint(away, { ...north(ameerpet, 1400), at: at(6) }, drop);
    recordPoint(away, { ...north(ameerpet, 2000), at: at(12) }, drop);
    expect(watchdog(away, drop, new Date(at(12))).added.map((f) => f.kind)).toContain('off_route');
    expect(away.distanceTravelledKm).toBeGreaterThan(0.9);
  });

  it('builds a smooth demo path that ends exactly at the stop', () => {
    const path = interpolate(jubilee, ameerpet, 10);
    expect(path).toHaveLength(10);
    expect(path[9]).toEqual(ameerpet);
  });
});
