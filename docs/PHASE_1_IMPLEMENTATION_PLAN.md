# Phase 1 Implementation Plan (Flow 1: Auth, Roles, Admin Approval & Seed Data)

**Goal:** Deliver a runnable mobile-first React + TypeScript + Tailwind CSS application backed by both:
1. **AWS Amplify Gen 2 backend definitions** (`amplify/`) ready for `ap-south-1` deployment later.
2. **Local HTTP Dev Server (`local-server/`)** so every Flow 1 feature, server-side authorization rule, and Hyderabad seed record runs and tests end-to-end locally with **zero AWS account required**.

---

## 1. Deliverables & File Plan

### A. Project Tooling & Config
- `package.json`:
  - Runtime: `react`, `react-dom`, `react-router-dom`, `lucide-react`, `zod`, `aws-amplify`
  - Backend/AWS types & SDKs (for `amplify/`): `@aws-amplify/backend`, `@aws-amplify/backend-cli`, `aws-cdk-lib`, `constructs`
  - Dev/Test: `typescript`, `vite`, `@vitejs/plugin-react`, `tailwindcss`, `@tailwindcss/vite`, `tsx`, `vitest`, `@testing-library/react`, `supertest` (or Node native `fetch` against ephemeral server port)
- `tsconfig.json`, `vite.config.ts` (proxies `/api/*` to `local-server` when `VITE_RUNTIME_MODE=local`), `.env.example` (`VITE_RUNTIME_MODE=local`, `BEDROCK_MODEL_ID=apac.amazon.nova-lite-v1:0`, `AWS_REGION=ap-south-1`).

### B. Shared Domain Core (`shared/`)
Shared across `src/`, `local-server/`, and `amplify/functions/`:
- `shared/constants.ts`:
  - `ALLOWED_CATEGORIES = ['clothes', 'books', 'toys', 'stationery', 'blankets', 'utensils'] as const`
  - `PROHIBITED_TERMS` (money/cash, cooked food, medicines/tablets)
  - `HYDERABAD_LOCALITIES` (with representative coordinates for Madhapur, Banjara Hills, Jubilee Hills, Secunderabad, Gachibowli, Kukatpally, Kondapur, Ameerpet, Begumpet, LB Nagar)
- `shared/types.ts`:
  - TypeScript interfaces matching all 12 data models (`User`, `VolunteerProfile`, `Organisation`, `VolunteerApproval`, `Need`, `NeedItem`, `Listing`, `Request`, `Session`, `Booking`, `Certificate`, `Message`)
- `shared/schemas.ts`:
  - Zod schemas for registration, role updates (explicitly rejecting `'admin'`), organisation creation, and admin approval actions.
- `shared/seedData.ts`:
  - Deterministic Hyderabad demo dataset (`isDemo: true`):
    - **3 Organisations:** 2 `approved` (*Sneha Balala Nilayam* - Madhapur, *Asha Vidya Foundation* - Secunderabad), 1 `pending` (*Deccan Care Collective* - Banjara Hills)
    - **6 Needs** (with `NeedItem`s across allowed categories)
    - **8 Listings** (with Hyderabad localities and valid categories)
    - **4 Volunteers** (18+ verified, varied helpTypes/areas/slots/skills)
    - Demo accounts (donor, donor+volunteer, org owners, and local dev admin)

### C. AWS Amplify Gen 2 Backend (`amplify/`)
- `amplify/auth/resource.ts`:
  - Cognito email sign-in, groups `['admin', 'donor', 'volunteer', 'organisation']`, `postConfirmation` trigger.
- `amplify/auth/post-confirmation/resource.ts` & `handler.ts`:
  - Creates initial `User` profile and guarantees users never enter `admin` via sign-up.
- `amplify/data/resource.ts`:
  - Full 12-model schema with strict Cognito group + owner authorization rules, plus custom mutations (`assignSelfRoles`, `approveOrganisation`, `createNeedSecure`, `createRequestSecure`) wired to Lambda handlers.
- `amplify/storage/resource.ts`:
  - Private S3 bucket with path-scoped access (`listings/{entity_id}/*`, `voice/{entity_id}/*`).
- `amplify/backend.ts`:
  - Wires Auth, Data, Storage, and regional (`ap-south-1`) env vars (`BEDROCK_MODEL_ID=apac.amazon.nova-lite-v1:0`).

### D. Local Dev API Server (`local-server/`)
- `local-server/store.ts`:
  - File-backed JSON store (`local-server/.data/db.json`, gitignored) initialized with `shared/seedData.ts` on first boot (plus `/api/admin/reset-demo` for re-seeding).
- `local-server/auth.ts`:
  - HMAC-SHA256 signed local session cookies/bearer tokens + password hashing (`crypto.scryptSync`).
  - **Local Admin Bootstrap:**
    - Pre-seeded local admin credential (`admin@capeofcare.local`) + dev-only quick-switch helper strictly gated by `NODE_ENV !== 'production' && RUNTIME_MODE === 'local'`.
    - Registration / `POST /api/auth/roles` **explicitly rejects `'admin'`** with `403 Forbidden` even in local mode, so security tests verify non-escalation!
- `local-server/app.ts` & `local-server/index.ts`:
  - Express/Node HTTP server on `http://localhost:8787` exposing:
    - `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`
    - `POST /api/auth/roles` (allows toggling `donor` / `volunteer` / `organisation`; **blocks `admin`**; enforces `adultConfirmed18Plus` for `volunteer`)
    - `POST /api/organisations` (creates `Organisation` with `status: 'pending'` forced on server; ignores any client-supplied `status`)
    - `GET /api/organisations` (public shows `approved` only; owner sees own; `admin` sees all including `pending`/`rejected`)
    - `POST /api/admin/organisations/:id/review` (`admin` only → `approved` or `rejected`)
    - `POST /api/admin/listings/:id/remove` (`admin` only → removes bad content)
    - `POST /api/admin/seed` (`admin` only → resets/loads Hyderabad demo data)
    - `GET /api/needs` & `POST /api/needs` (enforces `org.status === 'approved'` server-side — returns `403` for pending/rejected orgs!)
    - `GET /api/listings` (redacts `addressPrivate`, `lat`, `lng` from public responses)

### E. Mobile-First Tailwind UI (`src/`)
- Clean responsive layout (`max-w-md` / `max-w-3xl` mobile-first bottom tab bar + top status header with `DEMO DATA — HYDERABAD` indicator when demo records are active).
- **Pages in Phase 1:**
  1. `AuthPage.tsx`: Email sign-up/sign-in + role selection (`donor`, `volunteer` with mandatory 18+ checkbox, `organisation` with adult staff confirmation) + local dev quick-persona switcher (Donor, Volunteer, Pending Org, Approved Org, Local Admin — strictly hidden when `VITE_RUNTIME_MODE=aws`).
  2. `DonorHome.tsx`: Displays Hyderabad demo listings (coarse area only, no private address) + Flow 2 placeholder CTA.
  3. `VolunteerHome.tsx`: Shows volunteer 18+ badge, area/slots summary, and preview of Hyderabad open needs.
  4. `OrgDashboard.tsx`:
     - Register an organisation (name, Hyderabad locality, street address, adult-staff confirmation).
     - Clear status banner: **Pending Admin Approval** (publishing disabled) / **Rejected** (with reason) / **Approved** (unlocked).
     - Lists Hyderabad needs for approved orgs.
  5. `AdminPage.tsx` (visible & accessible only to `admin`):
     - Pending / Approved / Rejected organisations queue with one-tap **Approve** / **Reject** (with optional reason).
     - Content moderation list (remove demo/bad listings).
     - "Reset Hyderabad Demo Seed" button.

---

## 2. Phase 1 Automated Tests (`tests/phase1.test.ts`)

Before committing Phase 1, the following automated tests must pass:
1. **Admin Escalation Prevention:**
   - Signing up with `roles: ['admin']` fails validation (`400`/`403`).
   - Calling `POST /api/auth/roles` as a donor/volunteer requesting `admin` returns `403 Forbidden`.
2. **Organisation Approval Gate:**
   - Creating an organisation with client-injected `status: 'approved'` forces `status: 'pending'` on the server.
   - An organisation with `status: 'pending'` or `'rejected'` attempting `POST /api/needs` is rejected with `403 Forbidden`.
   - Non-admin user attempting `POST /api/admin/organisations/:id/review` returns `403 Forbidden`.
   - Admin approving the organisation transitions it to `'approved'` and unblocks `POST /api/needs`.
3. **Privacy Baseline & Prohibited Categories:**
   - `GET /api/listings` never returns `addressPrivate` or exact donor `lat`/`lng` to other users.
   - Prohibited category (`money`, `cooked_food`, `medicine`) is rejected by shared Zod validator.
4. **Hyderabad Demo Seed Integrity:**
   - Initial seed loads exactly 3 organisations, 6 needs, 8 listings, and 4 volunteers, all flagged `isDemo: true` in Hyderabad localities.

---

## 3. Phase 1 Verification Steps (After Build)

1. Run `npm run dev` (starts Vite frontend + `local-server` concurrently).
2. Run `npm test` (executes `vitest` suite covering all security & seed assertions).
3. Manual browser check (mobile viewport `390x844`):
   - Sign up a new user with `donor` + `volunteer` (18+ checked).
   - Register a new Organisation → verify it shows **Pending Approval** and cannot post a need.
   - Switch to **Local Admin** → approve the new Organisation + inspect the 3 Hyderabad demo orgs (*Deccan Care Collective* pending, 2 approved).
   - Switch back to the Organisation owner → verify status is now **Approved** and posting is unlocked.
