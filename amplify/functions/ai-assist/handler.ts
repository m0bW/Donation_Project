import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectTaggingCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import {
  DeleteTranscriptionJobCommand,
  GetTranscriptionJobCommand,
  type MediaFormat,
  StartTranscriptionJobCommand,
  TranscribeClient,
} from '@aws-sdk/client-transcribe';
import crypto from 'node:crypto';
import {
  VOICE_MAX_BYTES,
  listingDraftRequestSchema,
  needKitRequestSchema,
  startVoiceTranscriptionSchema,
} from '../../../shared/ai';
import { containsProhibitedContent } from '../../../shared/schemas';
import { checkImageUpload, findGovernmentId } from '../../../shared/safety';
import {
  extractListingWithBedrock,
  moderateImageWithRekognition,
  proposeNeedKitWithBedrock,
} from '../../../shared/server/awsAi';
import {
  type Caller,
  LISTING_PHOTO_KEY,
  MODERATION_TAG_KEY,
  MODERATION_TAG_PASSED,
  type ResolverEvent,
  firstIssue,
  getCaller,
  operationName,
  refuseSuspended,
  getDataClient,
  requireGroup,
  unwrap,
} from '../shared/lambdaUtils';

import { matchListingsForNeedItem, matchNeedsForListing } from './matching';

const s3 = new S3Client({});
const transcribe = new TranscribeClient({});

function manualFallback(reason: string, message: string) {
  return { ok: false, fallback: 'manual', reason, message, source: 'bedrock' };
}

function aiError(err: unknown) {
  return err instanceof Error && err.message === 'AI_TIMEOUT'
    ? manualFallback('timeout', 'The AI took too long to answer. Fill in the details yourself.')
    : manualFallback('unavailable', 'The AI is unavailable right now. Fill in the details yourself.');
}

/** Flow 2: S3 photo -> type/size check -> Rekognition gate -> tag as passed -> Bedrock strict JSON draft. */
async function analyzeListingPhoto(event: ResolverEvent, caller: Caller) {
  requireGroup(caller, 'donor');
  const parsed = listingDraftRequestSchema.safeParse(event.arguments);
  if (!parsed.success) throw new Error(firstIssue(parsed.error, 'Invalid request'));
  const { photoKey, hint } = parsed.data;
  if (!LISTING_PHOTO_KEY.test(photoKey)) throw new Error('Photo must be uploaded under listings/.');

  const Bucket = process.env.MEDIA_BUCKET_NAME;
  if (!Bucket) throw new Error('MEDIA_BUCKET_NAME is not configured.');

  const obj = await s3.send(new GetObjectCommand({ Bucket, Key: photoKey }));
  const bytes = await obj.Body!.transformToByteArray();
  const check = checkImageUpload(bytes, obj.ContentType ?? '');
  if (!check.ok || !check.mimeType) {
    await s3.send(new DeleteObjectCommand({ Bucket, Key: photoKey }));
    return { ok: false, blocked: true, reasons: [{ code: 'invalid_image', message: check.error }] };
  }

  // Fail closed: if Rekognition errors, the photo is not tagged and can never be listed.
  const decision = await moderateImageWithRekognition(bytes);
  if (!decision.allowed) {
    await s3.send(new DeleteObjectCommand({ Bucket, Key: photoKey }));
    return { ok: false, blocked: true, reasons: decision.reasons };
  }
  await s3.send(
    new PutObjectTaggingCommand({
      Bucket,
      Key: photoKey,
      Tagging: { TagSet: [{ Key: MODERATION_TAG_KEY, Value: MODERATION_TAG_PASSED }] },
    }),
  );

  try {
    const res = await extractListingWithBedrock(bytes, check.mimeType, hint);
    return res.ok
      ? { ok: true, moderation: { allowed: true }, draft: res.data, source: 'bedrock' }
      : { ...manualFallback('invalid_output', 'The AI answer could not be used. Fill in the details yourself.'), moderation: { allowed: true } };
  } catch (err) {
    return { ...aiError(err), moderation: { allowed: true } };
  }
}

/** The caller's own approved home, or a refusal. */
async function requireApprovedOwnOrg(caller: Caller, orgId: string) {
  requireGroup(caller, 'organisation');
  const client = await getDataClient();
  const org = unwrap(await client.models.Organisation.get({ id: orgId }), 'Load organisation');
  if (!org || org.ownerId !== caller.sub) throw new Error('Forbidden: you do not own this organisation.');
  if (org.status !== 'approved') throw new Error(`Forbidden: organisation status is '${org.status}'.`);
  return org;
}

/** Flow 3: one sentence -> proposed NeedItem[]. Only approved org owners may spend Bedrock calls. */
async function proposeNeedKit(event: ResolverEvent, caller: Caller) {
  requireGroup(caller, 'organisation');
  const parsed = needKitRequestSchema.safeParse(event.arguments);
  if (!parsed.success) throw new Error(firstIssue(parsed.error, 'Invalid request'));
  await requireApprovedOwnOrg(caller, parsed.data.orgId);

  const banned = containsProhibitedContent(parsed.data.sentence);
  if (banned) throw new Error(`Cape of Care only handles items — not money, cooked food or medicines ("${banned}").`);
  if (findGovernmentId(parsed.data.sentence)) throw new Error('Remove ID numbers from the sentence.');

  try {
    const res = await proposeNeedKitWithBedrock(parsed.data.sentence);
    return res.ok
      ? { ok: true, proposal: res.data, source: 'bedrock' }
      : manualFallback('invalid_output', 'The AI answer could not be used. Add the items yourself.');
  } catch (err) {
    return aiError(err);
  }
}

// --- Phase 10: voice need posting (Amazon Transcribe) ------------------------------------------

const MEDIA_FORMAT: Record<string, MediaFormat> = { webm: 'webm', mp4: 'mp4', m4a: 'm4a', ogg: 'ogg', wav: 'wav' };
/** Job names carry the caller's id, so nobody can read another person's transcript. */
const jobPrefix = (caller: Caller) => `cc-${caller.sub}-`;
const transcriptKey = (jobId: string) => `voice-transcripts/${jobId}.json`;

async function startVoiceTranscription(event: ResolverEvent, caller: Caller) {
  const parsed = startVoiceTranscriptionSchema.safeParse(event.arguments);
  if (!parsed.success) throw new Error(firstIssue(parsed.error, 'Invalid request'));
  await requireApprovedOwnOrg(caller, parsed.data.orgId);
  const Bucket = process.env.MEDIA_BUCKET_NAME;
  if (!Bucket) throw new Error('MEDIA_BUCKET_NAME is not configured.');
  const { audioKey, language } = parsed.data;

  const head = await s3.send(new HeadObjectCommand({ Bucket, Key: audioKey }));
  if ((head.ContentLength ?? 0) > VOICE_MAX_BYTES) {
    await s3.send(new DeleteObjectCommand({ Bucket, Key: audioKey }));
    throw new Error('The recording is too long. Keep it under a minute.');
  }

  const jobId = `${jobPrefix(caller)}${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const ext = audioKey.split('.').pop()!.toLowerCase();
  try {
    await transcribe.send(
      new StartTranscriptionJobCommand({
        TranscriptionJobName: jobId,
        LanguageCode: language,
        Media: { MediaFileUri: `s3://${Bucket}/${audioKey}` },
        MediaFormat: MEDIA_FORMAT[ext],
        OutputBucketName: Bucket,
        OutputKey: transcriptKey(jobId),
      }),
    );
  } catch (err) {
    console.error('Transcribe could not start', err);
    // Nothing will read this clip now, so do not keep it.
    await s3.send(new DeleteObjectCommand({ Bucket, Key: audioKey })).catch(() => {});
    throw new Error('Speaking a need is not switched on for this AWS account yet. Type the need instead.');
  }
  return { jobId };
}

/** Status of a job. When done: return the text, then delete the clip, the transcript file and the job. */
async function getVoiceTranscription(event: ResolverEvent, caller: Caller) {
  const jobId = String(event.arguments.jobId ?? '');
  if (!jobId.startsWith(jobPrefix(caller)) || !/^[A-Za-z0-9._-]{1,200}$/.test(jobId)) {
    throw new Error('Forbidden: this recording is not yours.');
  }
  const Bucket = process.env.MEDIA_BUCKET_NAME!;
  let job;
  try {
    job = (await transcribe.send(new GetTranscriptionJobCommand({ TranscriptionJobName: jobId }))).TranscriptionJob;
  } catch {
    return { status: 'failed', message: 'This recording has expired. Record it again.' };
  }
  const status = job?.TranscriptionJobStatus;
  if (status === 'QUEUED' || status === 'IN_PROGRESS') return { status: 'working' };

  const cleanUp = async () => {
    const audioUri = job?.Media?.MediaFileUri ?? '';
    const audioKey = audioUri.startsWith(`s3://${Bucket}/`) ? audioUri.slice(`s3://${Bucket}/`.length) : '';
    await Promise.allSettled([
      audioKey ? s3.send(new DeleteObjectCommand({ Bucket, Key: audioKey })) : Promise.resolve(),
      s3.send(new DeleteObjectCommand({ Bucket, Key: transcriptKey(jobId) })),
      transcribe.send(new DeleteTranscriptionJobCommand({ TranscriptionJobName: jobId })),
    ]);
  };

  if (status !== 'COMPLETED') {
    console.error('Transcription failed', jobId, job?.FailureReason);
    await cleanUp();
    return { status: 'failed', message: 'Could not write down the recording. Type the need instead.' };
  }
  const obj = await s3.send(new GetObjectCommand({ Bucket, Key: transcriptKey(jobId) }));
  const body = JSON.parse(await obj.Body!.transformToString()) as { results?: { transcripts?: { transcript?: string }[] } };
  const text = (body.results?.transcripts ?? []).map((t) => t.transcript ?? '').join(' ').trim();
  await cleanUp();
  return { status: 'done', text: text.slice(0, 240) };
}

export const handler = async (event: ResolverEvent) => {
  const caller = getCaller(event);
  await refuseSuspended(event);
  switch (operationName(event)) {
    case 'analyzeListingPhoto':
      return analyzeListingPhoto(event, caller);
    case 'proposeNeedKit':
      return proposeNeedKit(event, caller);
    case 'startVoiceTranscription':
      return startVoiceTranscription(event, caller);
    case 'getVoiceTranscription':
      return getVoiceTranscription(event, caller);
    case 'matchListingsForNeedItem':
      return matchListingsForNeedItem(event);
    case 'matchNeedsForListing':
      return matchNeedsForListing(event);
    default:
      throw new Error(`Unknown operation ${operationName(event)}`);
  }
};
