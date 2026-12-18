import type { Response } from 'express';

type StreamSubscriber = {
  userId: string;
  res: Response;
};

const subscribersByRequest = new Map<string, Set<StreamSubscriber>>();

export function subscribeRequestEvents(requestId: string, userId: string, res: Response): () => void {
  const entry: StreamSubscriber = { userId, res };
  let set = subscribersByRequest.get(requestId);
  if (!set) {
    set = new Set();
    subscribersByRequest.set(requestId, set);
  }
  set.add(entry);

  return () => {
    set?.delete(entry);
    if (set && set.size === 0) {
      subscribersByRequest.delete(requestId);
    }
  };
}

export function emitRequestEvent(requestId: string, eventName: 'message' | 'request', payload: unknown): void {
  const set = subscribersByRequest.get(requestId);
  if (!set || set.size === 0) return;

  const data = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const sub of set) {
    try {
      sub.res.write(data);
    } catch {
      // Closed sockets are cleaned up on 'close'
    }
  }
}
