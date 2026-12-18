import { defineAuth } from '@aws-amplify/backend';
import { postConfirmation } from './post-confirmation/resource';

/**
 * Cognito email sign-in with role groups.
 * Nobody can self-assign the `admin` group; admin membership is provisioned
 * only via Cognito CLI / Console by an account administrator.
 * Self-assignable groups (donor / volunteer / organisation) are changed only
 * by the `assignSelfRoles` mutation (secure-api Lambda), never by the client.
 */
export const auth = defineAuth({
  loginWith: {
    email: true,
  },
  groups: ['admin', 'donor', 'volunteer', 'organisation'],
  triggers: {
    postConfirmation,
  },
  access: (allow) => [allow.resource(postConfirmation).to(['addUserToGroup'])],
});
