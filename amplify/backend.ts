import { defineBackend } from '@aws-amplify/backend';
import { Stack } from 'aws-cdk-lib';
import { PolicyStatement, Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import { DEFAULT_BEDROCK_MODEL_ID } from '../shared/constants';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { aiAssist } from './functions/ai-assist/resource';
import { pickupTimeout } from './functions/pickup-timeout/resource';
import { secureApi } from './functions/secure-api/resource';
import { storage } from './storage/resource';

/**
 * Amplify Gen 2 backend entry point for ap-south-1.
 * Least-privilege IAM for the two resolvers is wired here (not via `access`
 * rules) to keep the auth/data/storage stacks free of circular references.
 */
export const backend = defineBackend({
  auth,
  data,
  storage,
  secureApi,
  aiAssist,
  pickupTimeout,
});

const bucket = backend.storage.resources.bucket;
const userPool = backend.auth.resources.userPool;

// secure-api: manage only the self-assignable groups, and read photo moderation tags.
const secureLambda = backend.secureApi.resources.lambda;
backend.secureApi.addEnvironment('USER_POOL_ID', userPool.userPoolId);
backend.secureApi.addEnvironment('MEDIA_BUCKET_NAME', bucket.bucketName);
secureLambda.addToRolePolicy(
  new PolicyStatement({
    actions: ['cognito-idp:AdminAddUserToGroup', 'cognito-idp:AdminRemoveUserFromGroup', 'cognito-idp:AdminDisableUser', 'cognito-idp:AdminEnableUser'],
    resources: [userPool.userPoolArn],
  }),
);
secureLambda.addToRolePolicy(
  new PolicyStatement({
    actions: ['s3:GetObjectTagging'],
    resources: [`${bucket.bucketArn}/listings/*`],
  }),
);

// secure-api: conditional writes on the tables that need atomicity (reserve, claim, pickup timeout).
const tables = backend.data.resources.tables;
backend.secureApi.addEnvironment('LISTING_TABLE', tables['Listing'].tableName);
backend.secureApi.addEnvironment('REQUEST_TABLE', tables['Request'].tableName);
backend.secureApi.addEnvironment('NEED_ITEM_TABLE', tables['NeedItem'].tableName);
tables['Listing'].grantReadWriteData(secureLambda);
tables['Request'].grantReadWriteData(secureLambda);
tables['NeedItem'].grantReadWriteData(secureLambda);

// Flow 9: seats/hours transactions, Amazon Location routes, and the pickup-timeout schedule.
backend.secureApi.addEnvironment('SESSION_TABLE', tables['Session'].tableName);
backend.secureApi.addEnvironment('BOOKING_TABLE', tables['Booking'].tableName);
backend.secureApi.addEnvironment('VOLUNTEER_PROFILE_TABLE', tables['VolunteerProfile'].tableName);
tables['Session'].grantReadWriteData(secureLambda);
tables['Booking'].grantReadWriteData(secureLambda);
tables['VolunteerProfile'].grantReadWriteData(secureLambda);
secureLambda.addToRolePolicy(
  new PolicyStatement({
    actions: ['geo-routes:CalculateRoutes'],
    resources: [`arn:aws:geo-routes:${Stack.of(secureLambda).region}::provider/default`],
  }),
);

const timeoutLambda = backend.pickupTimeout.resources.lambda;
backend.pickupTimeout.addEnvironment('REQUEST_TABLE', tables['Request'].tableName);
tables['Request'].grantReadWriteData(timeoutLambda);
const schedulerRole = new Role(Stack.of(timeoutLambda), 'PickupTimeoutSchedulerRole', {
  assumedBy: new ServicePrincipal('scheduler.amazonaws.com'),
});
timeoutLambda.grantInvoke(schedulerRole);
backend.secureApi.addEnvironment('PICKUP_TIMEOUT_FUNCTION_ARN', timeoutLambda.functionArn);
backend.secureApi.addEnvironment('SCHEDULER_ROLE_ARN', schedulerRole.roleArn);
backend.secureApi.addEnvironment('PICKUP_TIMEOUT_MINUTES', '180');
secureLambda.addToRolePolicy(new PolicyStatement({ actions: ['scheduler:CreateSchedule'], resources: ['*'] }));
secureLambda.addToRolePolicy(new PolicyStatement({ actions: ['iam:PassRole'], resources: [schedulerRole.roleArn] }));

// ai-assist: read/tag/delete listing photos, Rekognition moderation, Bedrock Converse (Nova Lite via APAC profile).
const aiLambda = backend.aiAssist.resources.lambda;
const account = Stack.of(aiLambda).account;
backend.aiAssist.addEnvironment('MEDIA_BUCKET_NAME', bucket.bucketName);
aiLambda.addToRolePolicy(
  new PolicyStatement({
    actions: ['s3:GetObject', 's3:DeleteObject', 's3:PutObjectTagging'],
    resources: [`${bucket.bucketArn}/listings/*`],
  }),
);
aiLambda.addToRolePolicy(
  new PolicyStatement({
    actions: ['rekognition:DetectModerationLabels', 'rekognition:DetectFaces', 'rekognition:DetectText'],
    resources: ['*'],
  }),
);
const foundationModel = DEFAULT_BEDROCK_MODEL_ID.replace(/^apac\./, '');
aiLambda.addToRolePolicy(
  new PolicyStatement({
    actions: ['bedrock:InvokeModel'],
    resources: [
      `arn:aws:bedrock:*:${account}:inference-profile/${DEFAULT_BEDROCK_MODEL_ID}`,
      `arn:aws:bedrock:*::foundation-model/${foundationModel}`,
    ],
  }),
);
