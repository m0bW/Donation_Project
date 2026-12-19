import { describe, expect, it } from 'vitest';
import { parseJson, parseTimeline } from '../amplify/functions/shared/trips';

const reserved = { status: 'pending', at: '2026-12-20T10:00:00.000Z', actorRole: 'organisation' as const };
const claimed = { status: 'accepted', at: '2026-12-20T10:05:00.000Z', actorRole: 'volunteer' as const };

describe('AWS: delivery history and trips read back correctly', () => {
  it('reads data, JSON text, and JSON text that AppSync encoded once more', () => {
    const text = JSON.stringify([reserved]);
    for (const stored of [[reserved], text, JSON.stringify(text)]) expect(parseTimeline(stored)).toEqual([reserved]);
  });

  it('keeps one entry per event over many updates', () => {
    let stored: unknown = JSON.stringify([reserved]);
    for (let i = 0; i < 10; i += 1) {
      const fromAppSync = JSON.stringify(stored); // what a direct DynamoDB write looks like when read through AppSync
      stored = JSON.stringify([...parseTimeline(fromAppSync), claimed]);
    }
    expect(parseTimeline(stored)).toHaveLength(11);
    expect(parseTimeline(stored).every((e) => e.status)).toBe(true);
  });

  it('reads a trip that a timer saved', () => {
    const trip = { volunteerId: 'v1', phase: 'ended', flags: [] };
    expect(parseJson(JSON.stringify(JSON.stringify(trip)))).toEqual(trip);
  });

  it('treats missing or unusable values as empty', () => {
    for (const v of [null, undefined, '', 'not json', '"plain"', '3']) expect(parseJson(v)).toBeUndefined();
    expect(parseTimeline('{}')).toEqual([]);
  });
});
