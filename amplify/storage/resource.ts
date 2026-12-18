import { defineStorage } from '@aws-amplify/backend';

/**
 * Private S3 bucket for listing photos and voice recordings.
 * - Only the uploader (their identity) can read/write their own files.
 * - Admins can read for moderation.
 * - Other users never read S3 directly; the app serves short-lived presigned URLs
 *   only for photos that passed moderation (tagged by the ai-assist Lambda).
 * - The ai-assist / secure-api Lambdas get scoped S3 permissions in amplify/backend.ts.
 */
export const storage = defineStorage({
  name: 'sevasetuMedia',
  access: (allow) => ({
    'listings/{entity_id}/*': [
      allow.entity('identity').to(['read', 'write', 'delete']),
      allow.groups(['admin']).to(['read']),
    ],
    'voice/{entity_id}/*': [allow.entity('identity').to(['read', 'write', 'delete'])],
    // Home registration certificates: the uploader and admins only.
    'certificates/{entity_id}/*': [
      allow.entity('identity').to(['read', 'write']),
      allow.groups(['admin']).to(['read']),
    ],
  }),
});
