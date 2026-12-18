# Cape of Care — Community Item Donation & Volunteer Coordination (AWS Hackathon)

A mobile-first web application for India (demo seed in **Hyderabad**) connecting **donors** giving unused household items (`clothes`, `books`, `toys`, `stationery`, `blankets`, `utensils`), **verified 18+ volunteers** offering delivery or time, and **verified orphanages/organisations** posting needs.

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
  - Stretch: Amazon Transcribe & Amazon SES
- **Local Development Mode:** Local HTTP Dev Server (`local-server/`) mirroring all server-side authorization rules, conditional writes, hashed custody codes, and Hyderabad demo data without requiring an active AWS account during early development.

---

## Run locally (no AWS account needed)

```bash
npm install          # use install, not `npm ci` (see note below)
cp .env.example .env # optional; defaults work
npm run dev          # API on :8787 + web on :5173
npm test             # vitest: 54 tests across Flows 1-9 plus a cross-phase journey
npm run typecheck    # app + amplify/
npm run build
```

Open http://localhost:5173 and use **View as demo person** (sidebar on desktop, the "Demo" button on phones) to switch between
donor, volunteer, approved/pending organisation and admin. Demo accounts' password is `DemoPass123!`.

Try Phase 2 with any JPEG/PNG/WebP. File names containing `selfie`, `aadhaar` or `weapon` show the safety block; `ai-fail`
shows the manual fallback. Try Phase 3 as **Lakshmi Devi (Sneha Staff)** with "School kits for 15 children".

> **Why not `npm ci`?** Two Amplify packages (`@aws-amplify/data-construct`, `@aws-amplify/graphql-api-construct`) bundle
> `@aws-amplify/plugin-types` without its `@aws-cdk/toolkit-lib` dependency, and npm 11's `npm ci` rejects that lockfile no
> matter how it is regenerated. `npm install` works and respects the lockfile.

## Setup, Deploy, Teardown & Demo Script

*(Detailed commands, AWS Budgets setup, `ampx` deployment steps, teardown steps, and the 3-minute demo script will be expanded as each phase lands.)*
