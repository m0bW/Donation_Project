import { defineBackend } from '@aws-amplify/backend';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { storage } from './storage/resource';

/**
 * Amplify Gen 2 backend entry point for ap-south-1.
 * Custom Lambda resolvers (AI photo analysis, kit proposal, matching,
 * conditional writes, custody verification, EventBridge timeout, Location v2)
 * will be wired here in Flows 2–10.
 */
export const backend = defineBackend({
  auth,
  data,
  storage,
});
