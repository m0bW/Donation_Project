import { describe, expect, it, vi } from 'vitest';
import { refuseSuspended, type DataClient, type ResolverEvent } from '../amplify/functions/shared/lambdaUtils';

const clientWith = (user: { suspended?: boolean } | null) => {
  const get = vi.fn(async () => ({ data: user }));
  return { client: { models: { User: { get } } } as unknown as DataClient, get };
};
const signedIn = { identity: { sub: 'u1' } } as unknown as ResolverEvent;
const signedOut = { identity: null } as unknown as ResolverEvent;

describe('AWS: a suspended account loses access at once', () => {
  it('refuses a suspended user who still has a valid sign-in', async () => {
    await expect(refuseSuspended(signedIn, clientWith({ suspended: true }).client)).rejects.toThrow('suspended');
  });

  it('lets active users, and people who have no profile yet, through', async () => {
    await expect(refuseSuspended(signedIn, clientWith({ suspended: false }).client)).resolves.toBeUndefined();
    await expect(refuseSuspended(signedIn, clientWith(null).client)).resolves.toBeUndefined();
  });

  it('does not look anyone up for a signed-out visitor', async () => {
    const { client, get } = clientWith(null);
    await refuseSuspended(signedOut, client);
    expect(get).not.toHaveBeenCalled();
  });
});
