# Cape of Care — Community Item Donation & Volunteer Coordination (AWS Hackathon)

A mobile-first web application for India (demo seed in **Hyderabad**) connecting **donors** giving unused household items (`clothes`, `books`, `toys`, `stationery`, `blankets`, `utensils`), **verified 18+ volunteers** offering delivery or time, and **verified orphanages/organisations** posting needs.

**See it live:** https://main.d3m86x808szd08.amplifyapp.com opens as a demo filled with made-up data, and everything in it works. Use the buttons at the top to be a donor, a volunteer, a home or an admin; no account is needed, and nothing you do leaves your browser. **Use the real site** switches to real accounts on AWS.

**Android app:** download the APK from [Releases](https://github.com/m0bW/Donation_Project/releases/latest). It opens the same site, and lets volunteers share their location with the screen off. How it is built: [DEPLOYMENT.md, 10.3](docs/DEPLOYMENT.md#103-the-android-app-background-location).

> **Strictly no money, cooked food, or medicines. No photos of children or government ID numbers.**

---

## Documentation & Planning

- [Architecture & Security Specification](docs/ARCHITECTURE.md)
- [48-Hour Hackathon Roadmap (Flows 1–8, SHOULD, STRETCH)](docs/ROADMAP.md)
- [Phase 1 Implementation Plan](docs/PHASE_1_IMPLEMENTATION_PLAN.md)
- [Phases 2 & 3: AI Photo Listing, Moderation, Need Kits](docs/PHASE_2_3_IMPLEMENTATION.md)
- [Testing every feature locally (no AWS needed)](docs/LOCAL_TESTING.md)
- [Deployment plan (AWS, ap-south-1)](docs/DEPLOYMENT.md)
- [Design system](docs/DESIGN.md)

---

## Tech Stack

- **Frontend:** React + TypeScript + Vite + Tailwind CSS v4. Responsive for phone and desktop: indigo masthead with a woven ikat band on large screens, bottom tabs on phones. Design language from Pochampally ikat (indigo, madder, turmeric) with Anek Telugu as the one typeface; see [docs/DESIGN.md](docs/DESIGN.md).
- **Cloud Backend (`ap-south-1`):** AWS Amplify Gen 2 (Cognito email sign-in & groups, AppSync GraphQL, DynamoDB conditional writes, Private S3, Lambda)
- **AWS AI & Geo Services:**
  - Amazon Bedrock Converse API (`BEDROCK_MODEL_ID=apac.amazon.nova-lite-v1:0`)
  - Amazon Rekognition (`DetectModerationLabels`)
  - Amazon Location Service v2 (Maps, Places, Routes)
  - Amazon EventBridge Scheduler (pickup timeouts)
  - Amazon Transcribe (speak a need in English, Telugu or Hindi)
  - Amazon SES (urgent-need emails)
  - Built, but the live site's AWS account cannot use Bedrock or Transcribe yet; see the status under [Deploy to AWS](#deploy-to-aws)
- **Local Development Mode:** Local HTTP Dev Server (`local-server/`) mirroring all server-side authorization rules, conditional writes, hashed custody codes, and Hyderabad demo data without requiring an active AWS account during early development.

---

## Setup

Every feature runs on your own computer. No AWS account is needed.

**You need:** [Node.js](https://nodejs.org) 22 or newer, and Git.

```bash
git clone https://github.com/m0bW/Donation_Project.git
cd Donation_Project
npm install
npm run dev
```

Open http://localhost:5173. The first start fills the app with sample homes, needs, items and volunteers in Hyderabad.

**Try every role.** Use **View as a demo person** (in the top bar on a computer, under **Menu** on a phone) to switch between donor, volunteer, children's home and admin. To sign in by hand, every demo account's password is `DemoPass123!`.

**Try the photo check.** Give an item with any JPEG, PNG or WebP. A file name containing `selfie`, `aadhaar` or `weapon` shows the safety block; `ai-fail` shows the manual form.

| Command | What it does |
|---|---|
| `npm run dev` | Starts the website (port 5173) and the local API (port 8787) |
| `npm test` | Runs the 132 automated tests |
| `npm run typecheck` | Checks the types of the app and the AWS backend |
| `npm run build` | Builds the website into `dist/` |

**Settings (optional).** The defaults work. To change one, run `cp .env.example .env` and edit `.env`; each setting is explained in the file.

**Start again with fresh sample data.** Switch to the admin, then **Admin → Reset demo data**. Or stop the app and delete the `local-server/.data` folder.

| Problem | Fix |
|---|---|
| `npm ci` fails | Use `npm install`. Two Amplify packages ship an incomplete dependency list that `npm ci` rejects |
| Pages load but show no data | The API isn't running, often because another program uses port 8787. Stop that program and run `npm run dev` again |
| **Speak the need** is missing or does nothing | Use Chrome or Edge, and allow the microphone |

A full click-through for each role is in [docs/LOCAL_TESTING.md](docs/LOCAL_TESTING.md).

## Deploy to AWS

The whole backend is defined in [`amplify/`](amplify/) and goes to **Mumbai (`ap-south-1`)** with AWS Amplify Gen 2. There are no servers to manage.

> **Status:** live at https://main.d3m86x808szd08.amplifyapp.com since 19 December 2026. Two features are fully built but need an upgraded (paid) AWS account: the **AI drafts** (Amazon Bedrock) and **Speak the need** (Amazon Transcribe). Until then the site says so, and people fill in the details or type the need. After upgrading, set the GitHub variable `AWS_PAID_PLAN` to `true` to hide the notes.

This is the short version. [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) has every click, check and common error.

### 1. Prepare your AWS account (once)

1. Create a monthly budget with email alerts: **Billing → Budgets**. The guide suggests US$20.
2. Install the [AWS CLI v2](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) and sign in:

   ```bash
   aws configure sso --profile capeofcare
   aws sts get-caller-identity --profile capeofcare
   ```

3. Prepare the region for Amplify, using the account number the last command printed:

   ```bash
   npx cdk bootstrap aws://<account-id>/ap-south-1 --profile capeofcare
   ```

4. In **Amazon Bedrock**, check that your account can use **Nova Lite**. Without it, people fill in item details by hand.
5. Optional: create an **Amazon Location** API key for real map tiles, and verify a sender address in **Amazon SES** for urgent-need emails.

### 2. Test in a private sandbox

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
npx ampx sandbox secret set CUSTODY_SECRET --profile capeofcare
npx ampx sandbox --profile capeofcare
```

The first command prints a random secret; paste it when the second one asks. It creates the pickup and delivery codes, so keep it private. The first deploy can take 20 minutes. Leave that window open.

To use the website with the sandbox, set `VITE_RUNTIME_MODE=aws` in `.env`, then in a second window:

```bash
cp amplify_outputs.json public/
npx vite
```

Set it back to `local` when you want the demo version again.

### 3. Put it online

> **Using the same AWS account for both?** Delete the sandbox first (see [Teardown](#teardown)). The live-tracking names `capeofcare-trips` and `capeofcare-stops` can exist only once per account and region, so a second copy fails to deploy.

1. **AWS Amplify → Create new app → GitHub**, then choose this repository and the `main` branch. [`amplify.yml`](amplify.yml) already holds the build steps.
2. Add the environment variable `VITE_RUNTIME_MODE` = `aws`. Optional ones: `VITE_LOCATION_API_KEY`, `ALERT_FROM_EMAIL`, `PUBLIC_SITE_URL`.
3. Under **Hosting → Secrets**, add `CUSTODY_SECRET` with a **new** random value, then redeploy.
4. Add the page rewrite from [Part 7.4](docs/DEPLOYMENT.md#74-single-page-app-routing), so refreshing a page doesn't show a 404.
5. Sign up on the live site, then make yourself the first admin:

   ```bash
   aws cognito-idp admin-add-user-to-group --user-pool-id <pool-id> --username <your-email> --group-name admin --region ap-south-1 --profile capeofcare
   ```

6. Work through [docs/AWS_TEST_CHECKLIST.md](docs/AWS_TEST_CHECKLIST.md).

#### Automatic deploys from GitHub (how the live site is set up)

[`.github/workflows/ci-cd.yml`](.github/workflows/ci-cd.yml) tests every pull request. Every push to `main` is tested, then deploys the backend and the website and checks the live site. GitHub stores no AWS keys: AWS gives each run a temporary sign-in, only for this repository's `main` branch. It uses two repository variables, `AWS_DEPLOY_ROLE_ARN` and `AMPLIFY_APP_ID`. Use this **or** the GitHub connection in step 1, not both, or every push deploys twice.

With either one, every push to `main` updates the live site. The live site starts empty: sample data and the demo switcher exist only on your computer.

## Teardown

> **This permanently deletes every account, record and photo in that copy of the app.** There is no undo. Save anything you need first.

**Sandbox**

```bash
npx ampx sandbox delete --profile capeofcare
npx ampx sandbox secret remove CUSTODY_SECRET --profile capeofcare
```

**Live site:** **AWS Amplify →** your app **→ App settings → General settings → Delete app**. This removes the website and its backend, including sign-ins, tables, photos and functions.

**Then check for leftovers** in `ap-south-1`:

- **CloudFormation:** no stack starting with `amplify-` remains. If one says `DELETE_FAILED`, open it to see why, then delete it again.
- **CloudWatch → Log groups:** delete those starting with `/aws/lambda/amplify-`. Logs are kept otherwise.
- **EventBridge → Schedules:** delete any named `pickup-...`.
- **Things you made by hand:** the Amazon Location API key, the SES sender address and the budget.
- **`CDKToolkit` stack:** delete it only if nothing else in the account uses AWS CDK.

A day later, check **Billing → Bills** to confirm nothing is still being charged.

**On your computer:** stop the app and delete the project folder. All local data is inside it.
