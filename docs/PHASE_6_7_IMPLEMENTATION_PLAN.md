# Phase 6 & 7 Implementation Plan — Chain of Custody, Participant Chat & Address Privacy

> **Scope:** Flows 6 & 7 from the roadmap, designed to match [`docs/DESIGN.md`](DESIGN.md), [`docs/ARCHITECTURE.md`](ARCHITECTURE.md), and the dual-mode (`local-server/` + `amplify/`) architecture shipped in Phases 1–3.
> **Branch Context:** Phases 4 & 5 (matching, listing reservation, volunteer delivery acceptance) are being developed on another branch. This plan defines clean module boundaries and contracts so Phases 6 & 7 can be built, verified, and merged with minimal conflict.

---

## 1. Contract & Boundary with Phases 4 & 5

Phases 4 & 5 own **creating** and **accepting** a `Request`:
- `POST /api/requests` (Phase 5): Approved organisation reserves an `available` `Listing` against a `NeedItem`, increments `NeedItem.quantityPledged`, marks `Listing.status = 'reserved'`, and creates a `Request` (`status: 'pending'`, `delivery: 'donor' | 'volunteer'`).
- `POST /api/requests/:id/accept` (Phase 5): 18+ `volunteer` atomically claims a `pending` `volunteer`-delivery `Request` (`status: 'accepted'`, sets `volunteerId`).

Phases 6 & 7 own everything **after** a `Request` exists (and must not duplicate Phase 4–5 reservation/matching endpoints):
1. **Custody code initialization & retrieval** (`pickupCodeHash`, `deliveryCodeHash`, `codeSalt`, `attempts`).
2. **Code verification & state transitions** (`accepted → picked_up → delivered`, or `pending → delivered` for donor self-delivery).
3. **Side effects on delivery completion** (`Listing.status = 'donated'`, `NeedItem.quantityReceived`, `Need.status = 'fulfilled'`, `VolunteerProfile.hours`).
4. **Custody timeline UI & verification controls** (`CustodyTimeline.tsx`, `RequestDetailPage.tsx`).
5. **Conditional donor address reveal** (strictly to assigned volunteer while `status` is `accepted` or `picked_up`).
6. **Participant-only real-time chat** (`Message` model, SSE stream locally, AppSync subscription/guard on AWS).

### Merge-Safe File Strategy
To avoid touching files actively edited by the Phase 4–5 branch:
- Put all new domain logic in **new isolated files**:
  - `shared/custody.ts`
  - `local-server/routes/custody.ts`
  - `local-server/routes/chat.ts`
  - `src/components/CustodyTimeline.tsx`
  - `src/components/RequestChat.tsx`
  - `src/pages/RequestDetailPage.tsx`
  - `tests/phase6-7.test.ts`
- Keep edits to existing shared files (`local-server/app.ts`, `src/App.tsx`, `src/lib/api.ts`, `amplify/data/resource.ts`, `amplify/functions/secure-api/handler.ts`) small and strictly additive (one route registration line / new types).
- Until Phase 4–5 merges, Phase 6–7 automated tests and local demo inspection can seed/insert `Request` records directly into `LocalStore` (plus a `DEMO_REQUESTS` dev fixture or test helper) without interfering with Phase 4–5 route handlers.

---

## 2. Phase 6 (Flow 6) — Chain of Custody

### 2.1 Security Design: "Store Only Hashes" + Re-displaying Codes
The database (`Request` in `db.json` and DynamoDB) **must never store plaintext pickup or delivery codes**. At the same time, the donor must be able to view their pickup code and the organisation must be able to view their delivery code across page reloads.

**Mechanism (`shared/custody.ts`):**
1. When custody codes are initialized for a `Request`, generate a random 16-byte `codeSalt` (hex).
2. Derive the 6-digit numeric codes (`100000`–`999999`) deterministically using a server-only HMAC secret:
   - `raw = HMAC-SHA256(CUSTODY_SECRET, "${requestId}:${codeSalt}:${purpose}")` where `purpose` is `'pickup'` or `'delivery'`.
   - Convert first 4 bytes of `raw` to uint32, compute `100000 + (num % 900000)` → 6-digit string.
3. Compute salted SHA-256 hashes and store **only** the hashes + `codeSalt` on `Request`:
   - `pickupCodeHash = sha256("${codeSalt}:pickup:${pickupCode}")` (only for `delivery === 'volunteer'`)
   - `deliveryCodeHash = sha256("${codeSalt}:delivery:${deliveryCode}")`
   - `attempts = 0`
4. **Authorized Code Viewing (`GET /api/requests/:id/codes`):**
   - Server re-derives the 6-digit code in memory from `CUSTODY_SECRET` + `codeSalt` and verifies it matches the stored hash.
   - **Volunteer delivery (`delivery === 'volunteer'`):**
     - `donorId` receives `{ pickupCode }` (while `status === 'accepted'`) and never `deliveryCode`.
     - `org.ownerId` receives `{ deliveryCode }` (while `status === 'accepted' | 'picked_up'`) and never `pickupCode`.
     - `volunteerId` receives `{}` (the volunteer **enters** the codes; they never see them!).
   - **Donor self-delivery (`delivery === 'donor'`):**
     - `org.ownerId` receives `{ deliveryCode }` (while `status === 'pending' | 'accepted'`) so the org can give it to the donor at drop-off.
     - `donorId` receives `{}` (the donor **enters** the delivery code given by the org).
5. **Code Rotation:** Re-generating `codeSalt` (e.g., on Phase 9 timeout reassignment) automatically invalidates previous codes and hashes.

> **Secret handling:** `CUSTODY_SECRET` reads from `process.env.CUSTODY_SECRET` (Lambda env / SSM / local `.env` fallback in dev mode only). Never exposed to clients.

### 2.2 Verification State Machine & 5-Attempt Lockout

**Constant:** `MAX_CUSTODY_ATTEMPTS = 5`

| Delivery Mode | Step | Endpoint / Mutation | Who Can Submit | Current Status Required | Target Hash Checked | On Wrong Code | On Valid Code |
|---|---|---|---|---|---|---|---|
| `volunteer` | 1. Pickup | `POST /api/requests/:id/verify-pickup` | Assigned `volunteerId` only | `accepted` | `pickupCodeHash` | `attempts += 1`; if `attempts >= 5`, lock verification (`423 Locked`) | `status = 'picked_up'`, `attempts = 0` (resets counter for delivery step), append `TimelineEvent` |
| `volunteer` | 2. Delivery | `POST /api/requests/:id/verify-delivery` | Assigned `volunteerId` only | `picked_up` | `deliveryCodeHash` | `attempts += 1`; if `attempts >= 5`, lock verification (`423 Locked`) | `status = 'delivered'`, complete delivery side effects, append `TimelineEvent` |
| `donor` (self) | 1. Handoff | `POST /api/requests/:id/verify-delivery` | `donorId` only | `pending` or `accepted` | `deliveryCodeHash` | `attempts += 1`; if `attempts >= 5`, lock verification (`423 Locked`) | `status = 'delivered'`, complete delivery side effects, append `TimelineEvent` |

**Lockout & Constant-Time Check Rules:**
- Always verify `request.attempts < 5` **before** checking the submitted code. If `request.attempts >= 5`, immediately return `423 Locked` (`"Maximum 5 verification attempts reached. Contact the organisation or admin to reset/cancel."`).
- Hash comparison uses `crypto.timingSafeEqual` on equal-length SHA-256 digests.
- **Input validation (`shared/schemas.ts`):** `verifyCodeSchema` requires exactly 6 digits (`/^\d{6}$/`). Non-6-digit malformed input returns `400` without burning an attempt.
- **Atomicity (Local & AWS):**
  - Local server: synchronous single-event-loop check + persist (`store.save()`).
  - AWS DynamoDB (`secureApi` Lambda): conditional update on `Request` (`ConditionExpression: "#status = :expectedStatus AND attempts < :maxAttempts"`), preventing race conditions from double-taps or concurrent submissions.

### 2.3 Side Effects on `delivered`
When a `Request` transitions to `delivered`:
1. **`Listing.status`:** Set to `'donated'`.
2. **`NeedItem` progress:**
   - Increment `needItem.quantityReceived` by `listing.quantity` (clamped or tracked cleanly; `quantityPledged` stays at least `quantityReceived` so `SetuBar` displays `received` in Neem `#3C7A4C` accurately).
   - Check all `NeedItem`s belonging to `needItem.needId`: if every item has `quantityReceived >= quantityWanted`, set `Need.status = 'fulfilled'`.
3. **`VolunteerProfile.hours` (volunteer delivery only):**
   - Add confirmed delivery hours credit (`DELIVERY_HOURS_CREDIT = 1.0` hour per completed delivery) to `volunteerProfile.hours`.
4. **Timeline:**
   - Append `{ status: 'delivered', at: nowIso, actorRole, note }` to `request.timeline`.

### 2.4 Data & Helper Additions
- `shared/types.ts`:
  - Add `RequestDetailView` interface (safe request projection returned by `GET /api/requests/:id`, containing joined listing summary, org summary, need item summary, conditional donor address fields, caller's role on the request, and `attemptsRemaining: Math.max(0, 5 - req.attempts)`).
- `shared/custody.ts`:
  - `deriveCustodyCode(secret, requestId, salt, purpose)`
  - `hashCustodyCode(salt, purpose, code)`
  - `verifyCustodyCodeHash(salt, purpose, code, expectedHash)`
  - `initCustodyCodes(secret, requestId, delivery)`
- `local-server/routes/custody.ts`:
  - `GET /api/requests` — returns requests where the authenticated user is `donorId`, `volunteerId`, or `org.ownerId` (or `admin` for moderation overview without private chat/codes).
  - `GET /api/requests/:id` — returns `RequestDetailView` with **strict participant auth** and **conditional address redaction** (Section 3.2).
  - `GET /api/requests/:id/codes` — returns only the code the caller is authorized to show (or `{}`).
  - `POST /api/requests/:id/init-codes` (or helper called automatically when `status` enters `pending`/`accepted` if `codeSalt` isn't set yet — ensures seamless compatibility with Phase 5's `accept` endpoint!).
  - `POST /api/requests/:id/verify-pickup` — volunteer enters donor's pickup code.
  - `POST /api/requests/:id/verify-delivery` — volunteer (or self-delivering donor) enters org's delivery code.

---

## 3. Phase 7 (Flow 7) — Participant-Only Real-Time Chat & Address Privacy

### 3.1 Participant-Only Real-Time Chat

**Strict Authorization Rule:**
A user `caller` can read or post `Message` records for `requestId` **if and only if**:
1. `caller.id === request.donorId`, **OR**
2. `caller.id === org.ownerId` (where `org.id === request.orgId`), **OR**
3. `caller.id === request.volunteerId` (when a volunteer is assigned).

- Any other authenticated user — including other donors, other volunteers, other organisations, and unauthenticated users — receives **`403 Forbidden`** (or `401` if unauthenticated).
- Chat is blocked if `request.status === 'cancelled'` for new writes (`409` or `400`), while existing history remains readable to participants.

**Message Validation (`shared/schemas.ts`):**
- `sendMessageSchema`: `text` trimmed, `1`–`500` chars, **blocks government IDs** via `findGovernmentId(text)` so Aadhaar/PAN numbers cannot be leaked in chat.

**Local Server Endpoints (`local-server/routes/chat.ts`):**
- `GET /api/requests/:id/messages` — participant-checked list sorted ascending by `createdAt`.
- `POST /api/requests/:id/messages` — participant-checked create; determines `senderRole` server-side from the caller's role on that `Request` (never trusts client-supplied `senderRole`); broadcasts to active SSE subscribers for `requestId`.
- `GET /api/requests/:id/events` — **Server-Sent Events (SSE)** stream:
  - Authenticates via `Authorization: Bearer <token>` or short-lived HMAC-signed stream token `?streamToken=...` (since browser `EventSource` cannot set custom `Authorization` headers; we mint a 5-minute request-scoped `streamToken` via `POST /api/requests/:id/stream-token` after checking participant auth!).
  - Emits `message` events (new `Message`) and `request` events (status/timeline/attempts updates) immediately to connected participants.

**AWS Amplify Gen 2 Real-Time Design (`amplify/`):**
- Keep `Message` model authorization restricted so clients **cannot** directly `list` or `subscribe` to arbitrary `Message` records without participant verification.
- Add custom AppSync operations in `amplify/data/resource.ts` backed by `secureApi`:
  - `getRequestDetail(requestId)`
  - `getRequestCodes(requestId)`
  - `verifyPickupCode(requestId, code)`
  - `verifyDeliveryCode(requestId, code)`
  - `listRequestMessages(requestId)`
  - `sendRequestMessage(requestId, text)`
- For real-time AWS updates: use an AppSync custom mutation `publishRequestMessage` + `@aws_subscribe(mutations: ["sendRequestMessage"])` subscription (`onRequestMessage(requestId)`) gated by an AppSync subscription resolver / custom authorizer verifying the subscriber is one of `(donorId, volunteerId, org.ownerId)`.

### 3.2 Exact Donor Address Privacy Gate

**Server-Side Enforcement Rule:**
Where exact donor location (`listing.addressPrivate`, `listing.lat`, `listing.lng`) may exist in storage (`Listing` / `ListingPrivate`):
1. **Public / Matching / Unassigned Feeds (`GET /api/listings`, `GET /api/matches`, `GET /api/requests` before acceptance):**
   - `addressPrivate`, `lat`, and `lng` are **always stripped**; only coarse `listing.area` (e.g., `"Jubilee Hills"`) is shown.
2. **Assigned Volunteer Reveal (`GET /api/requests/:id`):**
   - Exact donor pickup address (`donorAddressPrivate`, `donorLat`, `donorLng`) is included **if and only if**:
     - `caller.id === request.donorId` (donor always sees their own address), **OR**
     - `caller.id === request.volunteerId` **AND** `request.delivery === 'volunteer'` **AND** `(request.status === 'accepted' || request.status === 'picked_up')`.
   - **Never revealed** to:
     - Any other volunteer (even before acceptance or after another volunteer accepts)
     - Any other donor
     - The organisation (`org.ownerId` only needs `listing.area`; for self-delivery, the donor brings the item to `org.address`)
     - The assigned volunteer **after** `delivered` or `cancelled` (or before `accepted`).

---

## 4. UI & UX Design (Strictly Following [`docs/DESIGN.md`](DESIGN.md))

All new UI uses the Pochampally ikat palette (`Wash #EEF0F7` ground, `Neel #24337A` structure/primary, `Manjistha #B23A2E` errors/attempts warning, `Haldi #E3A92B` active step, `Neem #3C7A4C` verified/delivered), `Anek Telugu Variable` (`type-display`, `type-heading`, `type-compact`), sentence-case copy, `1px` `#D5DAEA` rules, and white `Panel` tiles only for actionable objects.

### 4.1 New Route & Page: `/requests/:id` (`src/pages/RequestDetailPage.tsx`)
Desktop (`>= 1024px`): 12-column grid — left 7 columns for **Custody Timeline + Active Code/Entry Panel**, right 5 columns for **Participant Chat + Item/Handoff Summary**.
Phone (`< 1024px`): single stacked column in order:
1. **Header & Status (`PageHeader` + `Badge`):** Item title, org name, delivery mode (`Volunteer pickup` vs `Self-delivery`), and current status diamond (`Badge`).
2. **Conditional Address Notice (`Notice`):**
   - For assigned volunteer when `accepted` or `picked_up`: white `Panel` showing the donor's exact pickup address + coarse locality, with a quiet note: *"Shown only while this pickup is active."*
   - For unassigned volunteer / org / before acceptance: shows only coarse locality (e.g., `Jubilee Hills, Hyderabad`) — exact address never rendered or fetched.
3. **Chain of Custody Panel (`src/components/CustodyTimeline.tsx`):**
   - **Role-aware Code Card:**
     - Donor (during `accepted`): displays large monospace 6-digit **Pickup code** (`type-display` digits, spaced `tracking-[0.2em]`) with prompt: *"Show this code to the volunteer at pickup."*
     - Organisation (during `accepted`/`picked_up`, or `pending` for self-delivery): displays 6-digit **Delivery code** with prompt: *"Show this code at handoff."*
     - Volunteer (during `accepted` or `picked_up`) or Self-delivering Donor: shows a clean 6-digit code input (`inputMode="numeric"`, `maxLength={6}`) + remaining attempts indicator (`5 attempts left` → turns `Manjistha` when `<= 2` or locked at `0`).
   - **Vertical Timeline:** Numbered/diamond-marked steps (`Reserved` → `Volunteer accepted` → `Picked up` → `Delivered`) with timestamps and actor roles.
   - **Completion Feedback:** On `delivered`, updates `SetuBar` progress immediately and shows plain active confirmation (*"Delivered — 12 items added to received count"*).
4. **Real-Time Participant Chat (`src/components/RequestChat.tsx`):**
   - `Panel` with live SSE connection status dot (`Neem` when connected), chronological message rows (sender role tag in `type-compact`, timestamp, plain text), and a mobile-friendly bottom input bar with send button.
   - Clear error notice if a message fails validation (e.g., government ID number detected).

### 4.2 Navigation Entry Points (Minimal Changes to Existing Pages)
- Add route `<Route path="/requests/:id" element={<RequestDetailPage />} />` in `src/App.tsx`.
- Add a clean **"Requests & handoffs"** list section (or link rows) on `DonorHome.tsx`, `VolunteerHome.tsx`, and `OrgDashboard.tsx` using `GET /api/requests` so any participant can tap a request and jump straight to `/requests/:id` without waiting for Phase 4–5 UI changes.
- Add `requests` methods (`listRequests`, `getRequest`, `getRequestCodes`, `verifyPickupCode`, `verifyDeliveryCode`, `listMessages`, `sendMessage`, `getStreamToken`) to `src/lib/api.ts`.

---

## 5. Step-by-Step Build Sequence

1. **Step 1 — Shared Custody Crypto & Schemas (`shared/`)**
   - Add `shared/custody.ts` (salted SHA-256 hashing, HMAC-derived 6-digit codes, `timingSafeEqual`, `MAX_CUSTODY_ATTEMPTS = 5`).
   - Update `shared/types.ts` (`RequestDetailView`, `CustodyCodesResponse`) and `shared/schemas.ts` (`verifyCodeSchema`, `sendMessageSchema` with ID-number guard).
2. **Step 2 — Local Server Custody & Chat Routes (`local-server/`)**
   - Add `local-server/routes/custody.ts` (listing/filtering participant requests, strict `RequestDetailView` with address redaction, `/codes`, `/verify-pickup`, `/verify-delivery`, `NeedItem`/`Need`/`VolunteerProfile` updates).
   - Add `local-server/routes/chat.ts` (participant-checked `GET/POST /messages`, short-lived HMAC `stream-token`, SSE `/events` stream).
   - Wire both into `local-server/app.ts` and ensure `local-server/store.ts` persists `requests` and `messages` cleanly.
3. **Step 3 — Amplify Gen 2 Lambda Parity (`amplify/`)**
   - Add custom mutations/queries (`getRequestDetail`, `getRequestCodes`, `verifyPickupCode`, `verifyDeliveryCode`, `listRequestMessages`, `sendRequestMessage`) in `amplify/data/resource.ts`.
   - Implement matching handlers in `amplify/functions/secure-api/handler.ts` using DynamoDB conditional updates (`attempts < 5` and expected status check) and participant guards.
   - Verify `npm run typecheck` (`tsc --noEmit && tsc --noEmit -p amplify`).
4. **Step 4 — Frontend API, Custody Timeline, Real-Time Chat & Request Detail Page (`src/`)**
   - Extend `src/lib/api.ts` and add `src/components/CustodyTimeline.tsx`, `src/components/RequestChat.tsx`, `src/pages/RequestDetailPage.tsx`.
   - Add `/requests/:id` route in `src/App.tsx` and "Active handoffs" links on `DonorHome.tsx`, `VolunteerHome.tsx`, `OrgDashboard.tsx`.
5. **Step 5 — Automated Security & Integration Tests (`tests/phase6-7.test.ts`)**
   - Run all unit + HTTP integration tests, `npm run typecheck`, `npm run build`, and browser walkthrough on both `1280×860` and `375×812`.

---

## 6. Test Matrix (`tests/phase6-7.test.ts`)

### Chain of Custody (Flow 6)
1. **Hash-only persistence:** Created/initialized `Request` stores `pickupCodeHash`, `deliveryCodeHash`, and `codeSalt`, with **zero plaintext codes** anywhere in `store.getState().requests`.
2. **Role-scoped code visibility:**
   - Volunteer delivery: Donor sees `pickupCode` (not `deliveryCode`), Org sees `deliveryCode` (not `pickupCode`), Volunteer sees neither (`{}`).
   - Self-delivery: Org sees `deliveryCode`; Donor sees neither.
3. **Volunteer 2-step custody flow:**
   - Donor cannot verify pickup code (`403`); unassigned volunteer cannot verify (`403`).
   - Assigned volunteer enters wrong pickup code → `attempts` increments (`1`), status stays `accepted`.
   - Assigned volunteer enters valid pickup code → status becomes `picked_up`, `attempts` resets to `0`, timeline records `picked_up`.
   - Volunteer cannot skip straight to delivery before `picked_up` (`409`).
   - Assigned volunteer enters valid delivery code → status becomes `delivered`, `Listing.status === 'donated'`, `NeedItem.quantityReceived` increases by `listing.quantity`, `Need.status` becomes `'fulfilled'` when satisfied, and `VolunteerProfile.hours` increases.
4. **Donor self-delivery 1-step custody flow:**
   - Org gives delivery code to donor; donor verifies delivery code → status becomes `delivered`, `Listing.status === 'donated'`, `NeedItem.quantityReceived` updates, no volunteer hours added.
5. **5-attempt lockout:**
   - Submitting 5 wrong codes increments `attempts` to `5`; the 6th attempt (even with the correct code!) is rejected with `423 Locked`.
   - Malformed non-6-digit codes return `400` without consuming attempts.

### Real-Time Chat & Address Privacy (Flow 7)
6. **Participant-only chat read/write isolation:**
   - Donor, assigned volunteer, and org owner can read and send messages on their `Request`.
   - Another authenticated donor, another volunteer, another org owner, or unauthenticated user calling `GET /messages`, `POST /messages`, `POST /stream-token`, or `GET /events` receives `403` / `401`.
   - Chat messages containing Aadhaar/PAN numbers are rejected (`400`).
7. **Real-time SSE delivery:**
   - Connected participant SSE stream receives `message` and `request` events immediately when another participant posts a message or verifies a custody code.
8. **Donor exact address privacy:**
   - Before `accepted` (`status === 'pending'`), no volunteer (and no org) receives `donorAddressPrivate`, `donorLat`, or `donorLng` in `/api/listings` or `/api/requests/:id`.
   - After `accepted` (`status === 'accepted' | 'picked_up'`), **only** the assigned volunteer (`volunteerId`) and the donor themselves receive `donorAddressPrivate`, `donorLat`, `donorLng`.
   - Other volunteers, other donors, and the organisation still see only the coarse `area`.
   - After `delivered` or `cancelled`, the exact donor address is redacted again from the volunteer view.
