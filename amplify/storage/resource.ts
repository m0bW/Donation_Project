import { defineStorage } from '@aws-amplify/backend';

/**
 * Private S3 bucket for listing photos and voice recordings.
 * Access is scoped to the uploading identity and backend Lambdas via short-lived URLs.
 */
export const storage = defineStorage({
  name: 'sevasetuMedia',
  access: (allow) => ({
    'listings/{entity_id}/*': [
      allow.entity('identity').to(['read', 'write', 'delete']),
      allow.authenticated.to(['read']),
    ],
    'voice/{entity_id}/*': [
      allow.entity('identity').to(['read', 'write', 'delete']),
    ],
  }),
});
