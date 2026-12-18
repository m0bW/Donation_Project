# Cape of Care deployment guide (AWS, ap-south-1)

There are two ways to put Cape of Care on AWS. They are not either-or: Path A gets a working, judgeable app online in an afternoon, and Path B is where the project goes after the hackathon.

| | Path A: one server | Path B: full serverless (Amplify Gen 2) |
|---|---|---|
| What runs | The tested Express app plus the built website on one EC2 instance | Cognito, AppSync, DynamoDB, 3 Lambdas, S3, EventBridge, Amplify Hosting |
| AWS services used | EC2, IAM role, Bedrock (Nova Lite), Rekognition, Amazon Location Service, plus Cedar (AWS open source) running in the app | All of Path A's AI services, plus the serverless stack |
| Work left | None in code. About 2 hours of setup | The AWS-mode client (3 to 4 days), then sandbox fixes |
| Data | JSON file on the instance disk (back it up) | DynamoDB |
| Good for | Hackathon demo and video, a pilot with a few homes | Real launch |

Never deploy with real people's data while `CAPEOFCARE_DEMO_MODE=true`.

## Where things stand

| Layer | State |
|---|---|
| Frontend (React + Vite) | Built, responsive, English, Telugu and Hindi. Talks to the Express API (Path A). |
| Express API (`local-server/`) | Complete for Flows 1 to 9, the usability features and the trust checks. 70 automated tests. Can call real Bedrock, Rekognition and Amazon Location with two flags, and serves the built site with `SERVE_WEB=true`. |
| Trust rules | Written in Cedar (`shared/policies/capeofcare.cedar`) and enforced by the Express API with `@cedar-policy/cedar-wasm`. The Amplify Lambdas enforce the same rules in code (see "Trust on AWS" below). |
| AWS backend (`amplify/`) | Complete for Flows 1 to 9, usability and the trust fields. Typechecks. **Never deployed.** |
| AWS-mode client | **Missing.** Needed only for Path B. |
| Email | Not built. Email codes and notifications are in-app only; see Path B, Stage 2b (SES). |

## Path A: one EC2 server (about 2 hours)

### A1. Prepare the account (15 minutes)

1. **Budget first.** AWS Budgets, monthly budget of about US$15, email alerts at 50, 80 and 100 per cent.
2. **Bedrock model access.** Bedrock console, region **ap-south-1** (Mumbai), Model access: enable **Amazon Nova Lite**. Check that the inference profile `apac.amazon.nova-lite-v1:0` is listed.
3. **Location API key** (optional, for the live map and real driving routes). Amazon Location console, ap-south-1, API keys, create one allowing Maps and Routes. Restrict it to your domain once you have one.

### A2. IAM role for the instance (10 minutes)

Create a role for EC2 named `capeofcare-app` with this inline policy. The instance gets short-lived credentials from the role, so no access keys are stored on the server.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": ["bedrock:InvokeModel", "bedrock:Converse"], "Resource": "*" },
    { "Effect": "Allow", "Action": ["rekognition:DetectModerationLabels", "rekognition:DetectFaces", "rekognition:DetectText"], "Resource": "*" },
    { "Effect": "Allow", "Action": ["geo-routes:CalculateRoutes"], "Resource": "*" },
    { "Effect": "Allow", "Action": ["geo:BatchUpdateDevicePosition", "geo:GetDevicePositionHistory"], "Resource": "arn:aws:geo:ap-south-1:<account-id>:tracker/capeofcare-trips" },
    { "Effect": "Allow", "Action": ["geo-places:Geocode"], "Resource": "*" }
  ]
}
```

**Live delivery tracking.** Create the tracker once:

```bash
aws location create-tracker --tracker-name capeofcare-trips --position-filtering DistanceBased --region ap-south-1
```

`DistanceBased` filtering drops points that moved less than 30 m, so a parked phone costs almost nothing.

Narrow the Bedrock resource to the Nova Lite model and inference profile ARNs when you have them.

### A3. Launch the instance (15 minutes)

- EC2, ap-south-1, **Ubuntu 24.04**, `t3.small` (2 GB RAM is needed for `npm run build`), 20 GB gp3 disk.
- IAM instance profile: `capeofcare-app`.
- Security group: inbound 22 from **your IP only**, 80 and 443 from anywhere. Do not open 8787.
- Allocate an Elastic IP and attach it, so the address survives restarts.

### A4. Install and build (30 minutes)

```bash
sudo apt-get update && sudo apt-get install -y git curl
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs
git clone https://github.com/m0bW/Donation_Project.git capeofcare && cd capeofcare
npm install            # not npm ci (see README)
npm run build
npm test               # optional: 89 tests, about 40 seconds
```

Create `.env` in the project folder (never commit it):

```bash
NODE_ENV=production
SERVE_WEB=true
LOCAL_API_PORT=8787
LOCAL_SESSION_SECRET=<openssl rand -hex 32>
CUSTODY_SECRET=<openssl rand -hex 32, never change while pickups are in progress>
AWS_REGION=ap-south-1
BEDROCK_MODEL_ID=apac.amazon.nova-lite-v1:0
LOCAL_USE_AWS_AI=true          # Rekognition photo checks + Bedrock drafts, kits and match ranking
LOCAL_USE_AWS_ROUTES=true      # Amazon Location routes for pooled pickups and live arrival times
LOCAL_USE_AWS_TRACKING=true    # live trips stored in the Amazon Location tracker; address pins from Places
LOCATION_TRACKER_NAME=capeofcare-trips
LOCATION_API_KEY=<optional>
VITE_LOCATION_API_KEY=<optional, needs a rebuild: npm run build>
PICKUP_TIMEOUT_MINUTES=180
CAPEOFCARE_DEMO_MODE=true        # hackathon demo with sample data only; false for real users
```

`CAPEOFCARE_DEMO_MODE=true` keeps the "View as a demo person" switcher and shows email codes on screen, which judges need because there is no email sender yet. It also lets anyone act as the admin, so it is for sample data only.

### A5. Keep it running (10 minutes)

`/etc/systemd/system/capeofcare.service`:

```ini
[Unit]
Description=Cape of Care
After=network.target

[Service]
WorkingDirectory=/home/ubuntu/capeofcare
ExecStart=/usr/bin/npm start
Restart=always
User=ubuntu

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now capeofcare
curl -s localhost:8787/api/health      # {"ok":true,...}
journalctl -u capeofcare -f              # logs; first line shows ai=bedrock when Bedrock is on
```

### A6. HTTPS with Caddy (15 minutes)

Phones need HTTPS for the camera and for the browser not to warn. With no domain, `<elastic-ip-with-dashes>.sslip.io` resolves to your IP and Caddy gets a free certificate for it.

```bash
sudo apt-get install -y caddy
echo '13-235-10-20.sslip.io {
  reverse_proxy localhost:8787
  encode gzip
}' | sudo tee /etc/caddy/Caddyfile
sudo systemctl restart caddy
```

Replace `13-235-10-20` with your Elastic IP, using dashes. Open `https://13-235-10-20.sslip.io`.

### A7. Check it, then back up

1. Work through [AWS_TEST_CHECKLIST.md](AWS_TEST_CHECKLIST.md). Sections 1 to 9 should all pass. Section 10 proves AWS is really being called.
2. Reset sample data at any time: Admin, **Reset demo data**.
3. Data lives in `local-server/.data/db.json` and uploads in `local-server/.data/media/`. Back up with a nightly cron `tar` to S3, or take an EBS snapshot before the demo.
4. Updating: `git pull && npm install && npm run build && sudo systemctl restart capeofcare`.

### A8. Costs and teardown

A `t3.small` is roughly US$0.02 an hour (check current pricing). Bedrock and Rekognition charge per call: one short Bedrock call per photo draft, need kit or match, and three Rekognition calls per photo. For a demo week, expect a few dollars.

Teardown: terminate the instance, **release the Elastic IP** (unattached IPs are billed), delete the security group, the IAM role and the Location API key.

## Trust on AWS

| Rule (Cedar policy id) | Path A (Express) | Path B (Amplify) |
|---|---|---|
| `email-not-verified`: confirm email before giving, collecting or posting | 6-digit code, hashed, 30 minutes, 5 tries | Cognito `confirmSignUp` does this before any sign-in |
| `id-not-checked`: a home saw the volunteer's photo ID before their first pickup | Cedar | Checked in `acceptDeliveryRequestLambda` |
| `new-volunteer-limit`: one pickup at a time until 2 deliveries or 4 confirmed hours | Cedar | Not yet; add to the Lambda |
| `volunteer-id-not-seen`: approving a volunteer needs the "I saw their ID" box | Cedar | Checked in `reviewVolunteerApprovalLambda` |
| `home-checks-incomplete`: certificate, registration number and phone all checked | Cedar | Checked in `reviewOrganisation` |
| `no-self-approval`, `account-suspended` | Cedar | Checked in Lambdas and Cognito disable |

Registration certificates are private: S3 path `certificates/{identity}/`, readable only by the uploader and admins. A home's phone number and certificate key live in the admin-only `OrganisationPrivate` model and never reach the public.

**Next step after the hackathon:** load the same `capeofcare.cedar` file into **Amazon Verified Permissions** and call `IsAuthorized` from the Lambdas, so one policy file governs both paths.

**Live delivery tracking on AWS.**

- **Path A.**
  - Positions go to the Amazon Location tracker (`capeofcare-trips`).
  - Arrival times come from Amazon Location Routes, asked at most once a minute per trip.
  - "Find from address" uses Places Geocode.
  - The rules (phases, warnings, who sees what) are the same Cedar file as locally.
  - Location sharing needs HTTPS, which Caddy gives you (A6).
- **Path B.** `amplify/backend.ts` adds:
  - a `live-tracking` stack with the tracker;
  - a geofence collection (`capeofcare-stops`) whose ENTER events reach the `trip-events` Lambda through EventBridge;
  - a `trip-watchdog` Lambda that runs every minute;
  - an AppSync `onTripSignal` subscription. A signal carries no position: a client that hears it re-reads `getTrip`, which applies the visibility rules.
- **Handoff photos** go to S3 under `handoffs/` (Path B) or the local media folder (Path A). They are checked by Rekognition before they are kept.

## Path B: full serverless with Amplify Gen 2 (6 to 8 working days)

The critical path is: **AWS-mode client, then sandbox deploy and fixes, then seed and admin, then hosting.**

### Stage 0: Prerequisites (½ day, one person)

1. **AWS account and budget guardrail.** Create an AWS Budgets monthly budget (for example US$20) with email alerts at 50 %, 80 % and 100 % before creating anything else. The architecture has no always-on compute (no EC2, RDS, NAT or App Runner); everything is pay-per-request.
2. **IAM user or SSO profile** for deploying, with `AmplifyBackendDeployFullAccess`. Run `aws configure sso` (or `aws configure --profile capeofcare`) and confirm with `aws sts get-caller-identity --profile capeofcare`.
3. **Bedrock model access.** In the Bedrock console for **ap-south-1**, enable **Amazon Nova Lite** and confirm the cross-region inference profile `apac.amazon.nova-lite-v1:0` is listed. Without this, Flows 2–4 fall back to manual forms and distance ordering (they still work, just without AI).
4. **Amazon Location Service v2 API key** (ap-south-1) allowing Maps (`GetStyleDescriptor`, tiles) and Routes (`CalculateRoutes`), restricted to the app's domain(s). Used as `VITE_LOCATION_API_KEY`.
5. **Node 20+**, `npm install` (not `npm ci`; see README).
6. **Secrets**: generate `CUSTODY_SECRET` (32+ random bytes). It derives the 6-digit custody codes, so it must never change while requests are in flight. Store it as an Amplify secret: `npx ampx sandbox secret set CUSTODY_SECRET`.

### Stage 1: Build the AWS-mode client (3–4 days, 1–2 people; the critical path)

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
   | `acceptDeliveryRequest(id, consent)` | `acceptDeliveryRequest` with `locationConsent` |
   | `sendLocation`, `getTrip`, `getTrail` | `updateTripLocation`, `getTrip`, `getTripTrail` |
   | live `trip` events (SSE) | subscribe to `onTripSignal(requestId)`, then call `getTrip` |
   | `uploadHandoffPhoto` | `uploadData` to `handoffs/{identityId}/…`, then `attachHandoffPhoto` |
   | `verifyPickupCode`, `verifyDeliveryCode` (with position) | the same mutations with `lat`, `lng`, `accuracy` |
   | `adminLive`, `resolveTripFlag` | `listLiveTrips`, `resolveTripFlag` |
   | `geocode`, `setMyPin`, `setOrgPin` | `geocodeAddress`, `setMyPin`, `setOrganisationPin` |
   | `simulateTrip` | none (demo only; not deployed on Path B) |
5. **Photos.** Upload with `uploadData` to `listings/{identityId}/{uuid}.jpg`, then call `analyzeListingPhoto`, which moderates, tags or deletes, and drafts in one call. Display photos with `getUrl` (presigned, 15 minutes).
6. **Chat in real time.** Add an AppSync subscription for new messages on a request (a custom subscription on `sendRequestMessage`, filtered by `requestId`, with a participant check in the Lambda). Until then, poll `listRequestMessages` every 5 s; it already works.
7. **Map.** Set `VITE_LOCATION_API_KEY`; `RouteMap` switches to MapLibre on Amazon Location tiles automatically.
8. **Contract tests.** Run the existing `tests/integration.test.ts` journey against the adapter (pointed at a sandbox) in CI, so local and AWS behaviour can't drift.

### Stage 2: Deploy a sandbox and harden it (1–2 days)

```bash
npx ampx sandbox --profile capeofcare      # per-developer stack in ap-south-1, writes amplify_outputs.json
VITE_RUNTIME_MODE=aws npm run dev        # the real app against the sandbox
```

Work through the "only AWS can prove" list from LOCAL_TESTING.md:

- [ ] Sign up and confirm by email; new user lands in the `donor` group (post-confirmation trigger).
- [ ] As a donor, writing a model directly from the browser console (e.g. `client.models.Listing.create`) is **denied**; only the custom mutations work.
- [ ] Upload `selfie.jpg`-style photos: Rekognition blocks them and the S3 object is deleted. A safe photo gets the `capeofcare-moderation=passed` tag; `createListingSecure` refuses untagged keys.
- [ ] Two browsers claim the same pickup: one succeeds, one gets the conflict error (DynamoDB conditional write).
- [ ] Claim a pickup with `PICKUP_TIMEOUT_MINUTES=2` set on `secure-api`: an EventBridge schedule appears, fires, and the request returns to the feed (check CloudWatch logs of `pickup-timeout`).
- [ ] Last-seat race on a 1-seat session: exactly one booking.
- [ ] Pooled route returns `source: "amazon-location"`.
- [ ] `/verify/:id` works signed out (API key auth) and returns only three fields.
- [ ] CloudWatch: no `AccessDenied` in any Lambda log. Fix IAM gaps as found.

Expect a handful of fixes here: this code has never run against real services.

### Stage 3: Seed data and the first admin (½ day)

1. **Seed script** (to write): `scripts/seed-aws.ts`, reusing `shared/seedData.ts`, creating the demo organisations, needs, listings and sessions through an admin-authorised data client. Mark everything `isDemo: true` so the Impact page's **Live activity only** toggle keeps working.
2. **Bootstrap the admin.** Nobody can self-assign admin, by design. Sign up normally, then:
   ```bash
   aws cognito-idp admin-add-user-to-group --profile capeofcare --region ap-south-1 \
     --user-pool-id <from amplify_outputs.json> --username <admin email> --group-name admin
   ```
3. Demo personas: create one real account per role (donor, volunteer, approved org, pending org). The demo switcher is disabled in AWS mode.

### Stage 4: Production hosting (½ day)

1. In the Amplify console, **create app → connect GitHub** `m0bW/Donation_Project`, branch `main`, region ap-south-1. The repo's `amplify.yml` deploys the backend (`ampx pipeline-deploy`) and then builds the frontend.
2. Environment variables on the branch: `VITE_RUNTIME_MODE=aws`, `VITE_LOCATION_API_KEY`, `VITE_AWS_REGION=ap-south-1`. Secret: `CUSTODY_SECRET`.
3. Optionally add a custom domain (Amplify provides HTTPS); add it to the Location API key's allowed referrers.
4. Run Stage 3 against the production stack. Rehearse the 3-minute demo script on the live URL.

### Stage 2b: Email notifications with SES (optional, ½ day)

In-app notifications are stored in the `Notification` model by `notifyUsers()` in `amplify/functions/secure-api/usability.ts`. To also email them:

1. Verify a sending domain in **SES (ap-south-1)** and request production access (new accounts are in the sandbox and can only email verified addresses).
2. Grant `secure-api` `ses:SendEmail` on that identity in `amplify/backend.ts`, and pass the sender address as an environment variable.
3. In `notifyUsers()`, after creating each notification, send a short email for the important kinds only (`reserved`, `offer_received`, `claimed`, `delivered`, `cancelled`, `org_reviewed`), never for chat messages. Add an "email me" switch on the account page and respect it.
4. Add an unsubscribe link and a bounce/complaint SNS topic before sending to real users.

### Stage 5: Operate

- **Monitoring:** CloudWatch alarms on Lambda errors and throttles for `secure-api`, `ai-assist` and `pickup-timeout`; an AppSync 5xx alarm. Log retention 14 days.
- **Cost:** Budgets alert from Stage 0. Main variable costs are Bedrock tokens (one short call per photo, need kit or match) and Rekognition images (three calls per photo). Both scale with usage only; check current pricing in the console.
- **Safety:** CUSTODY_SECRET rotation only when no request is `accepted` or `picked_up`. Admin group membership reviewed weekly.
- **Data:** enable DynamoDB point-in-time recovery on `Request`, `Listing`, `NeedItem` and `VolunteerProfile`.

### Teardown (Path B)

```bash
npx ampx sandbox delete --profile capeofcare          # each developer sandbox
```

In the console: delete the Amplify app (removes the branch stacks), then check for **retained** resources and delete them by hand: the S3 media bucket, DynamoDB tables if retention was enabled, CloudWatch log groups, any leftover `pickup-*` EventBridge schedules, the Location API key, and the Budget if no longer needed.

### Risks and mitigations (Path B)

| Risk | Mitigation |
|---|---|
| Lambdas fail on first contact with real services (IAM, data shapes) | Stage 2 checklist plus CloudWatch; budget 1–2 days for fixes |
| Nova Lite not enabled in ap-south-1 | All AI paths already fall back (manual form, nearest-first). Enable access early in Stage 0 |
| Token groups stale after role change | Forced token refresh after `assignSelfRoles` / `updateVolunteerProfile` |
| Chat not real-time on AWS until the subscription lands | 5-second polling as an interim |
| Demo data mixed with real data | `isDemo` flags plus the Impact page toggle; never seed production after launch |

### Timeline (Path B)

| Stage | Effort | Can run in parallel with |
|---|---|---|
| 0 Prerequisites | ½ day | Stage 1 |
| 1 AWS-mode client | 3–4 days | Stage 0 |
| 2 Sandbox + hardening | 1–2 days | — |
| 3 Seed + admin | ½ day | — |
| 4 Hosting | ½ day | — |
| **Total** | **≈ 6–8 working days** | |
