import type { ListingAiDraft, NeedKitProposal } from '../shared/ai';
import { withTimeout } from '../shared/ai';
import { simulateListingDraft, simulateModerationSignals, simulateNeedKit } from '../shared/aiSimulator';
import { AI_TIMEOUT_MS } from '../shared/constants';
import { evaluateModeration, type ModerationDecision } from '../shared/safety';

export type AiSource = 'bedrock' | 'local-simulator';

export type AiFailureReason = 'timeout' | 'unavailable' | 'invalid_output' | 'not_recognised';

export type AiResult<T> =
  | { ok: true; data: T; source: AiSource }
  | { ok: false; reason: AiFailureReason; message: string; source: AiSource };

export interface AiProvider {
  name: AiSource;
  moderate(input: { bytes: Uint8Array; mimeType: string; fileName: string }): Promise<ModerationDecision>;
  draftListing(input: { bytes: Uint8Array; mimeType: string; fileName: string; hint?: string }): Promise<AiResult<ListingAiDraft>>;
  proposeNeedKit(sentence: string): Promise<AiResult<NeedKitProposal>>;
}

const FAILURE_MESSAGES: Record<AiFailureReason, string> = {
  timeout: 'The AI took too long to answer. Fill in the details yourself below.',
  unavailable: 'The AI is unavailable right now. Fill in the details yourself below.',
  invalid_output: 'The AI answer could not be used. Fill in the details yourself below.',
  not_recognised: 'The AI could not recognise an allowed item. Fill in the details yourself below.',
};

function failure<T>(reason: AiFailureReason, source: AiSource): AiResult<T> {
  return { ok: false, reason, message: FAILURE_MESSAGES[reason], source };
}

function classifyError<T>(err: unknown, source: AiSource): AiResult<T> {
  const msg = err instanceof Error ? err.message : '';
  return failure(msg === 'AI_TIMEOUT' ? 'timeout' : 'unavailable', source);
}

/** Deterministic, offline provider: no AWS account needed. */
export function createSimulatorProvider(): AiProvider {
  return {
    name: 'local-simulator',
    async moderate({ fileName }) {
      return evaluateModeration(simulateModerationSignals({ fileName }));
    },
    async draftListing({ fileName, hint }) {
      try {
        const draft = await withTimeout(Promise.resolve(simulateListingDraft({ fileName, hint })), AI_TIMEOUT_MS);
        return draft ? { ok: true, data: draft, source: 'local-simulator' } : failure('not_recognised', 'local-simulator');
      } catch (err) {
        return classifyError(err, 'local-simulator');
      }
    },
    async proposeNeedKit(sentence) {
      try {
        const kit = simulateNeedKit(sentence);
        return kit ? { ok: true, data: kit, source: 'local-simulator' } : failure('not_recognised', 'local-simulator');
      } catch (err) {
        return classifyError(err, 'local-simulator');
      }
    },
  };
}

/** Real Rekognition + Bedrock from the local server (LOCAL_USE_AWS_AI=true and AWS credentials present). */
export async function createAwsProvider(): Promise<AiProvider> {
  const aws = await import('../shared/server/awsAi');
  return {
    name: 'bedrock',
    moderate: ({ bytes }) => aws.moderateImageWithRekognition(bytes),
    async draftListing({ bytes, mimeType, hint }) {
      try {
        const res = await aws.extractListingWithBedrock(bytes, mimeType, hint);
        return res.ok ? { ok: true, data: res.data, source: 'bedrock' } : failure('invalid_output', 'bedrock');
      } catch (err) {
        return classifyError(err, 'bedrock');
      }
    },
    async proposeNeedKit(sentence) {
      try {
        const res = await aws.proposeNeedKitWithBedrock(sentence);
        return res.ok ? { ok: true, data: res.data, source: 'bedrock' } : failure('invalid_output', 'bedrock');
      } catch (err) {
        return classifyError(err, 'bedrock');
      }
    },
  };
}
