# SevaSetu deployment plan (AWS, ap-south-1)

## Where things stand

| Layer | State |
|---|---|
| Frontend (React + Vite) | Built, responsive, verified locally. **Talks only to the local Express API today.** |
| Local API (`local-server/`) | Complete for Flows 1–9 plus the usability features (home to-do list, notifications, undo actions, offers, search, reports, admin tools), 64 automated tests. |
| AWS backend (`amplify/`) | Complete for Flows 1–9 and the usability features: Cognito, 15 models, 53 custom operations on 3 Lambdas, S3, IAM, EventBridge Scheduler. The home to-do list and "stuck delivery" rules are shared code (`shared/homeTasks.ts`), so both back ends give the same answers. Typechecks against Amplify's types. **Never deployed.** |
| AWS-mode client | **Missing.** `VITE_RUNTIME_MODE=aws` currently changes nothing but hiding the demo switcher. |
| Email notifications (SES) | Not built. In-app notifications work; see Stage 2, step 7. |
| Phase 10 stretch (voice via Transcribe) | Not built. |

The critical path to a live AWS demo is therefore: **AWS-mode client → sandbox deploy and fix → seed + admin → hosting.**

## Stage 0: Prerequisites (½ day, one person)

1. **AWS account and budget guardrail.** Create an AWS Budgets monthly budget (for example US$20) with email alerts at 50 %, 80 % and 100 % before creating anything else. The architecture has no always-on compute (no EC2, RDS, NAT or App Runner); everything is pay-per-request.
2. **IAM user or SSO profile** for deploying, with `AmplifyBackendDeployFullAccess`. Run `aws configure sso` (or `aws configure --profile sevasetu`) and confirm with `aws sts get-caller-identity --profile sevasetu`.
3. **Bedrock model access.** In the Bedrock console for **ap-south-1**, enable **Amazon Nova Lite** and confirm the cross-region inference profile `apac.amazon.nova-lite-v1:0` is listed. Without this, Flows 2–4 fall back to manual forms and distance ordering (they still work, just without AI).
4. **Amazon Location Service v2 API key** (ap-south-1) allowing Maps (`GetStyleDescriptor`, tiles) and Routes (`CalculateRoutes`), restricted to the app's domain(s). Used as `VITE_LOCATION_API_KEY`.
5. **Node 20+**, `npm install` (not `npm ci`; see README).
6. **Secrets**: generate `CUSTODY_SECRET` (32+ random bytes). It derives the 6-digit custody codes, so it must never change while requests are in flight. Store it as an Amplify secret: `npx ampx sandbox secret set CUSTODY_SECRET`.

## Stage 1: Build the AWS-mode client (3–4 days, 1–2 people; the critical path)

`src/lib/api.ts` has about 75 methods. Each needs an AWS implementation behind the same function signatures, so no page changes.

1. **Adapter layer.** Split `src/lib/api.ts` into `api.local.ts` (today's `fetch` code) and `api.aws.ts`. `api.ts` re-exports one of them based on `VITE_RUNTIME_MODE`. Configure Amplify once in `main.tsx` from the generated `amplify_outputs.json`.
2. **Auth.** Replace token storage with `aws-amplify/auth` (`signUp`, `confirmSignUp`, `signIn`, `fetchAuthSession`). After `assignSelfRoles` returns `refreshTokens: true`, call `fetchAuthSession({ forceRefresh: true })` so new groups apply. Add an email-confirmation step to the sign-up page.
3. **Reads.** Model reads (`Need`, `NeedItem`, `Listing`, `Organisation`, `Session`) use `client.models.X.list()` with pagination. Everything that needs server logic uses the custom queries (`listMyRequests`, `getRequestDetail`, `listDeliveryFeed`, `listSessions`, `getPooledRoute`, `getImpactSummary`, matching queries).
4. **Writes** map one-to-one onto custom mutations (`createListingSecure`, `reserveListing`, `acceptDeliveryRequest`, `verifyPickupCode`, `bookSession`, `confirmBooking`, and so on).
   Usability methods map as follows:

   | `api.ts` method | AWS operation |
   |---|---|
   | `homeTasks` | `getHomeTasks` (task buttons call the matching mutation below) |
   | `notifications`, `markNotificationRead`, `markAllNotificationsRead` | `listNotifications`, `markNotificationsRead` (with or without `id`) |
   | `updateProfile` | `updateMyProfile` |
   | `changePassword` | `aws-amplify/auth` `updatePassword`, then `fetchAuthSession({ forceRefresh: true })` |
   | `forgotPassword`, `resetPassword` | `aws-amplify/auth` `resetPassword`, `confirmResetPassword` (Cognito emails the code; change the reset page to ask for the code) |
   | `updateListing`, `withdrawListing` | `updateListingSecure`, `withdrawListing` |
   | `cancelRequest`, `releasePickup`, `unlockRequest` | `cancelDelivery`, `releasePickup`, `unlockDelivery` |
   | `closeNeed`, `reopenNeed` | `setNeedStatus` |
   | `listOffers`, `respondToOffer` | `listOffers`, `respondToOffer`; offers are made with `createListingSecure(offerToNeedItemId)` |
   | `report`, `adminReports`, `resolveReport` | `createReport`, `listReports`, `resolveReport` |
   | `adminUsers`, `suspendUser`, `stuckHandoffs` | `listUsersAdmin`, `suspendUser` (also disables the Cognito user), `listStuckDeliveries` |
   | `listListings(q, category, area)`, `listNeeds(...)` | model `list()` with a `filter`, or filter in the browser (the lists are small) |
5. **Photos.** Upload with `uploadData` to `listings/{identityId}/{uuid}.jpg`, then call `analyzeListingPhoto`, which moderates, tags or deletes, and drafts in one call. Display photos with `getUrl` (presigned, 15 minutes).
6. **Chat in real time.** Add an AppSync subscription for new messages on a request (a custom subscription on `sendRequestMessage`, filtered by `requestId`, with a participant check in the Lambda). Until then, poll `listRequestMessages` every 5 s; it already works.
7. **Map.** Set `VITE_LOCATION_API_KEY`; `RouteMap` switches to MapLibre on Amazon Location tiles automatically.
8. **Contract tests.** Run the existing `tests/integration.test.ts` journey against the adapter (pointed at a sandbox) in CI, so local and AWS behaviour can't drift.

## Stage 2: Deploy a sandbox and harden it (1–2 days)

```bash
npx ampx sandbox --profile sevasetu      # per-developer stack in ap-south-1, writes amplify_outputs.json
VITE_RUNTIME_MODE=aws npm run dev        # the real app against the sandbox
```

Work through the "only AWS can prove" list from LOCAL_TESTING.md:

- [ ] Sign up and confirm by email; new user lands in the `donor` group (post-confirmation trigger).
- [ ] As a donor, writing a model directly from the browser console (e.g. `client.models.Listing.create`) is **denied**; only the custom mutations work.
- [ ] Upload `selfie.jpg`-style photos: Rekognition blocks them and the S3 object is deleted. A safe photo gets the `sevasetu-moderation=passed` tag; `createListingSecure` refuses untagged keys.
- [ ] Two browsers claim the same pickup: one succeeds, one gets the conflict error (DynamoDB conditional write).
- [ ] Claim a pickup with `PICKUP_TIMEOUT_MINUTES=2` set on `secure-api`: an EventBridge schedule appears, fires, and the request returns to the feed (check CloudWatch logs of `pickup-timeout`).
- [ ] Last-seat race on a 1-seat session: exactly one booking.
- [ ] Pooled route returns `source: "amazon-location"`.
- [ ] `/verify/:id` works signed out (API key auth) and returns only three fields.
- [ ] CloudWatch: no `AccessDenied` in any Lambda log. Fix IAM gaps as found.

Expect a handful of fixes here: this code has never run against real services.

## Stage 3: Seed data and the first admin (½ day)

1. **Seed script** (to write): `scripts/seed-aws.ts`, reusing `shared/seedData.ts`, creating the demo organisations, needs, listings and sessions through an admin-authorised data client. Mark everything `isDemo: true` so the Impact page's **Live activity only** toggle keeps working.
2. **Bootstrap the admin.** Nobody can self-assign admin, by design. Sign up normally, then:
   ```bash
   aws cognito-idp admin-add-user-to-group --profile sevasetu --region ap-south-1 \
     --user-pool-id <from amplify_outputs.json> --username <admin email> --group-name admin
   ```
3. Demo personas: create one real account per role (donor, volunteer, approved org, pending org). The demo switcher is disabled in AWS mode.

## Stage 4: Production hosting (½ day)

1. In the Amplify console, **create app → connect GitHub** `m0bW/Donation_Project`, branch `main`, region ap-south-1. The repo's `amplify.yml` deploys the backend (`ampx pipeline-deploy`) and then builds the frontend.
2. Environment variables on the branch: `VITE_RUNTIME_MODE=aws`, `VITE_LOCATION_API_KEY`, `VITE_AWS_REGION=ap-south-1`. Secret: `CUSTODY_SECRET`.
3. Optionally add a custom domain (Amplify provides HTTPS); add it to the Location API key's allowed referrers.
4. Run Stage 3 against the production stack. Rehearse the 3-minute demo script on the live URL.

## Stage 2b: Email notifications with SES (optional, ½ day)

In-app notifications are stored in the `Notification` model by `notifyUsers()` in `amplify/functions/secure-api/usability.ts`. To also email them:

1. Verify a sending domain in **SES (ap-south-1)** and request production access (new accounts are in the sandbox and can only email verified addresses).
2. Grant `secure-api` `ses:SendEmail` on that identity in `amplify/backend.ts`, and pass the sender address as an environment variable.
3. In `notifyUsers()`, after creating each notification, send a short email for the important kinds only (`reserved`, `offer_received`, `claimed`, `delivered`, `cancelled`, `org_reviewed`), never for chat messages. Add an "email me" switch on the account page and respect it.
4. Add an unsubscribe link and a bounce/complaint SNS topic before sending to real users.

## Stage 5: Operate

- **Monitoring:** CloudWatch alarms on Lambda errors and throttles for `secure-api`, `ai-assist` and `pickup-timeout`; an AppSync 5xx alarm. Log retention 14 days.
- **Cost:** Budgets alert from Stage 0. Main variable costs are Bedrock tokens (one short call per photo, need kit or match) and Rekognition images (three calls per photo). Both scale with usage only; check current pricing in the console.
- **Safety:** CUSTODY_SECRET rotation only when no request is `accepted` or `picked_up`. Admin group membership reviewed weekly.
- **Data:** enable DynamoDB point-in-time recovery on `Request`, `Listing`, `NeedItem` and `VolunteerProfile`.

## Teardown

```bash
npx ampx sandbox delete --profile sevasetu          # each developer sandbox
```

In the console: delete the Amplify app (removes the branch stacks), then check for **retained** resources and delete them by hand: the S3 media bucket, DynamoDB tables if retention was enabled, CloudWatch log groups, any leftover `pickup-*` EventBridge schedules, the Location API key, and the Budget if no longer needed.

## Risks and mitigations

| Risk | Mitigation |
|---|---|
| Lambdas fail on first contact with real services (IAM, data shapes) | Stage 2 checklist plus CloudWatch; budget 1–2 days for fixes |
| Nova Lite not enabled in ap-south-1 | All AI paths already fall back (manual form, nearest-first). Enable access early in Stage 0 |
| Token groups stale after role change | Forced token refresh after `assignSelfRoles` / `updateVolunteerProfile` |
| Chat not real-time on AWS until the subscription lands | 5-second polling as an interim |
| Demo data mixed with real data | `isDemo` flags plus the Impact page toggle; never seed production after launch |

## Timeline

| Stage | Effort | Can run in parallel with |
|---|---|---|
| 0 Prerequisites | ½ day | Stage 1 |
| 1 AWS-mode client | 3–4 days | Stage 0 |
| 2 Sandbox + hardening | 1–2 days | — |
| 3 Seed + admin | ½ day | — |
| 4 Hosting | ½ day | — |
| **Total** | **≈ 6–8 working days** | |
