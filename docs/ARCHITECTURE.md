# Cape of Care (Donation & Volunteer Coordination Platform) — Architecture

> **Region:** `ap-south-1` (Mumbai) · **Scope:** India (Hyderabad demo seed) · **Stack:** React + TypeScript + Vite + Tailwind CSS + AWS Amplify Gen 2

---

## 1. Product Invariants & Safety Rules

1. **Allowed Item Categories Only:**
   `clothes`, `books`, `toys`, `stationery`, `blankets`, `utensils`.
   **Strictly prohibited:** money/cash, cooked/perishable food, medicines/medical supplies. Enforced both in UI validators and server-side Zod schemas / AI prompts.
2. **Account Roles:**
   - `donor`: lists unused items, chooses `donor` (self-delivery) or `volunteer` pickup, chats on active requests.
   - `volunteer` (**18+ attestation required**): sets help type (`delivery`, `time`, `both`), Hyderabad area, free slots, skills; accepts delivery tasks; books volunteer sessions. One Cognito/local user account can hold **both** `donor` and `volunteer` roles.
   - `organisation` (**adult staff only**): registers an orphanage/NGO (initially `status: pending`), posts needs and sessions once approved, approves volunteers for sessions, confirms deliveries and volunteer hours.
   - `admin`: approves/rejects organisations, removes bad content, runs AI-assisted moderation/triage. **Nobody can self-assign `admin`**.
3. **Safety & Privacy:**
   - No photos of children and no government ID numbers (Aadhaar, PAN, Voter ID, etc.) anywhere in uploads or text.
   - Private S3 storage with short-lived presigned URLs, MIME allowlist (`image/jpeg`, `image/png`, `image/webp`), and max file size (`5 MB`).
   - Exact donor address/coordinates are **hidden** from general views and revealed **only to the assigned volunteer after `Request.status === 'accepted'`** (or self-delivery participants as needed for handoff).
   - Real-time chat messages on a `Request` are readable and writable **only by the request's participants** (donor, organisation owner, assigned volunteer).

---

## 2. One Website, Three Ways to Run (AWS, Local, In-Browser Demo)

The hosted site runs on AWS, and also carries a demo: the local server running inside the visitor's browser (`src/demo/`, see [DEPLOYMENT.md](DEPLOYMENT.md), Part 4.6). To make that possible, the codebase separates **domain/server logic** from **transport/cloud bindings** while keeping the AWS Amplify Gen 2 backend (`amplify/`) first-class and production-ready for `ap-south-1`.

```text
+-------------------------------------------------------------------+
|  React + TypeScript + Vite + Tailwind CSS (Mobile-First SPA)      |
|  - Pages, Role Switcher, Custody Timeline, Real-Time Chat, Maps   |
+---------------------------------+---------------------------------+
                                  |
                 Runtime Adapter (src/lib/api.ts)
          +-----------------------+-----------------------+
          | VITE_RUNTIME_MODE=aws                         | VITE_RUNTIME_MODE=local
          v                                               v
+-------------------------------+       +-----------------------------------+
| AWS Amplify Gen 2 (ap-south-1)|       | Local Dev API Server (Node/HTTP)  |
| - Cognito User Pool + Groups  |       | - Local JWT/Session + Role Guards |
| - AppSync GraphQL + Subs      |       | - JSON File Store + Atomic Lock   |
| - DynamoDB (ConditionalWrite) |       | - SSE / Polling Real-Time Chat    |
| - Lambda Custom Resolvers     |       | - Deterministic AI/Geo/Moderation |
| - S3 Private Bucket           |       |   Simulators + Local File Store   |
| - Bedrock Converse (Nova Lite)|       |   (same Zod & Authz logic!)       |
| - Rekognition / Location v2   |       +-----------------------------------+
| - EventBridge Scheduler       |
+-------------------------------+
```

### Why a Real Local HTTP Backend (`local-server/`) Instead of Browser-Only Storage?
- **True Server-Side AuthZ Testing:** Integration tests and multi-tab browser tests actually hit HTTP endpoints that enforce role checks, unapproved-org blocks, participant-only chat, and address redaction.
- **Atomic Concurrency Simulation:** Conditional writes (`acceptDeliveryTask`, `reserveListing`) run against a single-writer server mutex/version check mirroring DynamoDB `ConditionExpression`.
- **Zero Lock-In:** Both `amplify/functions/*` and `local-server/` import shared domain validators, custody hashing, Haversine/matching helpers, and strict JSON schemas from a shared TypeScript core.

---

## 3. AWS Service Mapping (`ap-south-1`)

| Capability | AWS Service / SDK | Configuration / Notes |
|---|---|---|
| Frontend Hosting | AWS Amplify Hosting | Built from `dist/`, env `VITE_RUNTIME_MODE=aws` |
| Auth & RBAC | Amazon Cognito User Pools | Email login; groups: `admin`, `donor`, `volunteer`, `organisation`; `postConfirmation` trigger blocks self-`admin` |
| API & Real-Time | AWS AppSync (GraphQL) | Cognito User Pool default auth + IAM for Lambdas; the `onTripSignal` subscription for live trips; chat and status refresh every 4 seconds |
| Database | Amazon DynamoDB (via Amplify Data) | Conditional writes via Lambda using `@aws-sdk/lib-dynamodb` for atomic claims & attempt counters |
| Media Storage | Amazon S3 (Amplify Storage) | Private bucket; `listings/`, `handoffs/`, `certificates/` and `voice/`, one folder per person; short-lived links only |
| Image Moderation | Amazon Rekognition | `@aws-sdk/client-rekognition` → `DetectModerationLabels` (`MinConfidence: 60`), `DetectFaces` and `DetectText` (children and ID documents) |
| Generative AI | Amazon Bedrock Converse API | `@aws-sdk/client-bedrock-runtime` → `ConverseCommand`, model from `BEDROCK_MODEL_ID` (`apac.amazon.nova-lite-v1:0`). **No Bedrock Agents Classic.** |
| Maps, Places, Routes | Amazon Location Service v2 | MapLibre GL JS (`GetStyleDescriptor`), `@aws-sdk/client-geo-places`, `@aws-sdk/client-geo-routes` (`CalculateRoutesCommand`) |
| Pickup Timeouts | Amazon EventBridge Scheduler | `@aws-sdk/client-scheduler` → one-shot `at(...)` schedules targeting timeout Lambda |
| Live tracking | Amazon Location Service trackers & geofences, Amazon EventBridge | Positions kept 30 days; arrival events go to the `trip-events` Lambda; `trip-watchdog` runs every minute |
| Voice & Email | Amazon Transcribe & Amazon SES | `te-IN`, `hi-IN`, `en-IN` transcription; urgent-need alerts via verified SES sender |

**Cost Guardrail:** No NAT Gateways, no EC2, no RDS, no App Runner, and no provisioned capacity. All selected AWS services are pay-per-request / serverless.

---

## 4. Data Schema & Authorization Matrix

### Models (12 of 17)

The main entities and their key fields are below. The other five are `OrganisationPrivate` (phone and certificate), `ListingPrivate` (pickup address), `PlacePin` (exact spots), `Notification` and `Report`. The full definitions are in `amplify/data/resource.ts` and `shared/types.ts`.

1. **`User`**
   - `id: string` (Cognito `sub` / local user ID)
   - `email: string`
   - `roles: ('donor' | 'volunteer' | 'organisation' | 'admin')[]`
   - `name: string`
   - `area: string` (Hyderabad locality, e.g., `Madhapur`, `Banjara Hills`)
   - `addressLine?: string` (**sensitive**: stripped from public/non-assigned responses)
   - `lat?: number`, `lng?: number` (**sensitive** exact coordinates for donor pickups; only coarse area shown publicly)
   - `adultConfirmed: boolean`
   - `isDemo?: boolean`

2. **`VolunteerProfile`**
   - `userId: string` (PK)
   - `helpTypes: ('delivery' | 'time' | 'both')[]`
   - `freeSlots: string[]` (e.g., `['sat_am', 'sun_pm', 'weekday_eve']`)
   - `skills: string[]` (e.g., `['teaching', 'sorting', 'two_wheeler', 'first_aid']`)
   - `hours: number` (confirmed hours total)
   - `adultConfirmed18Plus: boolean` (must be `true` to activate)
   - `isDemo?: boolean`

3. **`Organisation`**
   - `id: string`
   - `ownerId: string` (User `id`)
   - `name: string`
   - `registrationType: 'cci' | 'trust' | 'society' | 'section8'`, `registrationNumber: string`, `darpanId?: string`
   - `verification?` (which of the three checks the admin made)
   - `area: string`
   - `address: string`
   - `lat: number`, `lng: number`
   - `status: 'pending' | 'approved' | 'rejected'`
   - `reviewedBy?: string`, `reviewedAt?: string`, `rejectionReason?: string`
   - `isDemo?: boolean`

4. **`VolunteerApproval`**
   - `id: string` (`${orgId}#${userId}`)
   - `orgId: string`
   - `userId: string`
   - `status: 'pending' | 'approved' | 'rejected'`
   - `reviewedAt?: string`

5. **`Need`**
   - `id: string`
   - `orgId: string`
   - `title: string`
   - `urgency: 'low' | 'medium' | 'high'`
   - `status: 'draft' | 'open' | 'fulfilled' | 'closed'`
   - `createdAt: string`
   - `isDemo?: boolean`

6. **`NeedItem`**
   - `id: string`
   - `needId: string`
   - `orgId: string`
   - `category: AllowedCategory`
   - `title: string`
   - `quantityWanted: number`
   - `quantityPledged: number`
   - `quantityReceived: number`

7. **`Listing`**
   - `id: string`
   - `donorId: string`
   - `photoKeys: string[]` (private S3 keys)
   - `category: AllowedCategory`
   - `condition: 'new' | 'like_new' | 'good' | 'fair'`
   - `quantity: number`
   - `title: string`
   - `description: string`
   - `area: string`
   - `pickupSlot?: string`
   - `addressPrivate?: string` (never exposed in list/search APIs)
   - `lat?: number`, `lng?: number` (only returned to assigned volunteer after acceptance)
   - `status: 'draft' | 'available' | 'reserved' | 'donated' | 'removed'`
   - `createdAt: string`
   - `isDemo?: boolean`

8. **`Request`**
   - `id: string`
   - `listingId: string`
   - `needItemId: string`
   - `orgId: string`
   - `donorId: string` (denormalized for fast participant auth checks)
   - `delivery: 'donor' | 'volunteer'`
   - `volunteerId?: string`
   - `status: 'pending' | 'accepted' | 'picked_up' | 'delivered' | 'cancelled'`
   - `meetingPlace?: string`
   - `meetingTime?: string`
   - `pickupCodeHash?: string` (`sha256(salt + ":" + code)`)
   - `deliveryCodeHash?: string` (`sha256(salt + ":" + code)`)
   - `codeSalt?: string`
   - `attempts: number` (max `5`)
   - `timeoutScheduleName?: string`
   - `timeline: { status: string; at: string; actorRole: string; note?: string }[]`

9. **`Session`**
   - `id: string`
   - `orgId: string`
   - `title: string`
   - `skills: string[]`
   - `startsAt: string`
   - `hours: number`
   - `seats: number`
   - `seatsBooked: number`

10. **`Booking`**
    - `id: string`
    - `sessionId: string`
    - `orgId: string`
    - `userId: string`
    - `status: 'booked' | 'attended' | 'cancelled'`
    - `hoursConfirmed: number`

11. **`Certificate`**
    - `id: string` (UUID / short verify token)
    - `userId: string`
    - `volunteerName: string` (cached for minimal public verify payload)
    - `hours: number`
    - `issuedAt: string`

12. **`Message`**
    - `id: string`
    - `requestId: string`
    - `senderId: string`
    - `senderRole: 'donor' | 'volunteer' | 'organisation'`
    - `text: string`
    - `createdAt: string`

---

## 5. Server-Side Authorization Matrix

| Operation | Allowed Actors | Server Enforcement |
|---|---|---|
| Self-assign `admin` role | **Nobody** | Rejected in Cognito `postConfirmation`, the `assignSelfRoles` mutation, and local auth API |
| Approve / Reject `Organisation` | `admin` only | Group check (`admin`) before updating `Organisation.status` |
| Remove bad `Listing` / `Need` | `admin` (or owner for own draft) | Group check (`admin`) sets `Listing.status = 'removed'` |
| Create `Need`, `NeedItem`, `Request`, `Session` | `organisation` owner **with `status === 'approved'`** | Lambda verifies `org.ownerId === callerId && org.status === 'approved'` |
| Reserve `Listing` / Create `Request` | Approved `organisation` owner | Atomic conditional write: `Listing.status === 'available'` → `'reserved'` |
| Accept volunteer `Request` | User with `volunteer` role + `adultConfirmed18Plus === true` | Atomic conditional write: `Request.status === 'pending' && Request.delivery === 'volunteer' && attribute_not_exists(volunteerId)` |
| Verify Pickup / Delivery Code | Assigned `volunteer` (pickup & delivery) or `donor` (self-delivery delivery code) | Compares `sha256(salt + code)` in constant time; increments `attempts` atomically; locks at `attempts >= 5` |
| Read an unapproved `Organisation` | Its owner, or `admin` | `listOrganisationsView` returns only approved homes to everyone else, without the review notes |
| Read `Listing` exact address/coords | `donor` (owner) OR assigned `volunteer` when `Request.status in ['accepted', 'picked_up']` | Stripped from all public list/match payloads |
| Read / Write `Message` | `donorId`, `org.ownerId`, or `volunteerId` on that `Request` | Rejected with `403 Forbidden` for any other authenticated user |
| Public `/verify/:certificateId` | Public (unauthenticated) | Returns **only** `{ volunteerName, hours, issuedAt }` |

## Trust rules (Cedar)

Who may do what is written once, as Cedar policies, in `shared/policies/capeofcare.cedar` (Cedar is AWS's open-source authorization language). `shared/server/policy.ts` loads the file with `@cedar-policy/cedar-wasm`, builds the person and the home as Cedar entities, and asks `isAuthorized` before every sensitive action: listing an item, claiming a pickup, registering a home, posting a need, reserving an item, approving a volunteer and approving a home. It fails closed: if Cedar errors, the action is refused. A refusal returns the policy id (for example `id-not-checked`) and a plain-language message.

| Policy | Rule |
|---|---|
| `email-not-verified` | Confirm your email before giving, collecting, posting or registering a home |
| `id-not-checked` | A partner home must have seen a volunteer's photo ID in person before their first pickup |
| `new-volunteer-limit` | One pickup at a time until 2 deliveries or 4 hours confirmed by homes |
| `volunteer-id-not-seen` | Staff must tick "I saw their photo ID" to approve a volunteer |
| `home-checks-incomplete` | An admin approves a home only after checking its certificate, registration number and phone |
| `no-self-approval` | Nobody approves their own home |
| `account-suspended` | A suspended account can do nothing |
| `location-consent-required` | Claiming a pickup needs consent to share live location until delivery |
| `handoff-photo-required` | Pickup and delivery codes are accepted only after a photo of the item |
| `volunteer-under-review` | Three or more open trip warnings pause new claims until an admin reviews them |

**Live trips.** A `Trip` is a Cedar resource with the volunteer, donor and home, and whether it is active and before pickup. Permit policies decide who sees what:

- The volunteer always sees their own trip.
- The donor sees the live position only before pickup.
- The home sees it only after pickup.
- Admins see everything and resolve warnings.
- Everyone else is refused.

The trip rules themselves are pure functions in `shared/geo.ts`, shared by the local server and the Lambdas. They cover phases, arrival time, impossible jumps, handoff distance and the lost-signal watchdog.

Homes give their registration type (Child Care Institution under the JJ Act, trust, society or Section 8 company), registration number, optional NGO Darpan ID, a phone number and a certificate. The phone and certificate are visible to admins only. On AWS (Amplify) the Lambdas enforce the same rules in code. A later step could load this file into Amazon Verified Permissions.
