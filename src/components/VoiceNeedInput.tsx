import { useEffect, useRef, useState } from 'react';
import { Mic, Square } from 'lucide-react';
import { VOICE_LANGUAGES, VOICE_MAX_SECONDS, type VoiceLanguage } from '../../shared/ai';
import { Button, Notice, Spinner, inputClass } from './ui';
import { NEEDS_AWS_UPGRADE, RUNTIME_MODE, api } from '../lib/api';
import { useI18n } from '../i18n';

/**
 * Phase 10: say the need instead of typing it, in English, Telugu or Hindi.
 * - On AWS: the browser records, the clip goes to S3 and Amazon Transcribe writes it down.
 * - In the local app: the browser's own speech recognition (Chrome, Edge) writes it down as you speak.
 * Either way the words land in the need sentence, which the person checks before proposing items.
 */

type Phase = 'idle' | 'recording' | 'working';

// The Web Speech API is not in TypeScript's DOM types yet.
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function browserRecognizer(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function recorderMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  return ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find((t) => MediaRecorder.isTypeSupported(t));
}

const DEFAULT_LANGUAGE: Record<string, VoiceLanguage> = { en: 'en-IN', te: 'te-IN', hi: 'hi-IN' };

export function VoiceNeedInput({
  orgId,
  disabled,
  onText,
}: {
  orgId: string;
  disabled?: boolean;
  /** Called with the words so far (live in the local app) and with the final text. */
  onText: (text: string, final: boolean) => void;
}) {
  const { t, lang } = useI18n();
  const [language, setLanguage] = useState<VoiceLanguage>(DEFAULT_LANGUAGE[lang] ?? 'en-IN');
  const [phase, setPhase] = useState<Phase>('idle');
  const [seconds, setSeconds] = useState(0);
  const [message, setMessage] = useState<{ tone: 'info' | 'warning' | 'error'; text: string } | null>(null);

  const recognition = useRef<SpeechRecognitionLike | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const heard = useRef('');

  const stopTimer = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  };

  // Release the microphone if the page closes mid-recording.
  useEffect(
    () => () => {
      stopTimer();
      recognition.current?.abort();
      if (recorder.current && recorder.current.state !== 'inactive') recorder.current.stop();
      recorder.current?.stream.getTracks().forEach((track) => track.stop());
    },
    [],
  );

  const startTimer = (onLimit: () => void) => {
    setSeconds(0);
    stopTimer();
    timer.current = setInterval(() => {
      setSeconds((s) => {
        if (s + 1 >= VOICE_MAX_SECONDS) onLimit();
        return s + 1;
      });
    }, 1000);
  };

  // --- Local app: the browser's speech recognition --------------------------------------------
  const startBrowserRecognition = () => {
    const Ctor = browserRecognizer();
    if (!Ctor) {
      setMessage({ tone: 'warning', text: t('voice.unsupported') });
      return;
    }
    const rec = new Ctor();
    rec.lang = language;
    rec.continuous = true;
    rec.interimResults = true;
    heard.current = '';
    rec.onresult = (e) => {
      let text = '';
      for (let i = 0; i < e.results.length; i += 1) text += e.results[i][0].transcript;
      heard.current = text.trim();
      onText(heard.current, false);
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') setMessage({ tone: 'error', text: t('voice.noMic') });
      else if (e.error === 'no-speech') setMessage({ tone: 'warning', text: t('voice.nothing') });
      else if (e.error !== 'aborted') setMessage({ tone: 'error', text: t('voice.unsupported') });
    };
    rec.onend = () => {
      stopTimer();
      setPhase('idle');
      recognition.current = null;
      if (heard.current) {
        onText(heard.current, true);
        setMessage({ tone: 'info', text: t('voice.done') });
      }
    };
    recognition.current = rec;
    setMessage(null);
    rec.start();
    setPhase('recording');
    startTimer(() => rec.stop());
  };

  // --- AWS: record, then Amazon Transcribe ------------------------------------------------------
  const startRecording = async () => {
    const mimeType = recorderMimeType();
    if (!navigator.mediaDevices?.getUserMedia || !mimeType) {
      setMessage({ tone: 'warning', text: t('voice.unsupported') });
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setMessage({ tone: 'error', text: t('voice.noMic') });
      return;
    }
    const chunks: Blob[] = [];
    const rec = new MediaRecorder(stream, { mimeType });
    rec.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    rec.onstop = async () => {
      stopTimer();
      stream.getTracks().forEach((track) => track.stop());
      recorder.current = null;
      const audio = new Blob(chunks, { type: mimeType.split(';')[0] });
      if (audio.size < 1000) {
        setPhase('idle');
        setMessage({ tone: 'warning', text: t('voice.nothing') });
        return;
      }
      setPhase('working');
      try {
        const { text } = await api.transcribeNeedVoice({ orgId, language, audio });
        if (!text.trim()) {
          setMessage({ tone: 'warning', text: t('voice.nothing') });
        } else {
          onText(text.trim(), true);
          setMessage({ tone: 'info', text: t('voice.done') });
        }
      } catch (err) {
        setMessage({ tone: 'error', text: err instanceof Error ? err.message : t('voice.nothing') });
      } finally {
        setPhase('idle');
      }
    };
    recorder.current = rec;
    setMessage(null);
    rec.start();
    setPhase('recording');
    startTimer(() => rec.state !== 'inactive' && rec.stop());
  };

  const start = () => (RUNTIME_MODE === 'aws' ? void startRecording() : startBrowserRecognition());
  const stop = () => {
    recognition.current?.stop();
    if (recorder.current && recorder.current.state !== 'inactive') recorder.current.stop();
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="voice-language" className="sr-only">
          {t('voice.language')}
        </label>
        <select
          id="voice-language"
          className={`${inputClass.replace('w-full', 'w-auto')} pr-8`}
          value={language}
          onChange={(e) => setLanguage(e.target.value as VoiceLanguage)}
          disabled={disabled || phase !== 'idle'}
          aria-label={t('voice.language')}
        >
          {VOICE_LANGUAGES.map((l) => (
            <option key={l.code} value={l.code}>
              {l.label}
            </option>
          ))}
        </select>
        {phase === 'recording' ? (
          <Button variant="secondary" onClick={stop}>
            <Square className="h-4 w-4 fill-current" aria-hidden />
            {t('voice.stop')} · {VOICE_MAX_SECONDS - seconds}s
          </Button>
        ) : (
          <Button variant="secondary" onClick={start} disabled={disabled || phase === 'working'}>
            <Mic className="h-4 w-4" aria-hidden />
            {t('voice.speak')}
          </Button>
        )}
        {phase === 'working' && <Spinner label={t('voice.working')} />}
      </div>
      {phase === 'recording' && (
        <p className="text-sm text-ink-600" role="status">
          <span className="mr-2 inline-block h-2.5 w-2.5 animate-pulse rounded-full bg-manjistha-600 align-middle" aria-hidden />
          {t('voice.listening')}
        </p>
      )}
      {NEEDS_AWS_UPGRADE && <p className="text-sm text-ink-600">{t('upgrade.voice')}</p>}
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
    </div>
  );
}
