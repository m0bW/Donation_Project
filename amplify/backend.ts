import { defineBackend } from '@aws-amplify/backend';
import { Stack } from 'aws-cdk-lib';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { DEFAULT_BEDROCK_MODEL_ID } from '../shared/constants';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { aiAssist } from './functions/ai-assist/resource';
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
});

const bucket = backend.storage.resources.bucket;
const userPool = backend.auth.resources.userPool;

// secure-api: manage only the self-assignable groups, and read photo moderation tags.
const secureLambda = backend.secureApi.resources.lambda;
backend.secureApi.addEnvironment('USER_POOL_ID', userPool.userPoolId);
backend.secureApi.addEnvironment('MEDIA_BUCKET_NAME', bucket.bucketName);
secureLambda.addToRolePolicy(
  new PolicyStatement({
    actions: ['cognito-idp:AdminAddUserToGroup', 'cognito-idp:AdminRemoveUserFromGroup'],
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
