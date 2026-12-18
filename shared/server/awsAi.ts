/**
 * Real AWS calls for Flows 2 & 3 (server-only: never import from src/).
 * Used by the Amplify Lambdas, and by the local dev server when LOCAL_USE_AWS_AI=true.
 */
import {
  BedrockRuntimeClient,
  ConverseCommand,
  type ContentBlock,
  type ImageFormat,
} from '@aws-sdk/client-bedrock-runtime';
import {
  DetectFacesCommand,
  DetectModerationLabelsCommand,
  DetectTextCommand,
  RekognitionClient,
} from '@aws-sdk/client-rekognition';
import {
  LISTING_SYSTEM_PROMPT,
  NEED_KIT_SYSTEM_PROMPT,
  buildListingUserPrompt,
  buildNeedKitUserPrompt,
  extractJsonObject,
  listingAiDraftSchema,
  needKitProposalSchema,
  parseStrictAiJson,
  withTimeout,
  type ListingAiDraft,
  type NeedKitProposal,
  type StrictParseResult,
} from '../ai';
import { AI_TIMEOUT_MS, DEFAULT_BEDROCK_MODEL_ID, MODERATION_MIN_CONFIDENCE } from '../constants';
import { evaluateModeration, type ModerationDecision } from '../safety';

const region = () => process.env.AWS_REGION || 'ap-south-1';
const modelId = () => process.env.BEDROCK_MODEL_ID || DEFAULT_BEDROCK_MODEL_ID;

let bedrock: BedrockRuntimeClient | undefined;
let rekognition: RekognitionClient | undefined;
const getBedrock = () => (bedrock ??= new BedrockRuntimeClient({ region: region() }));
const getRekognition = () => (rekognition ??= new RekognitionClient({ region: region() }));

/** Rekognition: unsafe labels + faces (age range) + text (ID numbers), combined into one decision. */
export async function moderateImageWithRekognition(bytes: Uint8Array): Promise<ModerationDecision> {
  const client = getRekognition();
  const [labels, faces, text] = await Promise.all([
    client.send(new DetectModerationLabelsCommand({ Image: { Bytes: bytes }, MinConfidence: MODERATION_MIN_CONFIDENCE })),
    client.send(new DetectFacesCommand({ Image: { Bytes: bytes }, Attributes: ['AGE_RANGE'] })),
    client.send(new DetectTextCommand({ Image: { Bytes: bytes } })),
  ]);
  return evaluateModeration({
    moderationLabels: (labels.ModerationLabels ?? []).map((l) => ({
      name: l.Name ?? 'Unknown',
      parentName: l.ParentName || undefined,
      confidence: l.Confidence ?? 0,
    })),
    faces: (faces.FaceDetails ?? []).map((f) => ({
      ageLow: f.AgeRange?.Low,
      ageHigh: f.AgeRange?.High,
      confidence: f.Confidence,
    })),
    detectedText: (text.TextDetections ?? [])
      .filter((t) => t.Type === 'LINE')
      .map((t) => t.DetectedText ?? ''),
  });
}

async function converseText(system: string, content: ContentBlock[]): Promise<string> {
  const res = await getBedrock().send(
    new ConverseCommand({
      modelId: modelId(),
      system: [{ text: system }],
      messages: [{ role: 'user', content }],
      inferenceConfig: { maxTokens: 600, temperature: 0.2 },
    }),
  );
  return (res.output?.message?.content ?? []).map((c) => ('text' in c ? c.text : '')).join('');
}

function imageFormat(mimeType: string): ImageFormat {
  if (mimeType === 'image/png') return 'png';
  if (mimeType === 'image/webp') return 'webp';
  return 'jpeg';
}

/** Bedrock Converse (vision): photo -> strict listing JSON. */
export async function extractListingWithBedrock(
  bytes: Uint8Array,
  mimeType: string,
  hint?: string,
): Promise<StrictParseResult<ListingAiDraft>> {
  const text = await withTimeout(
    converseText(LISTING_SYSTEM_PROMPT, [
      { image: { format: imageFormat(mimeType), source: { bytes } } },
      { text: buildListingUserPrompt(hint) },
    ]),
    AI_TIMEOUT_MS,
  );
  return parseStrictAiJson(text, listingAiDraftSchema);
}

/**
 * Bedrock Converse for Flow 4 ranking: returns the parsed JSON object; the caller validates it with
 * matchRankingResponseSchema and falls back to distance order on any failure.
 */
export async function rankMatchesWithBedrock(prompt: string): Promise<unknown> {
  const text = await withTimeout(
    converseText('You rank donation matches. Reply with ONLY the JSON object requested, no prose.', [{ text: prompt }]),
    AI_TIMEOUT_MS,
  );
  return extractJsonObject(text);
}

/** Bedrock Converse: one sentence -> strict need-kit JSON. */
export async function proposeNeedKitWithBedrock(sentence: string): Promise<StrictParseResult<NeedKitProposal>> {
  const text = await withTimeout(
    converseText(NEED_KIT_SYSTEM_PROMPT, [{ text: buildNeedKitUserPrompt(sentence) }]),
    AI_TIMEOUT_MS,
  );
  return parseStrictAiJson(text, needKitProposalSchema);
}
