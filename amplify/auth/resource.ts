import { defineAuth } from '@aws-amplify/backend';
import { postConfirmation } from './post-confirmation/resource';

/**
 * Cognito email sign-in with role groups.
 * Nobody can self-assign the `admin` group; admin membership is provisioned
 * only via Cognito CLI / Console by an account administrator.
 */
export const auth = defineAuth({
  loginWith: {
    email: true,
  },
  groups: ['admin', 'donor', 'volunteer', 'organisation'],
  triggers: {
    postConfirmation,
  },
});
