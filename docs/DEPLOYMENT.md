# Cape of Care deployment guide (AWS Amplify Gen 2, ap-south-1)

This guide puts Cape of Care on AWS as a fully serverless app with Amplify Gen 2. It is the only supported way to deploy it. Follow the parts in order; each step says what to do, where, and how to check it worked.

## Read this first

### What you are deploying

| Piece | AWS service | Defined in |
|---|---|---|
| Sign-up, sign-in, email confirmation, roles | Amazon Cognito (user pool with groups `admin`, `donor`, `volunteer`, `organisation`) | `amplify/auth/` |
| API and data | AWS AppSync (GraphQL) and Amazon DynamoDB (17 tables) | `amplify/data/resource.ts` |
| Server rules | AWS Lambda: `secure-api` (every protected write and read), `ai-assist` (photo checks and drafts), `pickup-timeout`, `trip-events`, `trip-watchdog` | `amplify/functions/` |
| Photos, certificates, handoff photos | Amazon S3 (private bucket) | `amplify/storage/resource.ts` |
| Photo safety and item drafts | Amazon Rekognition, Amazon Bedrock (Nova Lite) | `ai-assist`, `secure-api` |
| Pickup deadlines | Amazon EventBridge Scheduler (one-shot schedules) | `amplify/backend.ts` |
| Live delivery tracking | Amazon Location Service: tracker, geofences, routes, places; EventBridge rule; AppSync subscription | `amplify/backend.ts` |
| Website | AWS Amplify Hosting (builds from GitHub, HTTPS included) | `amplify.yml` |
| Who-may-do-what rules | The same rules as `shared/policies/capeofcare.cedar`, enforced in the Lambdas | `amplify/functions/secure-api/` |

Nothing runs all the time: there is no server, database instance or NAT gateway. You pay per request, per stored item and per build minute.

### Where things stand

| Layer | State |
|---|---|
| Backend (`amplify/`) | Live since 19 December 2026. The AI drafts and voice posting are deployed too, but need AWS's paid plan. |
| Website (React) | Finished. One codebase, two backends: built normally it talks to the local Express server; built with `VITE_RUNTIME_MODE=aws` it talks to Cognito, AppSync and S3 (Part 4). `amplify.yml` already builds it that way. |
| AWS-mode client | Live, together with a demo that runs in the visitor's browser (Part 4.6). |
| Backend gaps | Fixed in code (Part 3): signed-out reads, the new-volunteer limit, photo links and the richer views the pages need. |
| Email | Cognito sends sign-up and password-reset codes. Amazon SES sends urgent-need alerts (Part 2.6). |

### How long it takes

| Part | Effort |
|---|---|
| 1–2 Accounts, tools, services | ½ day |
| 3–4 Read what the code already does | 15 minutes |
| 5–6 Sandbox deploy and fixes | ½–1 day |
| 7–9 Hosting, domain, admin and data | ½ day |
| 10–11 Live tracking checks and full test | ½ day |
| **Total** | **About 2–3 working days** |

---

## Part 1. Accounts and tools (½ day)

### 1.1 AWS account and a spending limit

1. Sign in to the AWS console as the root user once, turn on MFA for root (top right, your name, **Security credentials**, **Assign MFA device**), and do not use root again.
2. Open **Billing and Cost Management → Budgets → Create budget → Monthly cost budget**.
   - Amount: US$20.
   - Alerts at 50 %, 80 % and 100 % to your email.
3. Open **Billing → Billing preferences** and turn on **Receive Free Tier usage alerts**.

Check: the budget shows on the Budgets page with three alerts.

### 1.2 A deploy user (IAM Identity Center)

Amplify recommends Identity Center (SSO) instead of long-lived access keys.

1. Switch the console region to **Asia Pacific (Mumbai) ap-south-1** (top right).
2. Open **IAM Identity Center → Enable**.
3. **Users → Add user**: your name and email. Accept the invite email and set a password and MFA.
4. **Permission sets → Create permission set → Predefined → AdministratorAccess**. (Amplify's own `AmplifyBackendDeployFullAccess` is enough for deploys, but you will also need the Cognito, Location, CloudWatch and DynamoDB consoles while setting up. Tighten this after launch.)
5. **AWS accounts →** tick your account **→ Assign users or groups →** your user **→** the permission set.
6. Copy the **AWS access portal URL** from the Identity Center dashboard.

### 1.3 Tools on your computer

Install:

- **Node.js 22 LTS** (20 also works). Check: `node -v`.
- **Git**. Check: `git --version`.
- **AWS CLI v2**. Check: `aws --version`.

Then connect the CLI to your deploy user:

```powershell
aws configure sso --profile capeofcare
```

Answer the prompts:

| Prompt | Answer |
|---|---|
| SSO session name | `capeofcare` |
| SSO start URL | the access portal URL from 1.2 |
| SSO region | `ap-south-1` |
| Registration scopes | press Enter |
| Account and role | pick your account and `AdministratorAccess` |
| Default client region | `ap-south-1` |
| Output format | `json` |

Check:

```powershell
aws sts get-caller-identity --profile capeofcare
```

It prints your account id. When the login expires (every few hours), run `aws sso login --profile capeofcare`.

### 1.4 The project

```powershell
git clone https://github.com/m0bW/Donation_Project.git
cd Donation_Project
npm install
npx ampx --version
```

Use `npm install`, not `npm ci` (see README). `npx ampx --version` should print a version; that is the Amplify Gen 2 CLI.

### 1.5 One-time CDK bootstrap

Amplify deploys with AWS CDK, which needs a bootstrap stack once per account and region:

```powershell
npx cdk bootstrap aws://<account-id>/ap-south-1 --profile capeofcare
```

If you skip this, the first `npx ampx sandbox` prints a link to do the same thing in the console.

---

## Part 2. Turn on the AWS services the app calls (30 minutes)

Do these in region **ap-south-1**.

### 2.1 Bedrock: Amazon Nova Lite

1. Open **Amazon Bedrock → Model access** (left menu, at the bottom).
2. **Modify model access**, tick **Amazon → Nova Lite**, **Next**, **Submit**.
3. Open **Cross-region inference** and check that `apac.amazon.nova-lite-v1:0` is listed.

Check: Nova Lite shows **Access granted**. Without it the app still works, but item drafts, need kits and match reasons fall back to manual forms and nearest-first order.

### 2.2 Rekognition

Nothing to turn on. It is called by the Lambdas with their own permissions.

### 2.3 Amazon Location: a map key for the browser

The backend creates its own tracker and geofence collection (Part 5). The browser only needs an API key to draw map tiles.

1. Open **Amazon Location Service → API keys → Create API key**.
2. Name: `capeofcare-web`.
3. Resources: **Maps** (all styles) and **Places** are not needed in the browser; tick **Maps** only. (The backend calls Places and Routes itself.)
4. Actions: `geo-maps:GetStaticMap`, `geo-maps:GetTile` (the console's Maps preset).
5. Referrers: leave empty for now; you add your website address in Part 8.
6. Expiry: none, or one year.
7. Copy the key value. This is `VITE_LOCATION_API_KEY`.

Without a key, maps show as a simple drawn diagram instead of real tiles. Everything else works.

For automatic deploys from GitHub, save the key as the repository variable `LOCATION_API_KEY`. The key is visible in the website's code, so limit it to your website's address (step 5).

### 2.4 Cognito email limit (read, nothing to do yet)

A new user pool sends emails through Cognito's built-in sender, which allows **about 50 emails a day**. That is fine for testing and a small pilot. Before real launch, switch the user pool to Amazon SES (Part 12).

### 2.5 Amazon Transcribe (voice need posting)

Nothing to turn on. The `ai-assist` Lambda starts the jobs with its own permissions. Telugu (`te-IN`), Hindi (`hi-IN`) and Indian English (`en-IN`) are supported for batch jobs in ap-south-1; check **Amazon Transcribe → Create job → Language** if a job fails with an unsupported-language error.

### 2.6 Amazon SES: the sender for urgent-need emails (optional)

When a home posts an **Urgent** need, or raises a posted need to Urgent, nearby delivery volunteers always get an in-app alert. Volunteers who tick **Email me when a home near me posts an urgent need** also get an email, but only if you set a sender. Skip this step and everything else still works.

1. **Amazon SES → Identities → Create identity → Email address.** Enter the address the emails should come from (for example a Gmail you own). Open the link AWS sends to it. Wait until the status is **Verified**.
2. **Sandbox limit:** a new SES account can only send **to** verified addresses too. For testing, verify the volunteer test account's email the same way. For real users, **SES → Account dashboard → Request production access** (AWS usually answers within a day).
3. Tell the backend the sender and your site address. Both are read when the backend is built:
   - Sandbox (Part 5), in the same terminal before `npx ampx sandbox`:

     ```powershell
     $env:ALERT_FROM_EMAIL = 'you@example.com'
     $env:PUBLIC_SITE_URL = 'http://localhost:5173'
     ```

   - Automatic deploys from GitHub: save the address as the repository **secret** `ALERT_FROM_EMAIL`, so it never shows in the public logs.
   - Production (Part 7.2): add `ALERT_FROM_EMAIL` and `PUBLIC_SITE_URL` (your `https://main.<id>.amplifyapp.com` or custom domain) as Amplify environment variables.

Check: after a deploy, **Lambda → secure-api → Configuration → Environment variables** shows `ALERT_FROM_EMAIL`.

---

## Part 3. Backend changes for AWS (done, read only)

These were gaps between the backend and what the website needs. They are now in the code; this part says what changed so you know what to check in Part 6.

### 3.1 Signed-out visitors can read approved homes, needs and items

`amplify/data/resource.ts` gives **Need** and **NeedItem** `allow.publicApiKey().to(['read'])`, and the queries `listOrganisationsView`, `listListingsView`, `getImpactSummary` and `verifyCertificate` accept the public API key. The landing page and `/verify/<id>` therefore work signed out.

This is safe: `listOrganisationsView` returns only approved homes, plus your own when you are signed in, and leaves out the admin's review notes. A home's phone number, certificate and exact pin are in `OrganisationPrivate` and `PlacePin`, which stay admin-only. Listings are served through `listListingsView`, which strips the owner and never returns a private address.

The API key lasts 365 days (`expiresInDays: 365`). Any deploy within that time renews it.

### 3.2 The new-volunteer limit

`acceptDeliveryRequest` (`amplify/functions/secure-api/phase45.ts`) refuses a second active pickup for a volunteer with fewer than 2 completed deliveries and under 4 confirmed hours, the same numbers as the Cedar rule `new-volunteer-limit` in `shared/server/policy.ts`.

### 3.3 Views the pages need

The local server returns joined data (names, photos, the trip) in one call. The Lambdas now do the same, in `amplify/functions/secure-api/views.ts` and the files it is used from:

| Operation | Returns |
|---|---|
| `getMe` (new) | the user with roles merged from Cognito groups, their volunteer profile, their homes and trust summary; or `needsProfile: true` for a brand-new account |
| `listOrganisationsView` | approved homes, plus your own; every home for admins |
| `listListingsView` (new) | listings with 15-minute photo links; `scope: "mine"` for your own |
| `getRequestDetail`, `listMyRequests` | the full delivery view: item, photos, people's names, need, trip and (to those allowed) the pickup address |
| `listSessionsView`, `listVolunteerApprovalsView`, `listSessionBookings` | home names, seats left, your booking, volunteer names and hours |
| `listReportsView`, `listUsersAdmin`, `listStuckDeliveries`, `listOffers`, `listDeliveryFeed` | the names, counts and photos the admin, home and volunteer screens show |

`amplify/backend.ts` lets the secure Lambda read `listings/*` from S3 to make those photo links, and sets the Cognito password rule to "at least 8 characters", the same as the app's forms.

### 3.4 Check

```powershell
npm run typecheck
npx tsc --noEmit -p amplify
npm test
```

All must pass before you deploy.

---

## Part 4. The AWS-mode website (done, read only)

The pages call `api.something(...)` from `src/lib/api.ts`. That file now picks one of two implementations when the site is built:

| File | Used when | Talks to |
|---|---|---|
| `src/lib/api.local.ts` | normal build (`npm run dev`, `npm run build`) | the Express server at `/api/...` |
| `src/lib/api.aws.ts` | `VITE_RUNTIME_MODE=aws` | Cognito, AppSync (GraphQL) and S3 |

Both have the same methods and return the same shapes (`awsApi` is typed as `typeof localApi`, so TypeScript catches any mismatch). The unused one is left out of the bundle: the local build carries no Amplify code.

### 4.1 Start-up

In AWS mode `src/main.tsx` first calls `prepareApi()`, which fetches `/amplify_outputs.json` (the addresses of the user pool, API and bucket) and calls `Amplify.configure`. The file is written by each deploy and is not in git; `amplify.yml` copies it into `public/` before the build (Part 7.1). If it is missing, the browser console says so.

### 4.2 Accounts

| Screen | On AWS |
|---|---|
| Join | `signUp`, then the email-code page. Your name, area, roles and volunteer details are kept in the browser tab until the code is entered |
| Email code | `confirmSignUp`, sign in, then `assignSelfRoles` and `updateMyProfile` save your profile, and the session refreshes so the new groups apply |
| Sign in | `signIn`. An account that never entered its code gets a fresh code and goes to the email-code page |
| Forgot password | Cognito emails a 6-digit code; the page links to **Enter the code** |
| Reset password | asks for the code and the new password, then signs you in |
| Change password | `updatePassword` |
| Sign out | `signOut` |

If an account signs in with no profile yet (for example, it was confirmed on another device), the first load creates one with the email name and Madhapur; the person can change both on the **You** page.

Errors from the Lambdas become the same messages the local app shows: `Forbidden:` and `Unauthorized:` refusals (403, prefix removed), anything ending `not found.` (404), and everything else (400). Cognito errors (wrong code, existing account, wrong password) get plain-language messages.

### 4.3 Photos

Listing, handoff and certificate files upload straight to S3 into the person's own folder (`listings/<identity id>/...`, `handoffs/...`, `certificates/...`). A listing photo is then checked and drafted by `analyzeListingPhoto` in one call; a blocked photo shows the same message as locally. Pages only ever show short-lived links, never S3 keys.

### 4.4 Live updates on the delivery page

Locally the page listens to a server-sent event stream. On AWS it subscribes to `onTripSignal` for that delivery and re-reads the trip (which applies the who-sees-what rules) on each signal, and re-reads the delivery and chat every 4 seconds while the page is open.

### 4.5 Not available on AWS

Demo accounts, the demo drive and **Reset demo data** exist only in the local app and in the hosted demo (4.6). On the real site `health` reports `demo: false`, so those buttons are hidden.

### 4.6 The demo on the hosted site

A signed-out visitor first sees a demo: the same pages, filled with made-up data, with a bar at the top that says so. It is the local server (`local-server/`) running inside the visitor's browser (`src/demo/`), so it never touches the AWS data, and each visitor has a private copy that refreshes after 12 hours. `vite.config.ts` swaps Express and the Node modules for small stand-ins in that build only.

- **Use the real site** in the bar, or any account page such as `/auth`, opens the site that runs on AWS. Anyone signed in to a real account always gets the real site.
- Adding `?demo` to any address opens the demo, which is handy for sharing.
- In the demo the AI's answers are simulated and no emails are sent. The pages say so where it matters.
- The demo's permission rules engine (Cedar, 1.5 MB compressed) is downloaded after the first page has opened. It is published with a `.txt` name, because hosting answers unknown file types with the start page.

### 4.7 Map

Set `VITE_LOCATION_API_KEY` (Part 7.2). `LiveMap` and `RouteMap` switch to Amazon Location tiles automatically.

### 4.8 Voice need posting and urgent alerts (Phase 10)

| Feature | On AWS | In the local app |
|---|---|---|
| **Speak the need** (home's **Post a need**) | The browser records up to 60 seconds and uploads it to `voice/<identity id>/` in S3. `startVoiceTranscription` starts an Amazon Transcribe job in the chosen language; the page asks `getVoiceTranscription` every 2.5 seconds. When the text is ready the Lambda deletes the clip, the transcript file and the job, and the words fill the need sentence. | The browser's own speech recognition writes the words as you speak (Chrome or Edge; it sends the audio to the browser maker). Other browsers show "type the need instead". |
| **Need kit from Telugu or Hindi** | Bedrock is told the sentence may be in English, Telugu or Hindi and answers with English item names. | The offline simulator knows a few common Telugu and Hindi words and digits. |
| **Urgent-need alerts** | `createNeedSecure` with priority **Urgent** (stored as `urgency: high`), or `setNeedPriority` raising a posted need to it, notifies once per need up to 25 delivery volunteers within 10 km of the home (in-app), and emails those who opted in through SES (2.6). An email failure never stops the need from being published. | Same people, same in-app alert. Emails are not sent; the server console prints `[email, not sent in local mode]` instead. |

Only the home's own approved staff can start a transcription, and a job can only be read by the person who started it.

---

## Part 5. First deploy to your own sandbox (1–2 hours)

A sandbox is a private copy of the whole backend in your account, used for development. It is separate from production (Part 7).

### 5.1 Store the custody secret

The 6-digit pickup and delivery codes are derived from `CUSTODY_SECRET`. Generate one:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Store it for the sandbox:

```powershell
npx ampx sandbox secret set CUSTODY_SECRET --profile capeofcare
```

Paste the value when asked. Keep a copy in a password manager. **Never change it while any pickup is in progress**: codes already shown to donors and homes would stop working.

### 5.2 Deploy

```powershell
npx ampx sandbox --profile capeofcare
```

It takes 10–20 minutes the first time and keeps watching your files; leave the window open while you work and press Ctrl+C when done (the stack stays).

What it creates:

- Cognito user pool and identity pool, with the four groups and the post-confirmation trigger.
- AppSync API with 17 models, about 70 custom operations, an API key and the `onTripSignal` subscription.
- 17 DynamoDB tables.
- Five Lambdas: `secure-api`, `ai-assist`, `pickup-timeout`, `trip-events`, `trip-watchdog` (runs every minute).
- A private S3 bucket (its generated name contains `capeofcaremedia`) with folders `listings/`, `voice/`, `handoffs/`, `certificates/`.
- Stack `live-tracking`: tracker `capeofcare-trips`, geofence collection `capeofcare-stops`, tracker-to-geofence link, and an EventBridge rule that sends geofence ENTER events to `trip-events`.
- An IAM role used by EventBridge Scheduler to call `pickup-timeout`.

Check: the command ends with **Deployment completed** and writes `amplify_outputs.json` in the project folder.

If it fails:

| Error mentions | Fix |
|---|---|
| bootstrap, `CDKToolkit` | Run step 1.5 |
| `ExpiredToken`, SSO | `aws sso login --profile capeofcare` |
| `CUSTODY_SECRET` | Step 5.1 for this sandbox |
| a resource name already exists (tracker or geofence collection) | Another sandbox or an older stack in the same account has it. Delete that stack, or rename the resource in `amplify/backend.ts` |
| TypeScript errors | `npm run typecheck` and fix them; the deploy compiles the Lambdas |

### 5.3 Run the website against the sandbox

```powershell
Copy-Item amplify_outputs.json public/
$env:VITE_RUNTIME_MODE = 'aws'; npx vite
```

Open the address Vite prints. Do not run the local API server at the same time. To go back to local mode, close that terminal (or run `Remove-Item Env:VITE_RUNTIME_MODE`) and use `npm run dev` as usual.

Check: open the browser console. There should be no "amplify_outputs.json is missing" error, and the landing page should load (empty until Part 9 adds homes).

---

## Part 6. Test and fix on the sandbox (1–2 days)

The code runs on AWS today, but a new account can still need a fix or two, mostly for permissions. Keep the CloudWatch log groups of the five Lambdas open (**CloudWatch → Log groups**, filter `amplify-`).

Work through this list. After each fix, the running `ampx sandbox` redeploys on save.

**Accounts**
- [ ] Sign up with a real email. The code arrives; confirming signs you in; you are in the `donor` group (**Cognito → User pools → Users →** your user **→ Group memberships**).
- [ ] Wrong password, unconfirmed account and duplicate email show plain messages.
- [ ] **Forgot password** emails a code that resets the password.
- [ ] After the email code, the **You** page shows the name, area and roles you chose on the Join form (not the email name).
- [ ] Signing in to an account that never entered its code sends a new code and opens the email-code page.
- [ ] **Register a home**: the certificate uploads, the home appears as pending, and an admin can open the certificate.
- [ ] Signing out and back in keeps your roles; adding the volunteer role takes effect without signing out.

**Security**
- [ ] In the browser console, `client.models.Listing.create({...})` as a donor is **refused**. Only the custom mutations write.
- [ ] Signed out, the landing page shows homes and needs (Part 3.1), and `/verify/<id>` shows a certificate with only three fields.
- [ ] Choosing roles never offers `admin`.

**Giving**
- [ ] Upload a photo whose name contains `selfie`, or a real photo of a face: refused, and the S3 object is deleted (**S3 →** bucket **→ listings/**).
- [ ] A safe photo gets the tag `capeofcare-moderation=passed` and a draft from Nova Lite.
- [ ] Two browsers reserve the same item at once: one wins, the other is told it is no longer available (DynamoDB conditional write).

**Delivery**
- [ ] Claiming a pickup needs location consent.
- [ ] Two volunteers claim the same pickup at once: exactly one wins.
- [ ] Set `PICKUP_TIMEOUT_MINUTES` to `2` on the `secure-api` Lambda (**Lambda → secure-api → Configuration → Environment variables**), claim a pickup and wait: a schedule named `pickup-<request id>-...` appears in **EventBridge → Schedules**, fires, and the pickup returns to the feed. The next deploy resets the value to 180 (`amplify/backend.ts`).
- [ ] Photos are required before both codes; a face in the photo is refused.
- [ ] Codes work; the need's progress and the Impact page update.

**Live tracking** (needs a phone; see Part 10 for HTTPS)
- [ ] **Amazon Location → Trackers → capeofcare-trips → Devices** shows the request id with positions.
- [ ] **Geofence collections → capeofcare-stops** has `<requestId>.pickup` and `<requestId>.drop` while the trip is active.
- [ ] Walking into the pickup geofence moves the step to "At the pickup" (check `trip-events` logs).
- [ ] Turning location off for 15 minutes creates a lost-signal warning (check `trip-watchdog` logs).
- [ ] The donor stops seeing the position after pickup; the home starts.
- [ ] With the delivery page open on two devices, a position or step change shows on the other within a few seconds (the `onTripSignal` subscription), and chat messages within about 4 seconds.

**Voice and urgent alerts** (Phase 10)
- [ ] As home staff, choose **తెలుగు** or **हिन्दी**, **Speak the need**, say a need, **Stop**. Within about 30 seconds the words appear in the sentence; **Propose items** gives English item names. **Amazon Transcribe → Transcription jobs** shows no leftover job afterwards, and the bucket has nothing left under `voice/` or `voice-transcripts/`.
- [ ] A volunteer near the home with deliveries ticked, and **Email me…** on: publish an **Urgent** need. The home sees "N nearby volunteers were alerted", the volunteer gets the bell notification and, if 2.6 is done and the address is verified, the email.
- [ ] A need marked **Soon** alerts nobody.

**Volunteering**
- [ ] A 1-seat session booked by two people at once: exactly one booking.
- [ ] Confirming hours issues a certificate; the PDF's QR code opens `/verify/<id>`.

**Logs**
- [ ] No `AccessDenied` or `is not authorized to perform` in any Lambda log. For each one, add the missing action in `amplify/backend.ts` with the narrowest resource.

---

## Part 7. Production hosting (2–3 hours)

Production is a separate copy of the backend, built and deployed by Amplify Hosting every time you push to `main`.

**Same AWS account as your sandbox?** Delete the sandbox first (`npx ampx sandbox delete --profile capeofcare`). The tracker `capeofcare-trips` and geofence collection `capeofcare-stops` have fixed names in `amplify/backend.ts`, so only one copy can exist per account and region.

### 7.1 The build file (already set)

`amplify.yml` in the repository already has:

```yaml
frontend:
  phases:
    build:
      commands:
        - cp amplify_outputs.json public/amplify_outputs.json
        - VITE_RUNTIME_MODE=aws npm run build
```

The backend phase (`npx ampx pipeline-deploy`) writes `amplify_outputs.json` before the frontend phase runs, and the frontend build switches the site to AWS mode. Nothing to change; just make sure this file is on `main`.

### 7.2 Create the Amplify app

1. Console, region **ap-south-1**: **AWS Amplify → Create new app → GitHub**.
2. Authorise GitHub, pick repository `m0bW/Donation_Project`, branch `main`.
3. Amplify detects Gen 2 and `amplify.yml`. Leave the build settings as detected.
4. **Service role:** choose **Create and use a new service role**.
5. **Advanced settings:**
   - **Build image / Live package updates:** Node.js version `22`.
   - **Environment variables:**

     | Name | Value |
     |---|---|
     | `VITE_RUNTIME_MODE` | `aws` |
     | `VITE_LOCATION_API_KEY` | the key from 2.3 |
     | `ALERT_FROM_EMAIL` | optional: the SES sender from 2.6 |
     | `PUBLIC_SITE_URL` | optional: the site's address, used in urgent-need emails |
6. **Save and deploy.** Do not wait for it; add the secret now (next step), then redeploy.

### 7.3 The production custody secret

1. **Amplify →** your app **→ Hosting → Secrets → Manage secrets → Add new**.
2. Key `CUSTODY_SECRET`, value: a **new** value generated as in 5.1 (do not reuse the sandbox's). Branch: `main`.
3. Save it in your password manager.
4. **Deployments → Redeploy this version**.

### 7.4 Single-page app routing

React Router handles paths like `/requests/abc`. Without a rewrite, refreshing such a page gives a 404.

**Hosting → Rewrites and redirects → Manage → Add rewrite:**

| Source | Target | Type |
|---|---|---|
| `</^[^.]+$\|\.(?!(css\|gif\|ico\|jpg\|jpeg\|js\|json\|map\|mjs\|png\|svg\|txt\|webmanifest\|webp\|woff\|woff2\|ttf)$)([^.]+$)/>` | `/index.html` | 200 (Rewrite) |

Type it without the backslashes; they are only there for the table.

### 7.5 Watch the first deploy

**Deployments →** the running build. The backend phase takes 15–25 minutes the first time, the frontend 2–3 minutes.

Check:
- Both phases are green.
- The `*.amplifyapp.com` address opens the landing page as a demo (4.6). **Use the real site** opens the AWS version, which is empty until Part 9.
- Refreshing `/needs` works (7.4).

If the backend phase fails, open its log; the fixes are the same as the table in 5.2. If the frontend fails on `amplify_outputs.json`, check 7.1.

### 7.6 Deploy from GitHub Actions instead (how the live site works)

[`ci-cd.yml`](../.github/workflows/ci-cd.yml) tests every pull request. On a push to `main` it also deploys the backend, publishes the website and checks the live site. Use it **or** Amplify's own GitHub connection (7.2), not both, or every push deploys twice. For this way, create the Amplify app without connecting a repository, with a branch named `main`, and do 7.3 and 7.4 as above.

1. **IAM → Identity providers → Add provider → OpenID Connect.** URL `https://token.actions.githubusercontent.com`, audience `sts.amazonaws.com`.
2. **IAM → Roles → Create role → Web identity**, with that provider, your repository and the branch `main`. In the trust policy, check that `sub` names only your repository's `refs/heads/main`.
3. Give the role `AmplifyBackendDeployFullAccess`, plus `amplify:GetApp`, `GetBranch`, `CreateDeployment`, `StartDeployment` and `GetJob` on your app only.
4. In GitHub, **Settings → Secrets and variables → Actions**, add the variables `AWS_DEPLOY_ROLE_ARN` and `AMPLIFY_APP_ID`. Optional: the variables `LOCATION_API_KEY` and `AWS_PAID_PLAN`, and the secret `ALERT_FROM_EMAIL`.

No AWS key is stored in GitHub: each run gets a temporary sign-in.

### 7.7 Production settings to change once

| Where | Setting |
|---|---|
| **DynamoDB → Tables →** `Request`, `Listing`, `NeedItem`, `VolunteerProfile`, `Certificate`, `Organisation` **→ Backups** | Turn on **Point-in-time recovery** |
| **CloudWatch → Log groups →** each `amplify-...` group | Retention: 30 days |
| **Cognito → User pools →** production pool **→ Sign-in experience** | MFA optional; account recovery by email only |

---

## Part 8. Domain and HTTPS (30 minutes, optional)

The `*.amplifyapp.com` address already has HTTPS, which phones need for the camera and location.

To use your own domain:

1. **Amplify → Hosting → Custom domains → Add domain**.
2. If the domain is in Route 53, Amplify sets the records. Otherwise add the CNAME records it shows at your registrar.
3. Wait for **Available** (up to an hour). Amplify issues the certificate.

Then restrict the map key: **Amazon Location → API keys → capeofcare-web → Edit → Referrers**, add `https://<your-domain>/*` and `https://main.<app-id>.amplifyapp.com/*`.

---

## Part 9. First admin and starting data (1–2 hours)

### 9.1 Make yourself admin

Nobody can make themselves admin in the app, by design.

1. Sign up on the production site with your email and confirm it.
2. Find the user pool id: **Cognito → User pools →** the pool whose name contains your app and `main`.
3. Add yourself to `admin`:

   ```powershell
   aws cognito-idp admin-add-user-to-group --profile capeofcare --region ap-south-1 --user-pool-id <pool-id> --username <your-email> --group-name admin
   ```

4. Sign out and in again. The **Admin** tab appears.

### 9.2 Starting data

Choose one:

- **Real data (recommended for launch).** Homes register themselves; you approve them in **Admin → Organisations** after checking the certificate, registration number and phone. Homes post needs; donors list items.
- **Sample data.** Not needed to show the app: the hosted demo (4.6) is already filled, and each visitor has a private copy. Keep made-up records out of the real site.

### 9.3 Accounts for each role

The real site has no demo switcher. To test every flow there, create one real account per role (use email aliases like `you+donor@...` if your provider supports them):

| Account | How |
|---|---|
| Donor | Sign up |
| Home staff | Sign up, choose "I run a home", register the home, approve it as admin |
| Delivery volunteer | Sign up, choose volunteer, ask a home to approve with the "I saw their photo ID" box |
| Admin | 9.1 |

---

## Part 10. Live tracking in production (1 hour)

### 10.1 What runs

- The volunteer's phone sends positions with `updateTripLocation`. The Lambda checks the rules (`shared/geo.ts`) and stores them in the tracker.
- Arriving at a stop: the tracker's geofence ENTER event goes through EventBridge to `trip-events`, which moves the step forward.
- Every minute `trip-watchdog` scans active trips for lost signal, long stops and moving away, and notifies people.
- Viewers get an `onTripSignal` and re-read `getTrip`, which decides what each person may see.

### 10.2 Phone checklist

- Open the site over HTTPS (the Amplify address or your domain).
- Allow location when asked. On iPhone: **Settings → Privacy → Location Services → Safari Websites → While Using**.
- Keep the delivery page open. The page keeps the screen awake while a trip is active; if the screen locks, positions pause. The volunteer is reminded after 5 minutes, and the home and admins are told after 15. The Android app (10.3) keeps sharing with the screen off.

### 10.3 The Android app (background location)

The Android app ([`android/`](../android/), [`capacitor.config.ts`](../capacitor.config.ts)) opens the live site inside a native shell, so a change to the website reaches the app with the next deploy. The shell adds location with the screen off, sharing the certificate PDF, and a page for when the phone is offline. It needs Android 7 or newer.

**You need:** Android Studio (it includes the Java 21 that the build uses) and the Android 35 SDK.

**1. Signing key.** Make it once. Android only accepts an update signed with the same key, so back up the folder and never commit it.

```powershell
mkdir "$HOME\.capeofcare"
keytool -genkeypair -keystore "$HOME\.capeofcare\release.jks" -storetype PKCS12 -alias capeofcare -keyalg RSA -keysize 3072 -validity 10950 -dname "CN=Cape of Care"
```

Then create `signing.properties` in the same folder, with `storeFile=release.jks`, `storePassword=<the password you chose>` and `keyAlias=capeofcare` on three lines.

**2. Build.** For an update, first raise `versionCode` and `versionName` in `android/app/build.gradle`.

```powershell
npm install
npm run app:sync
$env:JAVA_HOME = 'C:\Program Files\Android\Android Studio\jbr'
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
cd android
.\gradlew assembleRelease
```

The signed APK is `android/app/build/outputs/apk/release/app-release.apk`.

**3. Publish.** Upload it to a GitHub release, for example `gh release create v1.0.1 Cape-of-Care-1.0.1.apk`.

To open another address, set `CAPACITOR_SERVER_URL` before `npm run app:sync`, and change the address in `app-shell/index.html`.

---

## Part 11. Full test on production (2–3 hours)

Work through [AWS_TEST_CHECKLIST.md](AWS_TEST_CHECKLIST.md) with the accounts from 9.3. Section 10 there proves each AWS service is really doing the work.

---

## Part 12. Notification emails with SES (optional, ½ day)

In-app notifications already work. To also email them, and to lift Cognito's 50-a-day limit:

1. **Amazon SES → Identities → Create identity → Domain.** Add the DNS records it shows. Wait for **Verified**.
2. **SES → Account dashboard → Request production access.** New accounts can only email verified addresses until AWS approves this (usually a day).
3. Cognito: in `amplify/auth/resource.ts`, set `senders: { email: { fromEmail: 'no-reply@<your-domain>' } }` so Cognito sends through SES.
4. Urgent-need emails already go through SES (2.6). To email other notifications, reuse that set-up (`ALERT_FROM_EMAIL`, `ses:SendEmail` on `secure-api`): in `notifyUsers()` (`amplify/functions/secure-api/usability.ts`), email only the important kinds: `reserved`, `offer_received`, `claimed`, `delivered`, `cancelled`, `org_reviewed`, `trip_alert`. Never email chat messages.
5. Add an "Email me" switch on the account page for those, and an SNS topic for bounces and complaints, before emailing real users at scale.

---

## Part 13. Run it

### Updating

Push to `main`. GitHub Actions (7.6) or Amplify (7.2) rebuilds the backend and the website. Watch the **Actions** tab or **Deployments**; a failed build leaves the previous website live.

For larger changes, test on your sandbox first (`npx ampx sandbox`), or connect a second branch (for example `staging`) in Amplify, which gets its own full backend.

### Monitoring

1. **CloudWatch → Alarms → Create alarm** for each Lambda: metric `Errors` above 5 in 5 minutes, and `Throttles` above 0. Send to an SNS topic that emails you.
2. AppSync: metric `5XXError` above 5 in 5 minutes.
3. Look at **Admin → Stuck deliveries** and **Live deliveries** daily during the pilot.

### Costs to expect

| Item | Pricing basis |
|---|---|
| Amplify Hosting | Per build minute and GB served |
| AppSync, Lambda, DynamoDB on-demand | Per request; free tier covers a pilot |
| Rekognition | About three image calls per listing photo and per handoff photo |
| Bedrock Nova Lite | One short call per draft, need kit or match |
| Amazon Transcribe | Per second of audio, with a 15-second minimum per recording |
| Amazon SES | Per email sent (urgent-need emails only, at most 25 per urgent need) |
| Amazon Location | Per position stored, per geofence check, per route and geocode call |
| `trip-watchdog` | One Lambda run a minute, about 43,000 a month (inside the free tier) |

Check current prices in the console; the budget from 1.1 warns you early.

### Safety

- Change `CUSTODY_SECRET` only when no request is `accepted` or `picked_up` (**Admin → Live deliveries** is empty).
- Review the `admin` group monthly (**Cognito → Groups → admin**).
- Suspend abusive accounts from **Admin → People**; this also disables them in Cognito.

---

## Part 14. Removing everything

**This is permanent.** Deleting a sandbox or the app also deletes its accounts, DynamoDB tables and the S3 bucket with every photo in it, in production too. Export anything you need first.

1. Each developer: `npx ampx sandbox delete --profile capeofcare`, then `npx ampx sandbox secret remove CUSTODY_SECRET --profile capeofcare`.
2. **Amplify →** your app **→ App settings → General → Delete app**. This removes each branch's backend.
3. Delete what is left behind:
   - any CloudFormation stack starting with `amplify-` that shows `DELETE_FAILED`;
   - CloudWatch log groups starting with `/aws/lambda/amplify-`;
   - leftover schedules in **EventBridge → Schedules** named `pickup-...`;
   - the Location API key `capeofcare-web`.
4. Delete the budget if you no longer need it.

---

## Trust rules on AWS

The Cedar file `shared/policies/capeofcare.cedar` is the source of truth. The Lambdas enforce the same rules in code:

| Rule (Cedar policy id) | Where it is enforced on AWS |
|---|---|
| `email-not-verified` | Cognito: nobody can sign in before confirming their email |
| `id-not-checked` | `acceptDeliveryRequest` |
| `new-volunteer-limit` | `acceptDeliveryRequest` (Part 3.2) |
| `volunteer-id-not-seen` | `reviewVolunteerApproval` |
| `home-checks-incomplete` | `reviewOrganisation` |
| `no-self-approval`, `account-suspended` | The Lambdas, plus Cognito disabling suspended users |
| `location-consent-required`, `volunteer-under-review` | `checkTripClaim`, called from `acceptDeliveryRequest` |
| `handoff-photo-required` | `requireHandoffPhoto`, called from both code checks |
| Who sees a live trip | `viewFor` in `amplify/functions/shared/trips.ts` |

Private data stays private: certificates (`certificates/`) are readable only by the uploader and admins; a home's phone and certificate key are in the admin-only `OrganisationPrivate` model; exact pins are in the admin-only `PlacePin` model and reach only the volunteer on an active delivery.

**Later:** load the same Cedar file into **Amazon Verified Permissions** and call `IsAuthorized` from the Lambdas, so one file governs both the local server and AWS.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Landing page empty when signed out | No approved homes yet, or the API key expired (365 days) | Approve a home (Part 9); redeploy to renew the key |
| "Not authorized" on every call after choosing a role | Old token without the new group | The client must call `fetchAuthSession({ forceRefresh: true })` after `assignSelfRoles` |
| Sign-up email never arrives | Cognito's daily limit, or spam folder | Wait, check spam, or set up SES (Part 12) |
| Photo upload refused for every photo | `ai-assist` cannot reach Rekognition, so it fails closed | Check its log for `AccessDenied` |
| Item drafts always empty | Nova Lite not enabled | Part 2.1 |
| Codes stopped working | `CUSTODY_SECRET` changed | Restore the previous value |
| Map is a drawing, not tiles | `VITE_LOCATION_API_KEY` missing or the referrer not allowed | Part 2.3 and Part 8, then redeploy |
| Live position never moves | Page not on HTTPS, location blocked, or screen locked | Part 10.2 |
| Refreshing a page gives 404 | Rewrite missing | Part 7.4 |
