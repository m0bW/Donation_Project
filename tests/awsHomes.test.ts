import { describe, expect, it } from 'vitest';
import { visibleHomes } from '../amplify/functions/secure-api/views';

const home = (id: string, status: string, ownerId = `owner-${id}`) => ({
  id,
  ownerId,
  status,
  address: `${id} street`,
  reviewedBy: 'admin-1',
  rejectionReason: status === 'rejected' ? 'Certificate did not match' : null,
  verification: JSON.stringify({ certificateChecked: true, checkedBy: 'admin-1', note: 'Spoke to the warden' }),
});
const rows = [home('a', 'approved'), home('p', 'pending'), home('r', 'rejected')];
const caller = (sub: string, groups: string[] = []) => ({ sub, groups }) as Parameters<typeof visibleHomes>[1];

describe('Who can see a home on AWS', () => {
  it('gives strangers approved homes only, without the review notes', () => {
    for (const who of [null, caller('someone', ['donor'])]) {
      const seen = visibleHomes(rows, who);
      expect(seen.map((o) => o.id)).toEqual(['a']);
      expect(JSON.stringify(seen)).not.toMatch(/admin-1|Spoke to|did not match/);
      expect(seen[0].verification).toMatchObject({ certificateChecked: true });
    }
  });

  it('gives owners their own home in any state, with the reason', () => {
    const seen = visibleHomes(rows, caller('owner-r', ['organisation']));
    expect(seen.map((o) => o.id)).toEqual(['a', 'r']);
    expect(seen[1].rejectionReason).toBe('Certificate did not match');
  });

  it('gives admins everything', () => {
    expect(visibleHomes(rows, caller('x', ['admin']))).toEqual(rows);
  });
});
