import crypto from 'node:crypto';
import type { Express, Response } from 'express';
import { sendMessageSchema } from '../../shared/schemas';
import type { Message } from '../../shared/types';
import { type AuthenticatedRequest, hmac, requireAuth, safeEqual } from '../auth';
import { notify } from '../notifications';
import { emitRequestEvent, subscribeRequestEvents } from '../requestEvents';
import type { LocalStore } from '../store';
import { getParticipantRole } from './custody';

function fail(res: Response, status: number, error: string) {
  res.status(status).json({ error });
}

function signStreamToken(userId: string, requestId: string, ttlSeconds = 300): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = Buffer.from(JSON.stringify({ sub: userId, reqId: requestId, exp }), 'utf-8').toString('base64url');
  return `${payload}.${hmac(`sse:${payload}`)}`;
}

function verifyStreamToken(token: string, expectedRequestId: string): string | null {
  const [payload, sig] = token.split('.');
  if (!payload || !sig || !safeEqual(sig, hmac(`sse:${payload}`))) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
      sub?: string;
      reqId?: string;
      exp?: number;
    };
    if (
      !parsed.sub ||
      parsed.reqId !== expectedRequestId ||
      typeof parsed.exp !== 'number' ||
      parsed.exp < Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return parsed.sub;
  } catch {
    return null;
  }
}

export function registerChatRoutes(app: Express, store: LocalStore) {
  app.get('/api/requests/:id/messages', requireAuth, (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const caller = req.currentUser!;
    const reqRecord = state.requests.find((r) => r.id === req.params.id);
    if (!reqRecord) return fail(res, 404, 'Request not found.');

    const org = state.organisations.find((o) => o.id === reqRecord.orgId);
    const role = getParticipantRole(reqRecord, org, caller.id);
    if (!role) return fail(res, 403, 'Forbidden: only participants on this request can read messages.');

    const messages = state.messages
      .filter((m) => m.requestId === reqRecord.id)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    res.json({ messages });
  });

  app.post('/api/requests/:id/messages', requireAuth, (req: AuthenticatedRequest, res) => {
    const parsed = sendMessageSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid message.');

    const state = store.getState();
    const caller = req.currentUser!;
    const reqRecord = state.requests.find((r) => r.id === req.params.id);
    if (!reqRecord) return fail(res, 404, 'Request not found.');

    const org = state.organisations.find((o) => o.id === reqRecord.orgId);
    const role = getParticipantRole(reqRecord, org, caller.id);
    if (!role) return fail(res, 403, 'Forbidden: only participants on this request can send messages.');

    if (reqRecord.status === 'cancelled') {
      return fail(res, 409, 'This request was cancelled. New chat messages are disabled.');
    }

    const msg: Message = {
      id: `msg-${crypto.randomUUID()}`,
      requestId: reqRecord.id,
      senderId: caller.id,
      senderRole: role,
      text: parsed.data.text,
      createdAt: new Date().toISOString(),
    };

    state.messages.push(msg);
    store.save();
    emitRequestEvent(reqRecord.id, 'message', msg);
    notify(store, [reqRecord.donorId, reqRecord.volunteerId, org?.ownerId], { kind: 'message', title: `New message from ${caller.name}`, body: msg.text.slice(0, 120), link: `/requests/${reqRecord.id}` }, { exclude: caller.id, collapse: true });
    res.status(201).json({ message: msg });
  });

  // Short-lived stream token so browser EventSource can connect without putting long-lived auth tokens in URLs.
  app.post('/api/requests/:id/stream-token', requireAuth, (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const caller = req.currentUser!;
    const reqRecord = state.requests.find((r) => r.id === req.params.id);
    if (!reqRecord) return fail(res, 404, 'Request not found.');

    const org = state.organisations.find((o) => o.id === reqRecord.orgId);
    const role = getParticipantRole(reqRecord, org, caller.id);
    if (!role) return fail(res, 403, 'Forbidden: only participants on this request can subscribe.');

    res.json({ streamToken: signStreamToken(caller.id, reqRecord.id) });
  });

  app.get('/api/requests/:id/events', (req: AuthenticatedRequest, res) => {
    const requestId = String(req.params.id ?? '');
    const state = store.getState();
    const reqRecord = state.requests.find((r) => r.id === requestId);
    if (!reqRecord) return fail(res, 404, 'Request not found.');

    let userId = req.currentUser?.id;
    if (!userId && typeof req.query.streamToken === 'string') {
      userId = verifyStreamToken(req.query.streamToken, requestId) ?? undefined;
    }
    if (!userId) return fail(res, 401, 'Authentication required');

    const org = state.organisations.find((o) => o.id === reqRecord.orgId);
    const role = getParticipantRole(reqRecord, org, userId);
    if (!role) return fail(res, 403, 'Forbidden: only participants on this request can subscribe.');

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(`event: ready\ndata: ${JSON.stringify({ requestId, role })}\n\n`);

    const unsubscribe = subscribeRequestEvents(requestId, userId, res);
    const heartbeat = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        // Closed
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });
}
