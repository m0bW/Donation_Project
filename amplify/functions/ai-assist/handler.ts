import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectTaggingCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { listingDraftRequestSchema, needKitRequestSchema } from '../../../shared/ai';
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
  getDataClient,
  requireGroup,
  unwrap,
} from '../shared/lambdaUtils';

import { matchListingsForNeedItem, matchNeedsForListing } from './matching';

const s3 = new S3Client({});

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

/** Flow 3: one sentence -> proposed NeedItem[]. Only approved org owners may spend Bedrock calls. */
async function proposeNeedKit(event: ResolverEvent, caller: Caller) {
  requireGroup(caller, 'organisation');
  const parsed = needKitRequestSchema.safeParse(event.arguments);
  if (!parsed.success) throw new Error(firstIssue(parsed.error, 'Invalid request'));

  const client = await getDataClient();
  const org = unwrap(await client.models.Organisation.get({ id: parsed.data.orgId }), 'Load organisation');
  if (!org || org.ownerId !== caller.sub) throw new Error('Forbidden: you do not own this organisation.');
  if (org.status !== 'approved') throw new Error(`Forbidden: organisation status is '${org.status}'.`);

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

export const handler = async (event: ResolverEvent) => {
  const caller = getCaller(event);
  switch (event.info.fieldName) {
    case 'analyzeListingPhoto':
      return analyzeListingPhoto(event, caller);
    case 'proposeNeedKit':
      return proposeNeedKit(event, caller);
    case 'matchListingsForNeedItem':
      return matchListingsForNeedItem(event);
    case 'matchNeedsForListing':
      return matchNeedsForListing(event);
    default:
      throw new Error(`Unknown operation ${event.info.fieldName}`);
  }
};
