import { defineFunction } from '@aws-amplify/backend';
import { DEFAULT_BEDROCK_MODEL_ID } from '../../../shared/constants';

/**
 * Flows 2 & 3: Rekognition moderation + Bedrock Converse (strict JSON).
 * IAM (Rekognition, Bedrock, S3 listings/*) is granted in amplify/backend.ts.
 */
export const aiAssist = defineFunction({
  name: 'ai-assist',
  entry: './handler.ts',
  timeoutSeconds: 30,
  memoryMB: 1024,
  resourceGroupName: 'data',
  environment: {
    BEDROCK_MODEL_ID: DEFAULT_BEDROCK_MODEL_ID,
  },
});
