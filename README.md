<p align="center">
  <a href="https://main.d3m86x808szd08.amplifyapp.com"><img src="docs/images/banner.webp" alt="Cape of Care. A bridge from your shelf to a child's hands." width="100%"></a>
</p>

<p align="center">
  <a href="https://main.d3m86x808szd08.amplifyapp.com"><img src="https://img.shields.io/badge/Open_the_live_demo-24337A?style=for-the-badge" alt="Open the live demo"></a>
  <a href="https://github.com/m0bW/Donation_Project/releases/latest"><img src="https://img.shields.io/badge/Download_for_Android-B23A2E?style=for-the-badge&logo=android&logoColor=white" alt="Download for Android"></a>
</p>

<p align="center">
  <a href="https://github.com/m0bW/Donation_Project/actions/workflows/ci-cd.yml"><img src="https://github.com/m0bW/Donation_Project/actions/workflows/ci-cd.yml/badge.svg?branch=main" alt="Test and deploy"></a>
  <a href="https://github.com/m0bW/Donation_Project/releases/latest"><img src="https://img.shields.io/github/v/release/m0bW/Donation_Project?label=Android%20app&color=3C7A4C" alt="Latest Android release"></a>
  <img src="https://img.shields.io/badge/React-19-24337A?logo=react&logoColor=white" alt="React 19">
  <img src="https://img.shields.io/badge/TypeScript-5-24337A?logo=typescript&logoColor=white" alt="TypeScript 5">
  <img src="https://img.shields.io/badge/AWS-Amplify_Gen_2-E3A92B" alt="AWS Amplify Gen 2">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-3C7A4C" alt="MIT license"></a>
</p>

**Cape of Care helps people in Hyderabad give things they no longer use to children's homes that need them.** A verified home posts exactly what it is short of, a neighbour offers it, an adult volunteer carries it, and everyone can follow it to the door.

It takes six kinds of items: **clothes, books, toys, stationery, blankets and utensils**. It never takes money, cooked food or medicines, and never allows photos of children or ID documents.

**Contents**

- [Try it](#try-it) · [Why it exists](#why-it-exists) · [Screenshots](#screenshots)
- [Features](#features) · [How it works](#how-it-works) · [Safety and trust](#safety-and-trust)
- [Architecture](#architecture) · [Tech stack](#tech-stack) · [Project structure](#project-structure)
- [Run it on your computer](#run-it-on-your-computer) · [Testing](#testing) · [Deploy to AWS](#deploy-to-aws) · [Android app](#android-app)
- [Current status](#current-status) · [Teardown](#teardown) · [More documentation](#more-documentation) · [License](#license)

## Try it

Open **https://main.d3m86x808szd08.amplifyapp.com**. It starts as a demo filled with made-up homes, people and items, and you need no account. Use the buttons at the top to switch between four people:

| View as | Try this |
|---|---|
| **Donor** (Ananya) | Follow a delivery that is moving right now, or give an item using a sample photo |
| **Volunteer** (Karthik) | Open "5 steel thali sets", press **Demo drive**, take the photo and enter the donor's code |
| **Home** (Lakshmi) | Accept an offer, or type "School kits for 15 children" and publish the need |
| **Admin** (Kavya) | Check and approve a new home, or look at a trip with a warning |

On a delivery, **See this delivery from every side** lets one person play all three parts. Everything you do stays in your own browser, so you can't break anything for others. **Use the real site** switches to real accounts on AWS.

## Why it exists

Homes often receive what people happen to have, not what the children need. Givers rarely find out whether their things arrived. And handing a stranger your address, or a home's address, takes trust.

Cape of Care works on all three:

- **Needs first.** Homes ask for exact items and quantities, and a progress bar shows what is still missing.
- **Proof at every step.** Each handoff needs a code and a photo, and the delivery is tracked live.
- **Trust before access.** Homes, volunteers and photos are all checked, and an address is shown only to the person who needs it.

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/images/landing.webp" alt="The landing page with the four demo roles"><br><sub><b>Landing page.</b> The most urgent need, and four people to look around as.</sub></td>
    <td width="50%"><img src="docs/images/home-dashboard.webp" alt="A children's home's dashboard"><br><sub><b>A home's dashboard.</b> Offers to accept, and a need posted in one sentence.</sub></td>
  </tr>
  <tr>
    <td colspan="2"><img src="docs/images/admin-live.webp" alt="The admin's live deliveries tab with a map and a warning"><br><sub><b>Admin, live deliveries.</b> Every trip on a map, with warnings to resolve and the route to replay.</sub></td>
  </tr>
</table>

<table>
  <tr>
    <td width="25%"><img src="docs/images/phone-donor.webp" alt="A donor's list of next steps"><br><sub><b>What to do next</b></sub></td>
    <td width="25%"><img src="docs/images/phone-needs.webp" alt="The list of needs with progress bars"><br><sub><b>What homes need</b></sub></td>
    <td width="25%"><img src="docs/images/phone-tracking.webp" alt="A live delivery on a map"><br><sub><b>Live delivery</b></sub></td>
    <td width="25%"><img src="docs/images/phone-handoff.webp" alt="Taking a photo and entering the pickup code"><br><sub><b>Photo and code at pickup</b></sub></td>
  </tr>
</table>

## Features

### For donors
- **List an item from a photo.** AI suggests the title, category, condition and quantity, and the donor checks it. If the AI isn't available, the same form is filled in by hand.
- **Give to a specific need** with "I can give this", or list an item for any home to reserve.
- **Choose the delivery:** a volunteer collects it, or the donor drops it off.
- **Follow it:** see the volunteer coming, then the photo of the item arriving at the home.

### For volunteers
- **Pickups that fit:** a feed matched to the volunteer's area and free time, with nearby pickups joined into one route.
- **Only one person gets each pickup,** even if two press the button together. One that isn't collected within 3 hours goes back to the feed.
- **Give time instead:** book sessions at a home, such as teaching or sorting.
- **A certificate** (PDF) for hours confirmed by homes, with a QR code that anyone can check.

### For children's homes
- **Post a need in one sentence,** typed or spoken in English, Telugu or Hindi. AI turns "School kits for 15 children" into an item list to edit.
- **Set a priority:** Urgent, Soon or When possible. Urgent needs alert up to 25 delivery volunteers within 10 km.
- **See nearby items** that match each need, ranked with a short reason, and reserve them.
- **Run the home's side:** accept offers, approve volunteers, post sessions and confirm hours.

### For admins
- **Review homes** with a three-part check: certificate, registration number and phone call.
- **Watch live deliveries,** replay routes and resolve warnings.
- **Keep it safe:** answer reports, unblock stuck deliveries, remove items and suspend accounts.

### For everyone
- A **What to do next** list on the home page, and alerts in the app.
- **Private chat** on each delivery, between the donor, the volunteer and the home only.
- The main screens in **English, Telugu and Hindi**.
- An **impact page** with items delivered, needs met and volunteer hours, and no personal details.
- **Winter drive:** blankets and warm clothes that homes need before Sankranti.
- Made for phones and computers, plus an [Android app](#android-app).

## How it works

```mermaid
sequenceDiagram
    actor H as Children's home
    actor D as Donor
    actor V as Volunteer
    participant C as Cape of Care
    H->>C: Posts a need (after an admin has verified the home)
    D->>C: Offers an item, with a photo
    C->>C: Checks the photo for children, IDs and unsafe content
    H->>C: Accepts the offer
    V->>C: Claims the pickup and agrees to share location
    C-->>V: Shows the donor's exact address
    C-->>D: Shows the volunteer on the map
    Note over D,V: At the donor's door
    V->>C: Photo of the item + the donor's 6-digit code
    C-->>H: Shows the volunteer on the map
    Note over V,H: At the home
    V->>C: Photo of the item + the home's 6-digit code
    C-->>D: Delivered, with the photo
    C-->>H: The need's progress bar moves
```

1. **A home asks.** An admin has checked its certificate, registration and phone number before it can post.
2. **A neighbour offers.** The photo is checked before anyone sees it.
3. **The home accepts,** or reserves a listed item itself.
4. **A volunteer collects.** They see the donor's address only after claiming, and the donor can follow them on the map.
5. **Two handoffs, two codes.** The donor holds the pickup code and the home holds the delivery code. The volunteer has to be there to get each one, and must photograph the item first.
6. **Everyone sees it arrive.** The need's bar moves, and the volunteer's hours go up.

## Safety and trust

| Risk | What the app does |
|---|---|
| A fake children's home | It stays hidden until an admin confirms three checks. Nobody can approve their own home |
| A stranger learning a home address | Staff at a partner home must see a volunteer's photo ID before their first pickup. The donor's address appears only after a claim |
| A new volunteer taking too much on | One pickup at a time until 2 deliveries or 4 confirmed hours |
| Photos of children or ID documents | Every photo is checked for children's faces, ID documents and unsafe content. Handoff photos can't show any face |
| An item going missing | A code and a photo at both ends, with a check that the phone was near the right place |
| A delivery going wrong | Warnings for a lost signal (5 minutes, then the home and admins at 15), a 20-minute stop, moving away from the home, and impossible jumps |
| A volunteer with repeated problems | Three open warnings pause new claims until an admin has looked |
| Guessing a code | Entry locks after 5 wrong tries. Codes are never stored, only a salted hash |
| Being tracked for no reason | Location is shared only during a delivery, with consent. The donor sees it before pickup and the home after. Points are deleted after 30 days |
| Money, food or medicines | Refused by the form, the server and the AI instructions |

The rules about who may do what are written in one readable file, [`capeofcare.cedar`](shared/policies/capeofcare.cedar), in AWS's open-source [Cedar](https://www.cedarpolicy.com) language. The local server and the demo evaluate that file directly, and the AWS functions enforce the same rules in code. If a check fails or breaks, the action is refused.

## Architecture

The website is one React app with three ways to run. The pages are identical; only what they talk to changes.

| Where | Data and rules | Used for |
|---|---|---|
| **Real site** | AWS: Cognito, AppSync, DynamoDB, Lambda, S3 | Real accounts |
| **Live demo** | The local server, running inside the visitor's browser | Judges and first-time visitors |
| **Your computer** | The local server (Express) on port 8787 | Development and tests |

```mermaid
flowchart TB
    subgraph Apps
        Web["Website<br/>React + Vite"]
        Android["Android app<br/>Capacitor shell"]
    end
    Android -->|opens| Web
    Web --> Demo["Demo<br/>local server in the browser"]

    subgraph AWS["AWS, Mumbai (ap-south-1)"]
        Hosting["Amplify Hosting"]
        Cognito["Cognito<br/>accounts and roles"]
        AppSync["AppSync<br/>GraphQL API"]
        S3["S3<br/>private photos"]
        API["secure-api<br/>every protected read and write"]
        AI["ai-assist<br/>photo checks, drafts, voice"]
        DB[("DynamoDB<br/>17 tables")]
        Timers["pickup-timeout, trip-events,<br/>trip-watchdog"]
        Smart["Rekognition, Bedrock,<br/>Transcribe"]
        Loc["Location Service<br/>maps, routes, tracker, geofences"]
        SES["SES<br/>urgent-need emails"]
    end
    Hosting -->|serves| Web
    Web --> Cognito
    Web --> AppSync
    Web --> S3
    Web -->|map tiles| Loc
    AppSync --> API
    AppSync --> AI
    API --> DB
    API --> Loc
    API --> SES
    AI --> Smart
    Loc -->|arrival events| Timers
    Timers --> DB
```

- **Rules are shared.** Matching, tracking, safety checks and data formats live in [`shared/`](shared/), so the local server and AWS make the same decisions.
- **Two people can't take the same thing.** Reservations and claims are conditional writes in DynamoDB: the first one wins and the second is told.
- **AI is never trusted blindly.** Its reply must match a strict format, or the person fills in the form themselves.
- **Nothing runs when nobody uses it.** There are no servers or fixed-size databases. AWS charges per request, per stored item and per build.

## Tech stack

| Part | Built with |
|---|---|
| **Website** | React 19, TypeScript, Vite 6, Tailwind CSS 4, React Router 7, MapLibre GL |
| **Android app** | Capacitor 7, with plugins for background location, files and sharing |
| **Sign-in** | Amazon Cognito: email codes, and a group for each role |
| **API and data** | AWS AppSync (GraphQL), AWS Lambda, Amazon DynamoDB, Amazon S3 |
| **AI** | Amazon Bedrock (Nova Lite) for drafts and ranking, Amazon Rekognition for photo safety, Amazon Transcribe for speech |
| **Maps and tracking** | Amazon Location Service: map tiles, places, routes, tracker and geofences |
| **Timers and email** | Amazon EventBridge and EventBridge Scheduler, Amazon SES |
| **Permission rules** | Cedar |
| **Validation** | Zod, with the same schemas in the browser and on the server |
| **Certificates** | jsPDF and QRCode, made in the browser |
| **Tests and delivery** | Vitest, GitHub Actions, AWS Amplify Gen 2 (CDK) |

The look comes from Pochampally ikat, the handwoven cotton made near Hyderabad: indigo, madder red and turmeric, with stepped diamonds. The type is Anek Telugu, with Anek Devanagari for Hindi. See [docs/DESIGN.md](docs/DESIGN.md).

## Project structure

```text
src/             The website
  pages/         One file per screen
  components/    Shared parts: maps, delivery card, chat, demo bar
  lib/           API clients (local and AWS), sign-in, live location
  demo/          The in-browser demo and its sample data
  i18n/          English, Telugu and Hindi text
shared/          Rules used by the browser, the local server and AWS
  policies/      capeofcare.cedar: who may do what
local-server/    The API for development, tests and the demo
amplify/         The AWS backend: sign-in, data, storage, functions
android/         The Android app
app-shell/       The app's offline page
tests/           Automated tests
docs/            Guides and design notes
```

## Run it on your computer

Every feature works locally, and you don't need an AWS account. You need [Node.js](https://nodejs.org) 22 or newer, and Git.

```bash
git clone https://github.com/m0bW/Donation_Project.git
cd Donation_Project
npm install
npm run dev
```

Open http://localhost:5173. The first start fills the app with sample homes, needs, items and volunteers.

- **Switch person:** use **View as a demo person**, in the top bar on a computer or under **Menu** on a phone. To sign in by hand, every demo account's password is `DemoPass123!`.
- **Try the photo check:** a file name containing `selfie`, `aadhaar` or `weapon` is blocked, and `ai-fail` shows the manual form.
- **Start again:** as the admin, press **Admin → Reset demo data**.
- **Change a setting:** run `cp .env.example .env` and edit `.env`. Each setting is explained in the file.

| Command | What it does |
|---|---|
| `npm run dev` | Starts the website (port 5173) and the local API (port 8787) |
| `npm test` | Runs the automated tests |
| `npm run typecheck` | Checks the types of the app and the AWS backend |
| `npm run build` | Builds the website into `dist/` |
| `npm run app:sync` | Copies the app settings into the Android project |

<details>
<summary><b>Something isn't working?</b></summary>

| Problem | Fix |
|---|---|
| `npm ci` fails | Use `npm install`. Two Amplify packages ship an incomplete dependency list that `npm ci` rejects |
| Pages load but show no data | The API isn't running, often because another program uses port 8787. Stop that program, or set another `LOCAL_API_PORT` in `.env`, and run `npm run dev` again |
| **Speak the need** is missing or does nothing | Use Chrome or Edge, and allow the microphone |

</details>

## Testing

`npm test` runs 136 automated tests. They cover the whole delivery, who may see or do what, two people claiming at once, photo checks, live tracking rules, the AWS data format and the demo. GitHub runs them, the type checks and a build on every pull request.

To try every role by hand, follow [docs/LOCAL_TESTING.md](docs/LOCAL_TESTING.md). To check a copy on AWS, use [docs/AWS_TEST_CHECKLIST.md](docs/AWS_TEST_CHECKLIST.md).

## Deploy to AWS

The whole backend is code in [`amplify/`](amplify/), and deploys to Mumbai (`ap-south-1`). This is the short version; [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) has every click, check and common error.

### 1. Prepare AWS (once)

1. Create a monthly budget with email alerts under **Billing → Budgets**. The guide suggests US$20.
2. Install the [AWS CLI v2](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) and sign in:

   ```bash
   aws configure sso --profile capeofcare
   aws sts get-caller-identity --profile capeofcare
   ```

3. Prepare the region, using the account number that the last command printed:

   ```bash
   npx cdk bootstrap aws://<account-id>/ap-south-1 --profile capeofcare
   ```

4. Optional: check that your account can use **Nova Lite** in Amazon Bedrock, create an **Amazon Location** API key for map tiles, and verify a sender address in **Amazon SES**. Without these, people fill in details by hand, see a simpler map, and get alerts only in the app.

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

### 3. Put it online

> **Using the same AWS account for both?** Delete the sandbox first (see [Teardown](#teardown)). The live-tracking names can exist only once per account and region, so a second copy fails to deploy.

1. In **AWS Amplify → Create new app → GitHub**, choose this repository and the `main` branch. [`amplify.yml`](amplify.yml) holds the build steps.
2. Add the environment variable `VITE_RUNTIME_MODE` = `aws`. Optional: `VITE_LOCATION_API_KEY`, `ALERT_FROM_EMAIL` and `PUBLIC_SITE_URL`.
3. Under **Hosting → Secrets**, add `CUSTODY_SECRET` with a **new** random value, then redeploy.
4. Add the page rewrite from [Part 7.4](docs/DEPLOYMENT.md#74-single-page-app-routing), so refreshing a page doesn't show a 404.
5. Sign up on the real site, then make yourself the first admin:

   ```bash
   aws cognito-idp admin-add-user-to-group --user-pool-id <pool-id> --username <your-email> --group-name admin --region ap-south-1 --profile capeofcare
   ```

### Automatic deploys

This is how the live site is set up. [`ci-cd.yml`](.github/workflows/ci-cd.yml) runs on every push to `main`:

1. Checks the types, runs the tests and builds the site.
2. Deploys the backend.
3. Publishes the website.
4. Checks that the live site and its API answer.

GitHub stores no AWS keys. AWS gives each run a temporary sign-in that works only for this repository's `main` branch. Use this **or** Amplify's own GitHub connection, not both, or every push deploys twice.

| GitHub setting | What it is |
|---|---|
| `AWS_DEPLOY_ROLE_ARN` (variable) | The AWS role that the deploy uses |
| `AMPLIFY_APP_ID` (variable) | Which Amplify app to publish to |
| `LOCATION_API_KEY` (variable, optional) | Map tiles |
| `AWS_PAID_PLAN` (variable, optional) | Set to `true` once AWS allows Bedrock and Transcribe, to hide the notes about them |
| `ALERT_FROM_EMAIL` (secret, optional) | The sender for urgent-need emails |

## Android app

**[Download the latest APK](https://github.com/m0bW/Donation_Project/releases/latest)** on a phone with Android 7 or newer, and open it. If Android asks, allow your browser to install apps.

The app opens the live site, so website updates reach it without a new download. It adds what a browser can't do:

- sharing location during a delivery with the screen off
- sending a certificate straight to the phone's share sheet
- a "You're offline" page with a way to try again

To build and sign it yourself, follow [DEPLOYMENT.md, Part 10.3](docs/DEPLOYMENT.md#103-the-android-app-background-location).

## Current status

The site has been live on AWS since 19 December 2026. Every feature above is built, but some depend on what our AWS account allows:

| Feature | Demo and local | Real site |
|---|---|---|
| Giving, claiming, codes, photos, tracking, chat, certificates | ✅ | ✅ |
| Photo safety check | Simulated | ✅ Amazon Rekognition |
| AI drafts, item lists and ranking | Simulated | Built. Needs AWS's paid plan, so people fill in the details and matches are sorted by distance |
| Speak the need | The browser's speech recognition (Chrome, Edge) | Built. Needs AWS's paid plan, so people type |
| Urgent-need emails | Shown in the app only | Only to addresses verified in Amazon SES, until AWS lifts the limit for new accounts |

The real site is new, so it has few homes and items. The demo is the best way to see everything.

## Teardown

> **This permanently deletes every account, record and photo in that copy of the app.** There is no undo. Save anything you need first.

**Sandbox**

```bash
npx ampx sandbox delete --profile capeofcare
npx ampx sandbox secret remove CUSTODY_SECRET --profile capeofcare
```

**Live site:** in **AWS Amplify**, open your app, then **App settings → General settings → Delete app**. This removes the website and its backend, including sign-ins, tables, photos and functions.

<details>
<summary><b>Then check for leftovers in <code>ap-south-1</code></b></summary>

- **CloudFormation:** no stack starting with `amplify-` remains. If one says `DELETE_FAILED`, open it to see why, then delete it again.
- **CloudWatch → Log groups:** delete those starting with `/aws/lambda/amplify-`. Logs are kept otherwise.
- **EventBridge → Schedules:** delete any named `pickup-...`.
- **Things you made by hand:** the Amazon Location API key, the SES sender address, the GitHub deploy role and the budget.
- **`CDKToolkit` stack:** delete it only if nothing else in the account uses AWS CDK.

A day later, check **Billing → Bills** to confirm that nothing is still being charged.

</details>

**On your computer:** stop the app and delete the project folder. All local data is inside it.

## More documentation

| Document | What's in it |
|---|---|
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | Data model, who may do what, and the trust rules |
| [DEPLOYMENT.md](docs/DEPLOYMENT.md) | The full AWS and Android guide |
| [LOCAL_TESTING.md](docs/LOCAL_TESTING.md) | A click-through of every feature |
| [AWS_TEST_CHECKLIST.md](docs/AWS_TEST_CHECKLIST.md) | What to check on a deployed copy |
| [LIVE_TRACKING_PLAN.md](docs/LIVE_TRACKING_PLAN.md) | How live tracking works and why |
| [DESIGN.md](docs/DESIGN.md) | Colours, type, logo and layout |
| [ROADMAP.md](docs/ROADMAP.md) | The phases the project was built in |

## License

Cape of Care is open source under the [MIT License](LICENSE). You may use, change and share it, as long as you keep the copyright notice.
