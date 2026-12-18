# 48-Hour Hackathon Roadmap — Cape of Care

Each phase is built as a working increment: **implement → run locally → run automated tests → commit → verify manually**.
AWS resource creation is gated behind explicit user approval and an **AWS Budgets** alert.

---

## Phase Overview

| Phase | Scope | Key Deliverables | Status |
|---|---|---|---|
| **Phase 0** | Docs & Planning | `ARCHITECTURE.md`, `ROADMAP.md`, `PHASE_1_IMPLEMENTATION_PLAN.md`, `README.md` | ✅ Done |
| **Phase 1 (Flow 1)** | Auth, Roles, Org Approval, Seed Data | Vite+Tailwind mobile shell, Amplify Gen 2 Auth/Data definitions, Local Dev API Server, Admin Org Approval, Hyderabad Demo Seed (3 orgs, 6 needs, 8 listings, 4 volunteers) | ✅ Done (local) · AWS rules hardened |
| **Phase 2 (Flow 2)** | AI Photo Listing + Moderation | Private S3 upload/local media store, Rekognition `DetectModerationLabels` gate, Bedrock Converse strict JSON extraction, Zod validation, manual fallback form | ✅ Done (local + Lambda code, AWS not yet deployed) |
| **Phase 3 (Flow 3)** | AI Need Kits & Progress Bars | One-sentence kit generator via Bedrock Converse, editable NeedItems, per-item progress bar (`received`/`pledged`/`wanted`) | ✅ Done (local + Lambda code, AWS not yet deployed) |
| **Phase 4 (Flow 4)** | Smart Matching | Category + Hyderabad distance filter, Bedrock top-20 ranking with 1-line reason, deterministic distance fallback | ✅ Done (merged & integrated) |
| **Phase 5 (Flow 5)** | Volunteer Enrolment & Atomic Claims | 18+ volunteer profile, area & free-slot matching, conditional writes for single-volunteer claim & listing reservation | ✅ Done (merged & integrated) |
| **Phase 6 (Flow 6)** | Chain of Custody | SHA-256 hashed pickup/delivery codes, 5-attempt limit, volunteer + self-delivery flows, status timeline, NeedItem & hours updates | ✅ Done (merged & integrated) |
| **Phase 7 (Flow 7)** | Real-Time Chat & Address Privacy | Participant-only chat (AppSync sub / local SSE), donor exact address hidden until volunteer acceptance, cross-user authz tests | ✅ Done (merged & integrated) |
| **Phase 8 (Flow 8)** | Impact Page | Live impact dashboard: items delivered, needs completed, volunteer hours, category/locality breakdown | ✅ Done (merged & integrated) |
| **Phase 9 (SHOULD)** | Pooled Routes, Sessions, Timeouts, PDF QR Certs | Location v2 `geo-routes` + MapLibre map, volunteer sessions + org approval + hour confirmation, EventBridge Scheduler timeout reassignment, PDF QR certificate + `/verify/:id` | ✅ Done (local + Lambda code; AWS not yet deployed) |
| **Phase 10 (STRETCH + AWS Deploy)** | Voice, Urgent Alerts, Full AWS Deploy & Demo | Transcribe (`te-IN`, `hi-IN`, `en-IN`), SES urgent alerts, `ampx sandbox`/Amplify Hosting deploy in `ap-south-1`, `README.md` teardown & 3-min demo script | 🟡 Voice posting and urgent alerts done (local + Lambda code); AWS deploy ready to run (docs/DEPLOYMENT.md); README demo script still to do |

---

## Detailed Phase Breakdown

### Phase 1 — Flow 1: Sign-up, Roles, Admin Approval & Hyderabad Seed Data
- **Goal:** Working mobile-first app locally with multi-user sign-in, strict role boundaries, admin org approval queue, and Hyderabad demo data.
- **Safety Checks:**
  - Nobody can self-assign `admin`.
  - Unapproved organisations (`pending` / `rejected`) see a pending banner and are blocked server-side from posting needs or creating requests.
  - Seed data clearly badged `DEMO DATA — HYDERABAD`.
- **Verification:** Automated authz tests + manual multi-role walkthrough in browser.

### Phase 2 — Flow 2: AI Photo Listing + Moderation
- **Goal:** Donor uploads an item photo → moderation checks for inappropriate content, minors, or ID documents → Bedrock Converse (`apac.amazon.nova-lite-v1:0`) outputs strict JSON `{category, condition, quantity, title, description}` → donor reviews/edits/confirms.
- **Fallback:** If AI fails, times out, or returns invalid JSON, automatically open the manual editable form with clear feedback.
- **Local Dev Parity:** Local server validates image MIME/size, runs filename/metadata/heuristic moderation tests (and can optionally hit real AWS if credentials exist), and validates strict JSON via Zod.

### Phase 3 — Flow 3: Need Kits & Progress Bars
- **Goal:** Approved organisation enters one sentence (e.g. `"school kits for 15 children"`) → Bedrock proposes `NeedItem[]` restricted to the 6 allowed categories → org edits quantities/titles and publishes.
- **UI:** Progress bar per `NeedItem` showing `received`, `pledged`, and `wanted` counts.

### Phase 4 — Flow 4: Matching
- **Goal:** Match available listings to open need items:
  1. Filter by exact `category` and Hyderabad distance radius.
  2. Pass at most **20** candidates to Bedrock Converse to rank with a 1-line reason.
  3. On AI error/timeout, fall back seamlessly to distance order.

### Phase 5 — Flow 5: Volunteer Enrolment & Atomic Claims
- **Goal:**
  - Volunteer sets 18+ confirmation, help type (`delivery`, `time`, `both`), Hyderabad area, free slots, skills.
  - Delivery feed filters open `volunteer`-delivery requests matching area + free slot.
  - Conditional write (`reserveListing` and `acceptDeliveryRequest`) guarantees no double-booking under concurrent requests.
- **Verification:** Concurrency test firing parallel accept requests; assert exactly 1 succeeds and 1 receives `409 Conflict`.

### Phase 6 — Flow 6: Chain of Custody
- **Goal:**
  - **Volunteer delivery:** Donor views 6-digit pickup code → Volunteer enters code → status becomes `picked_up` → Org views 6-digit delivery code → Volunteer enters code → status becomes `delivered`.
  - **Self-delivery:** Org shares delivery code → verified on handoff → `delivered`.
  - Store only salted SHA-256 hashes; allow at most **5** wrong attempts before locking verification; show timeline events.

### Phase 7 — Flow 7: Real-Time Chat & Address Privacy
- **Goal:**
  - Real-time chat per `Request` (AppSync subscription on AWS; Server-Sent Events in local mode).
  - Server strips donor `addressPrivate`, `lat`, `lng` from listings/requests for everyone except the donor and the assigned volunteer **after** `status === 'accepted'`.
- **Verification:** Automated security tests verifying User C cannot read chat or donor address of Request(A, B).

### Phase 8 — Flow 8: Impact Page
- **Goal:** Live metrics derived from persisted records:
  - Total items delivered (`sum(quantityReceived)` / donated listings)
  - Needs completed (`Need.status === 'fulfilled'`)
  - Confirmed volunteer hours (`sum(VolunteerProfile.hours)`)
  - Breakdown by Hyderabad locality & category.

### Phase 9 — SHOULD Features
- **Pooled Pickup Route:** Volunteer with 2+ accepted pickups launches a multi-stop route on MapLibre GL JS powered by Amazon Location Service v2 (`GeoRoutesClient` / `CalculateRoutesCommand`, local Haversine nearest-neighbor fallback when offline).
- **Sessions & Bookings:** Org posts timed volunteer sessions; volunteer must have `VolunteerApproval.status === 'approved'` for that org before booking; org confirms attendance & hours post-session.
- **Pickup Timeout Reassignment:** EventBridge Scheduler (`CreateScheduleCommand` `at(...)`) fires if pickup is not confirmed within deadline, resetting `Request.status` to `pending`, clearing `volunteerId`, and notifying participants.
- **PDF Certificate + QR Verification:** Downloadable PDF certificate with QR code pointing to `/verify/:certificateId` (public page rendering **only** volunteer name, hours, and issued date).

### Phase 9b — Usability (done)
Added after a review found the app hard for first-time users:
- **Home screen** (`/home`) with a per-role "what to do next" list and one-tap actions; navigation shows only the sections for your roles.
- **In-app notifications** (bell) for every hand-off step, approvals, offers and chat. Email via SES is planned for AWS.
- **"I can give this"** on each need: the donor offers an item to one home, which accepts or declines.
- **Undo actions:** edit or withdraw an item, cancel a delivery, hand a pickup back, reset a locked code, close or reopen a need.
- **Account basics:** edit profile, change password, forgot password.
- **Search and filters** on items and needs; **Telugu and Hindi** interface; **first-visit guide**; plain-language wording.
- **Admin tools:** user list with suspend, reports queue, stuck deliveries.

### Phase 10 — STRETCH & AWS Deployment
- **Voice Need Posting:** ✅ Record audio → private S3 → Amazon Transcribe (`te-IN`, `hi-IN`, `en-IN`) → Bedrock Converse extracts `NeedItem` proposals.
- **Urgent-Need Email Alerts:** ✅ Amazon SES notifies matching nearby volunteers when a `high`-urgency need is published.
- **AWS Deployment (`ap-south-1`):**
  1. Confirm AWS Budgets alert is active.
  2. Configure AWS CLI credentials + Bedrock Nova Lite access in `ap-south-1`.
  3. Deploy Amplify Gen 2 backend + Amplify Hosting.
  4. Bootstrap first `admin` in Cognito User Pool via AWS CLI.
  5. Complete `README.md` with setup, deploy, teardown, and 3-minute live demo script.

---

## Hyderabad Demo Seed Specification (Marked `isDemo: true`)

- **3 Organisations (Hyderabad):**
  1. *Sneha Balala Nilayam* — Madhapur (`approved`, children's home)
  2. *Asha Vidya Foundation* — Secunderabad (`approved`, education & shelter)
  3. *Deccan Care Collective* — Banjara Hills (`pending`, awaiting admin approval to demonstrate Flow 1 gate)
- **6 Needs** (across the 2 approved organisations, mixing `high`/`medium`/`low` urgency and all 6 allowed item categories)
- **8 Listings** (across Banjara Hills, Madhapur, Kukatpally, Jubilee Hills, Gachibowli, Kondapur, Ameerpet, Begumpet — valid categories only)
- **4 Volunteers** (18+ verified, diverse areas, free slots, and skills across `delivery`, `time`, and `both`)
