import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Send } from 'lucide-react';
import type { Message, RequestParticipantRole } from '../../shared/types';
import { useT } from '../i18n';
import { Badge, Button, Notice, Panel, cx, inputClass } from './ui';

function formatClock(iso: string) {
  try {
    return new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function RequestChat({
  messages,
  viewerRole,
  viewerId,
  live,
  disabled,
  onSend,
}: {
  messages: Message[];
  viewerRole: RequestParticipantRole;
  viewerId: string;
  live: boolean;
  disabled?: boolean;
  onSend: (text: string) => Promise<void>;
}) {
  const t = useT();
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages.length]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setError(null);
    setSending(true);
    try {
      await onSend(text);
      setDraft('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send message.');
    } finally {
      setSending(false);
    }
  };

  return (
    <Panel
      title={t('del.chat')}
      description="Only the donor, assigned volunteer, and organisation staff on this request can read or write here."
      actions={
        <Badge tone={live ? 'neem' : 'neutral'}>{live ? 'Live' : 'Syncing'}</Badge>
      }
    >
      <div className="mb-4 max-h-80 space-y-2.5 overflow-y-auto pr-1" aria-live="polite">
        {messages.length === 0 ? (
          <p className="rounded-[var(--radius-control)] bg-wash-50 p-4 text-sm text-ink-500">
            No messages yet. Agree on a pickup time or anything else here. Never share government ID numbers.
          </p>
        ) : (
          messages.map((m) => {
            const mine = m.senderId === viewerId || m.senderRole === viewerRole;
            return (
              <div key={m.id} className={cx('flex flex-col', mine ? 'items-end' : 'items-start')}>
                <div
                  className={cx(
                    'max-w-[85%] rounded-[var(--radius-control)] px-3.5 py-2.5 text-[15px]',
                    mine
                      ? 'border border-neel-100 bg-neel-50 text-ink-900'
                      : 'border border-wash-200 bg-wash-50 text-ink-900',
                  )}
                >
                  <div className="mb-1 flex items-center justify-between gap-3 text-xs text-ink-500">
                    <span className="type-compact capitalize text-neel-700">{m.senderRole}</span>
                    <span>{formatClock(m.createdAt)}</span>
                  </div>
                  <p className="whitespace-pre-wrap break-words">{m.text}</p>
                </div>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {error && (
        <Notice tone="error" className="mb-3">
          {error}
        </Notice>
      )}

      <form onSubmit={submit} className="flex gap-2">
        <input
          type="text"
          aria-label="Message participants"
          disabled={disabled || sending}
          maxLength={500}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={disabled ? 'Chat closed for cancelled requests' : 'Write a message…'}
          className={inputClass}
        />
        <Button type="submit" disabled={disabled || !draft.trim()} loading={sending} aria-label="Send message">
          <Send className="h-4 w-4" aria-hidden />
          <span className="hidden sm:inline">Send</span>
        </Button>
      </form>
    </Panel>
  );
}
