import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { UserRole } from '../shared/constants';
import type { User } from '../shared/types';
import type { LocalStore } from './store';

const SESSION_SECRET = process.env.LOCAL_SESSION_SECRET || 'sevasetu-local-dev-secret-do-not-use-in-prod';

interface TokenPayload {
  sub: string;
  exp: number;
}

export function signAuthToken(userId: string, ttlSeconds = 60 * 60 * 24): string {
  const payload: TokenPayload = {
    sub: userId,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyAuthToken(token: string): TokenPayload | null {
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as TokenPayload;
    if (!parsed.sub || typeof parsed.exp !== 'number' || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export interface AuthenticatedRequest extends Request {
  currentUser?: User;
}

export function attachAuthMiddleware(store: LocalStore) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    const header = req.header('authorization');
    if (header?.startsWith('Bearer ')) {
      const token = header.slice('Bearer '.length).trim();
      const payload = verifyAuthToken(token);
      if (payload) {
        const user = store.getState().users.find((u) => u.id === payload.sub);
        if (user) {
          req.currentUser = user;
        }
      }
    }
    next();
  };
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (!req.currentUser) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  next();
}

export function requireRole(role: UserRole) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.currentUser) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!req.currentUser.roles.includes(role)) {
      res.status(403).json({ error: `Forbidden: requires ${role} role` });
      return;
    }
    next();
  };
}

export function sanitizeUser(user: User, includePrivate: boolean) {
  if (includePrivate) {
    return user;
  }
  const { addressPrivate: _addr, lat: _lat, lng: _lng, ...publicUser } = user;
  return publicUser;
}
