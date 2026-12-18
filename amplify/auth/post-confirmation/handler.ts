import type { PostConfirmationTriggerHandler } from 'aws-lambda';
import {
  AdminAddUserToGroupCommand,
  CognitoIdentityProviderClient,
} from '@aws-sdk/client-cognito-identity-provider';

const cognito = new CognitoIdentityProviderClient({});

/**
 * Default every confirmed sign-up to the `donor` Cognito group.
 * Never grants `admin` from user attributes or client payload.
 * The User profile record is created on first sign-in by the `assignSelfRoles`
 * mutation (keeps the auth stack free of a dependency on the data stack).
 */
export const handler: PostConfirmationTriggerHandler = async (event) => {
  if (event.triggerSource !== 'PostConfirmation_ConfirmSignUp') {
    return event;
  }
  await cognito.send(
    new AdminAddUserToGroupCommand({
      UserPoolId: event.userPoolId,
      Username: event.userName,
      GroupName: 'donor',
    }),
  );
  return event;
};
