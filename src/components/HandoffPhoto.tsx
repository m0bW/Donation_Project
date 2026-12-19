import { useRef, useState } from 'react';
import { Camera, Check } from 'lucide-react';
import { api } from '../lib/api';
import { IS_DEMO, samplePhoto } from '../lib/demo';
import { useT } from '../i18n';
import { Button, Notice } from './ui';

/** Shrink a camera photo (often 4–8 MB) to a ~1600 px JPEG before upload. */
async function shrink(file: File): Promise<{ base64: string; mimeType: string; name: string }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read that photo. Take it again.'));
      el.src = url;
    });
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
    return { base64: dataUrl.split(',')[1] ?? '', mimeType: 'image/jpeg', name: file.name.replace(/\.[^.]+$/, '') + '.jpg' };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Step 1 of every volunteer handoff: a photo of the item, taken there and then. The camera opens directly
 * on phones (capture="environment"). The server checks it for faces, ID documents and unsafe content.
 */
export function HandoffPhoto({
  requestId,
  stage,
  photoUrl,
  onSaved,
}: {
  requestId: string;
  stage: 'pickup' | 'delivery';
  photoUrl?: string;
  onSaved: () => Promise<void> | void;
}) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const { base64, mimeType, name } = await shrink(file);
      await api.uploadHandoffPhoto(requestId, { stage, fileName: name, mimeType, dataBase64: base64 });
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the photo.');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <div className="space-y-3">
      <p className="font-semibold text-ink-900">{t(stage === 'pickup' ? 'photo.title.pickup' : 'photo.title.delivery')}</p>
      <p className="text-sm text-ink-500">{t('photo.hint')}</p>
      <div className="flex flex-wrap items-center gap-3">
        {photoUrl && (
          <img src={photoUrl} alt={`The item at ${stage}`} className="h-20 w-28 rounded-[var(--radius-control)] border border-wash-200 object-cover" />
        )}
        <input
          ref={input}
          type="file"
          accept="image/*"
          capture="environment"
          className="sr-only"
          id={`handoff-photo-${stage}`}
          onChange={(e) => void onFile(e.target.files?.[0])}
        />
        <Button variant={photoUrl ? 'ghost' : 'primary'} loading={busy} onClick={() => input.current?.click()}>
          <Camera className="h-4 w-4" aria-hidden />
          {busy ? t('photo.checking') : photoUrl ? t('photo.retake') : t('photo.take')}
        </Button>
        {IS_DEMO && !photoUrl && (
          <Button variant="secondary" disabled={busy} onClick={async () => onFile(await samplePhoto('plates'))}>
            {t('demo.samplePhoto')}
          </Button>
        )}
        {photoUrl && (
          <span className="inline-flex items-center gap-1 text-sm font-semibold text-neem-700">
            <Check className="h-4 w-4" aria-hidden /> {t('photo.done')}
          </span>
        )}
      </div>
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}
