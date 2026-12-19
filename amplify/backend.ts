import { defineBackend } from '@aws-amplify/backend';
import { Stack } from 'aws-cdk-lib';
import { Rule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction } from 'aws-cdk-lib/aws-events-targets';
import { PolicyStatement, Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import { CfnGeofenceCollection, CfnTracker, CfnTrackerConsumer } from 'aws-cdk-lib/aws-location';
import { DEFAULT_BEDROCK_MODEL_ID } from '../shared/constants';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { aiAssist } from './functions/ai-assist/resource';
import { pickupTimeout } from './functions/pickup-timeout/resource';
import { secureApi } from './functions/secure-api/resource';
import { storage } from './storage/resource';
import { tripEvents } from './functions/trip-events/resource';
import { tripWatchdog } from './functions/trip-watchdog/resource';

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
  tripEvents,
  tripWatchdog,
});

const bucket = backend.storage.resources.bucket;
const userPool = backend.auth.resources.userPool;

// Same password rule as the app's own forms (shared/schemas.ts): at least 8 characters.
backend.auth.resources.cfnResources.cfnUserPool.policies = {
  passwordPolicy: {
    minimumLength: 8,
    requireLowercase: false,
    requireUppercase: false,
    requireNumbers: false,
    requireSymbols: false,
    temporaryPasswordValidityDays: 7,
  },
};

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
// secure-api: short-lived links to listing photos (photos are private; views.ts signs them).
secureLambda.addToRolePolicy(
  new PolicyStatement({
    actions: ['s3:GetObject'],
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

// --- Phase 10 --------------------------------------------------------------------------------------
// Voice need posting: ai-assist reads the clip, starts an Amazon Transcribe job that writes the text to
// voice-transcripts/, reads it back, then deletes the clip, the text file and the job.
aiLambda.addToRolePolicy(
  new PolicyStatement({ actions: ['s3:GetObject', 's3:DeleteObject'], resources: [`${bucket.bucketArn}/voice/*`] }),
);
aiLambda.addToRolePolicy(
  new PolicyStatement({
    actions: ['s3:PutObject', 's3:GetObject', 's3:DeleteObject'],
    resources: [`${bucket.bucketArn}/voice-transcripts/*`],
  }),
);
aiLambda.addToRolePolicy(
  new PolicyStatement({
    actions: ['transcribe:StartTranscriptionJob', 'transcribe:GetTranscriptionJob', 'transcribe:DeleteTranscriptionJob'],
    resources: ['*'],
  }),
);

// Urgent-need emails through Amazon SES. Set ALERT_FROM_EMAIL (a verified SES identity) and
// PUBLIC_SITE_URL in the shell before `ampx sandbox`, or as Amplify Hosting environment variables.
// Without ALERT_FROM_EMAIL, volunteers still get the in-app alert; no email is sent.
backend.secureApi.addEnvironment('ALERT_FROM_EMAIL', process.env.ALERT_FROM_EMAIL ?? '');
backend.secureApi.addEnvironment('PUBLIC_SITE_URL', process.env.PUBLIC_SITE_URL ?? '');
secureLambda.addToRolePolicy(
  new PolicyStatement({ actions: ['ses:SendEmail'], resources: [`arn:aws:ses:*:${account}:identity/*`] }),
);

// --- Live delivery tracking (docs/LIVE_TRACKING_PLAN.md) -------------------------------------------
// Tracker: one device per delivery (device id = request id). Distance-based filtering drops GPS jitter
// under 30 m, which also keeps the cost down. Position history is kept for 30 days by Amazon Location.
const trackingStack = backend.createStack('live-tracking');
const tripTracker = new CfnTracker(trackingStack, 'TripTracker', {
  trackerName: 'capeofcare-trips',
  positionFiltering: 'DistanceBased',
  description: 'Cape of Care volunteer deliveries (one device per delivery request).',
});
// Geofences: a circle around each delivery's pickup and drop-off; ENTER events go to EventBridge.
const stops = new CfnGeofenceCollection(trackingStack, 'TripStops', {
  collectionName: 'capeofcare-stops',
  description: 'Pickup and drop-off circles for live deliveries.',
});
const consumer = new CfnTrackerConsumer(trackingStack, 'TripStopsLink', {
  trackerName: tripTracker.trackerName,
  consumerArn: stops.attrArn,
});
consumer.addDependency(tripTracker);
consumer.addDependency(stops);

const trackingEnv = (fn: { addEnvironment: (k: string, v: string) => void }) => {
  fn.addEnvironment('LOCATION_TRACKER_NAME', tripTracker.trackerName);
  fn.addEnvironment('LOCATION_GEOFENCE_COLLECTION', stops.collectionName);
};
trackingEnv(backend.secureApi);
trackingEnv(backend.pickupTimeout);

// secure-api: positions in, route replay out, geofences per delivery, address lookup, handoff photos.
secureLambda.addToRolePolicy(
  new PolicyStatement({
    actions: ['geo:BatchUpdateDevicePosition', 'geo:GetDevicePositionHistory'],
    resources: [tripTracker.attrArn],
  }),
);
secureLambda.addToRolePolicy(
  new PolicyStatement({ actions: ['geo:BatchPutGeofence', 'geo:BatchDeleteGeofence'], resources: [stops.attrArn] }),
);
secureLambda.addToRolePolicy(
  new PolicyStatement({
    actions: ['geo-places:Geocode'],
    resources: [`arn:aws:geo-places:${Stack.of(secureLambda).region}::provider/default`],
  }),
);
secureLambda.addToRolePolicy(
  new PolicyStatement({ actions: ['s3:GetObject', 's3:DeleteObject'], resources: [`${bucket.bucketArn}/handoffs/*`] }),
);
secureLambda.addToRolePolicy(
  new PolicyStatement({ actions: ['rekognition:DetectModerationLabels', 'rekognition:DetectFaces', 'rekognition:DetectText'], resources: ['*'] }),
);
tables['PlacePin'].grantReadWriteData(secureLambda);
timeoutLambda.addToRolePolicy(new PolicyStatement({ actions: ['geo:BatchDeleteGeofence'], resources: [stops.attrArn] }));

// trip-events: geofence ENTER -> move the trip to "at pickup" / "nearly there".
const eventsLambda = backend.tripEvents.resources.lambda;
backend.tripEvents.addEnvironment('REQUEST_TABLE', tables['Request'].tableName);
tables['Request'].grantReadWriteData(eventsLambda);
// The rule lives beside its Lambda in the data stack. In the tracking stack it would make the two stacks
// depend on each other, and CloudFormation refuses to deploy that.
new Rule(Stack.of(eventsLambda), 'TripGeofenceEnter', {
  description: 'Cape of Care: a volunteer entered a pickup or drop-off circle.',
  eventPattern: {
    source: ['aws.geo'],
    detailType: ['Location Geofence Event'],
    detail: { EventType: ['ENTER'] },
    resources: [stops.attrArn],
  },
  targets: [new LambdaFunction(eventsLambda)],
});

// trip-watchdog (every minute): lost signal, long stops, moving away from the home.
const watchdogLambda = backend.tripWatchdog.resources.lambda;
for (const [env, model] of [
  ['REQUEST_TABLE', 'Request'],
  ['USER_TABLE', 'User'],
  ['ORGANISATION_TABLE', 'Organisation'],
  ['PLACE_PIN_TABLE', 'PlacePin'],
  ['NOTIFICATION_TABLE', 'Notification'],
] as const) {
  backend.tripWatchdog.addEnvironment(env, tables[model].tableName);
}
tables['Request'].grantReadWriteData(watchdogLambda);
tables['User'].grantReadData(watchdogLambda);
tables['Organisation'].grantReadData(watchdogLambda);
tables['PlacePin'].grantReadData(watchdogLambda);
tables['Notification'].grantWriteData(watchdogLambda);
