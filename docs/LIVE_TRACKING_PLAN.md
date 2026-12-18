# Live delivery tracking: implementation plan

Status: **built (Phases 1 to 4).** The rest of this document is the original plan; this section says what was built and where it differs.

## What was built

- **Phase 1, live trip.**
  - Claiming a pickup asks for consent to share live location.
  - The volunteer's phone sends positions from the delivery page.
  - The trip moves through its phases, with an arrival time.
  - The donor, home and admin follow it on a live card and map.
- **Phase 2, accountability.**
  - Lost signal, long stop, moving away from the home, impossible jump and far-away code are flagged.
  - Admins see a **Live deliveries** tab with route replay and resolve warnings there.
  - Three open warnings pause new claims (Cedar).
- **Handoff photos** (added at your request).
  - The volunteer photographs the item at pickup and again at the home.
  - Neither code is accepted without its photo (Cedar `handoff-photo-required`).
  - Each photo is checked like listing photos: no faces (children may be around), no ID documents, nothing unsafe.
  - The donor, the home and admins see both photos on the delivery page, with "Confirmed at the spot" when the phone was near the confirmed pin.
- **Phase 3, exact spots and AWS.**
  - Donors (account page) and homes (dashboard) confirm a pin. The pin comes from the address (Amazon Location Places when on), "Use where I am now", or nudging.
  - On AWS (Amplify): tracker, geofences, the `trip-events` and `trip-watchdog` Lambdas and the `onTripSignal` subscription (see "Path B" below and DEPLOYMENT.md Part 10).
  - The local server can also store positions in an Amazon Location tracker, behind `LOCAL_USE_AWS_TRACKING=true` (development only).
- **Phase 4, native app.** This is a Capacitor wrapper (`capacitor.config.ts`). Inside the app, `src/lib/nativeLocation.ts` uses `@capacitor-community/background-geolocation`, so location keeps flowing with the screen off. See "Building the Android app" below.
- **Demo drive.** In demo mode the volunteer (or an admin) can press **Demo drive** to move the volunteer to the next stop. It runs faster than real time, so its points skip the speed check. Real trips never use it.

### Decisions taken

You didn't pick, so the recommended options were used:

1. A code entered far from the pin is **flagged, not blocked**.
2. After pickup the donor sees **phase and arrival time only**; the home sees the live position.
3. **All phases** were built.

Change any of these in `shared/policies/capeofcare.cedar` (visibility) or `local-server/tracking.ts` (`recordHandoff`).

### Building the Android app (Phase 4)

You need Android Studio and the deployed HTTPS site (DEPLOYMENT.md Part 7).

```bash
CAPACITOR_SERVER_URL=https://<your-domain> npm run app:sync   # first time: npx cap add android
npm run app:open                                              # opens Android Studio
```

In `android/app/src/main/AndroidManifest.xml`, add these permissions:

- `ACCESS_FINE_LOCATION`
- `ACCESS_COARSE_LOCATION`
- `ACCESS_BACKGROUND_LOCATION`
- `FOREGROUND_SERVICE`
- `FOREGROUND_SERVICE_LOCATION`
- `POST_NOTIFICATIONS`

The plugin's README has the exact lines. Then build an APK from Android Studio. While sharing, Android shows a persistent "Sharing your location until you deliver the item" notification; that is required and intended.

### Where the code is

| Area | Files |
|---|---|
| Rules (pure, shared) | `shared/geo.ts` |
| Who sees what | `shared/policies/capeofcare.cedar` (trip policies), `shared/server/policy.ts` |
| Local server | `local-server/tracking.ts`, `local-server/routes/trips.ts`, `routes/custody.ts`, `routes/requests.ts`, `timeouts.ts` (watchdog every 30 s) |
| Local server with AWS (development) | `shared/server/awsTracking.ts` |
| AWS (Amplify) | `amplify/functions/shared/trips.ts`, `functions/secure-api/tracking.ts`, `functions/trip-events/`, `functions/trip-watchdog/`, `data/publishTripSignal.js`, `data/onTripSignal.js`, `backend.ts` |
| Screens | `src/lib/useTripSharing.ts`, `src/lib/nativeLocation.ts`, `src/components/LiveTripCard.tsx`, `LiveMap.tsx`, `HandoffPhoto.tsx`, `LocationConsentDialog.tsx`, `PinPicker.tsx`, `AdminTools.tsx` (`LiveTripsTab`) |
| Tests | `tests/geo.test.ts`, `tests/tracking.test.ts` |

## Goal

While a volunteer carries an item, the donor and the home see where it is and when it will arrive, the way a food delivery app shows its rider. Every trip leaves a record, so the volunteer is accountable for it:
- where the trip went;
- whether each handoff happened at the right place;
- any gaps or long stops.

What already exists and stays:
- The 6-digit pickup and delivery codes remain the real proof that an item changed hands. Location supports the codes, it does not replace them.
- The pickup deadline still applies (a claimed pickup returns to the feed if not confirmed in time).
- Chat stays as it is.
- The live stream that chat already uses on the delivery page (Server-Sent Events, with a polling fallback) will carry the location updates too.

## What people will see

### The trip, step by step (shown to everyone on the delivery page)

```
 Volunteer      On the way     Arrived at      Picked up     On the way      Arriving     Delivered
 assigned  ──▶  to pickup  ──▶ donor's door ──▶ (code)   ──▶ to the home ──▶ (< 500 m) ──▶ (code)
```

Arrival steps are detected from location. "Picked up" and "Delivered" still need the codes.

### Volunteer: trip mode

- **When claiming a pickup**, one consent screen says:
  - what is shared (live location);
  - who sees it (the donor until pickup, the home after pickup, and admins);
  - when it stops (at delivery or cancellation, never outside a trip).
  - Claiming needs this consent.
- **On the delivery page, a full-width trip view:**
  - the map, the next stop and its address;
  - **Navigate**, which opens Google Maps or Apple Maps with the destination;
  - a "Sharing live location" indicator;
  - the code entry.
- **While the trip is on:**
  - the phone screen stays awake (Screen Wake Lock);
  - if the volunteer switches away from Cape of Care, a reminder says to keep it open while delivering;
  - points recorded with no signal are queued and sent when the connection returns.

### Donor and home: live card

- A status stepper, "Arriving in about 12 minutes" and "Updated 8 seconds ago". After 2 minutes with no update it says "Last seen 3 minutes ago, near Ameerpet metro".
- A map with the volunteer's marker moving smoothly between updates, the road route, and the pickup and drop-off pins.
- Call (through chat) and **Report a problem**, as today.

### Admin: live deliveries tab

- All active trips on one map, with any warnings (see "Accountability rules").
- For each finished trip: a replay of the route and a summary (distance, time, where each code was entered).

## Who sees what

Enforced by new Cedar policies, the same way as the trust rules:
- a `ViewLiveLocation` action whose context is the trip phase;
- an `UpdateLocation` action that only the assigned volunteer may take, and only while the trip is active.

| Trip phase | Donor | Home | Admin | Volunteer |
|---|---|---|---|---|
| Assigned, until arrived at the donor | Live position and ETA to their door | Phase and ETA | Everything | Own |
| Picked up, until delivered | Phase and ETA only (**decision 2**) | Live position and ETA | Everything | Own |
| Delivered or cancelled | Trip summary, no route | Trip summary | Full route for 30 days | Own route |

Nobody sees a volunteer's location outside an active trip. After 30 days the raw points are deleted and only the trip summary stays. This also keeps us on the right side of India's data protection law (DPDP Act 2023): explicit consent, one stated purpose, and limited retention.

## Accountability rules

A sweep runs every 30 seconds over active trips. Each rule adds a **trip flag** (stored, shown to admins, and listed in the trip summary) and notifies the right people.

| Flag | When | Who is told |
|---|---|---|
| `signal_lost` | No update for 5 minutes on an active trip | Volunteer ("Open Cape of Care to keep sharing") |
| | No update for 15 minutes | Home and admin |
| `stopped` | Picked up, has moved less than 100 m in 20 minutes, and is more than 500 m from the home | Home and admin |
| `off_route` | Picked up, and the distance to the home has kept growing for 10 minutes | Admin |
| `impossible_jump` | Two updates imply more than 120 km/h (a sign of a faked location) | Admin; the point is discarded |
| `handoff_far` | A code was entered more than 300 m from the confirmed pickup or drop-off spot | Admin, and noted in the timeline (**decision 1**: flag or block) |

On top of the flags:
- **Location-verified handoffs.** When the volunteer enters a code, the phone sends its position. The timeline then says "Picked up, location verified" or "Picked up 1.2 km from the donor's address".
- **Reliability record.** Each volunteer has:
  - completed trips;
  - on-time rate (delivered within the expected time plus a margin);
  - open flags.

  These appear in the volunteer's trust checks. A new Cedar rule, `volunteer-under-review`, stops someone with 3 or more unresolved flags from claiming until an admin reviews them.
- **Honest limit:** a determined person can fake GPS with a mock-location app. Location is evidence, not proof. The codes, the plausibility checks above and admin review together make cheating hard, not impossible.

## Exact addresses (needed for arrival detection)

Today a donor's and a home's coordinates are the centre of their neighbourhood, not their door. Arrival detection and the handoff checks need the real spot:

1. When someone saves a pickup or home address, we look it up with **Amazon Location Places Geocode** and show a map pin.
2. They drag the pin to their gate and confirm. Many Indian addresses are informal, so we don't trust the address lookup alone.
3. The pin is stored privately (never public) and is only used for trips.

Existing accounts without a pin are asked to confirm one before their next delivery. Until they do, arrival detection falls back to the neighbourhood centre with a wider radius, and handoffs are not flagged.

## Technical design

### Data

New fields and collections, in `shared/types.ts`, the local store and the Amplify models:
- **`User.pin` and `Organisation.pin`:** `{ lat, lng, source: 'geocode' | 'manual', confirmedAt }`, private.
- **`Request.trip`:**
  - `phase`;
  - `lastPoint` `{ lat, lng, accuracy, at }`;
  - `etaMinutes` and `etaAt`;
  - `distanceTravelledKm`, `startedAt`, `endedAt`;
  - `flags: TripFlag[]`;
  - `pickupCheck` and `deliveryCheck` `{ distanceM, verified }`.
- **`LocationPoint`:** `{ requestId, volunteerId, lat, lng, accuracy, speed?, heading?, recordedAt, receivedAt }`. These live in a new `locationPoints` collection locally (trimmed, deleted after 30 days), or in an Amazon Location tracker on AWS.
- **`TripFlag`:** `{ kind, at, detail, resolvedBy?, resolvedAt? }`.

### API (Express, Path A)

| Endpoint | Who | What |
|---|---|---|
| `POST /api/requests/:id/location` | Assigned volunteer (Cedar `UpdateLocation`) | Up to 20 points at once (the offline queue). Checks accuracy, rejects impossible jumps, limited to one call every 5 s. Updates phase, ETA and flags, then pushes a `location` event on the live stream. |
| `GET /api/requests/:id/trip` | Participants and admins (Cedar `ViewLiveLocation`) | Phase, ETA, flags and the last position, with fields hidden per the "who sees what" table |
| `GET /api/requests/:id/trail` | Admin; the volunteer for their own trip | The route points, for replay |
| `POST /api/account/pin`, `POST /api/organisations/:id/pin` | Owner | Confirm the exact spot |
| `POST /api/requests/:id/verify-pickup` and `/verify-delivery` | Existing | Now also take `position`, and record the handoff check |
| `GET /api/admin/live` | Admin | All active trips with their last position and flags |
| `POST /api/requests/:id/simulate-trip` | Demo mode only | Moves a fake volunteer along the real route, so judges and the video can show a live trip without anyone driving |

**Live stream:** the existing `/api/requests/:id/events` gains `location` and `trip` events. Each viewer gets only what their role may see. Updates are capped at one every 3 seconds per viewer.

### ETA

- Amazon Location `CalculateRoutes` (scooter mode, as the pooled-route feature already uses) from the last point to the next stop.
- Recomputed when the volunteer has moved more than 300 m or 2 minutes have passed, and cached in between.
- With no AWS: straight-line distance at 18 km/h city speed.

### Browser code

- `useTripSharing` hook (volunteer):
  - `navigator.geolocation.watchPosition` with high accuracy;
  - sends a point after moving 25 m or after 15 s, and at least once a minute when still;
  - Wake Lock;
  - a reminder when the app is in the background;
  - an offline queue in `localStorage`.
- `LiveTripCard`: the stepper, ETA, freshness and warnings.
- `LiveMap`:
  - with an Amazon Location key, MapLibre on Amazon Location tiles, extending today's `RouteMap`, with marker animation, the route line and pins;
  - without a key, a schematic view showing progress along a straight line.
- Consent dialog on claim; pin confirmation on the account and home pages; a **Live deliveries** admin tab.
- All new text in English, Telugu and Hindi.

### The phone-screen limit (important)

A website can only read GPS while it is open on screen. When the phone locks, browsers (iPhones especially) stop location updates. Wake Lock, the reminder and the `signal_lost` flag cover this for a web app.

For true background tracking, the way Zomato and Swiggy riders' apps work, we need a native app. The plan is to wrap the same React app with **Capacitor** and use a background-location plugin (Phase 4). Location also needs HTTPS: `localhost` works for development, but a phone needs the Path A HTTPS deploy or a tunnel.

## On AWS

### Path A (one EC2 server), behind a new flag `LOCAL_USE_AWS_TRACKING=true`

- **Amazon Location tracker** `capeofcare-trips`:
  - distance-based filtering (ignores moves under 30 m, which cuts cost and jitter);
  - `BatchUpdateDevicePosition` with the device id set to the request id;
  - `GetDevicePositionHistory` for route replay.
- **Places** `Geocode` for address pins.
- **Arrival detection:** computed in the server from the pins. Using geofence alerts here would need EventBridge to call into the server, which is more setup than it's worth for Path A.
- **IAM additions to the `capeofcare-app` role:**
  - `geo:BatchUpdateDevicePosition`
  - `geo:GetDevicePositionHistory`
  - `geo-places:Geocode`

### Path B (Amplify)

- **Tracker and geofences in `amplify/backend.ts`:**
  - the same tracker, linked to a geofence collection `capeofcare-stops`;
  - a circle geofence around the pickup and drop-off pins is added when a trip is claimed and removed when it ends.
- **Lambdas:**
  - **Location updates:** `updateTripLocation` mutation (secure-api).
  - **Arrivals:** an EventBridge rule on geofence `ENTER` events, sending them to a trip Lambda that moves the phase on and notifies people. Events can arrive twice, so it de-duplicates by event id.
  - **Watchdog:** a scheduled Lambda (every minute) runs the flag rules.
- **Live updates:** an AppSync subscription `onTripUpdate(requestId)`, with a participant check, replaces the Server-Sent Events stream.
- **Storage:** trip flags and summaries in DynamoDB; raw points stay in the tracker (kept 30 days).

### Cedar

New policies in `shared/policies/capeofcare.cedar`:
- `location-consent-required`: claiming needs consent to share location.
- `only-assigned-volunteer-shares`: only the volunteer on the trip can send its location.
- `trip-visibility`: who sees what, per the table above.
- `volunteer-under-review`: 3 or more unresolved flags blocks claiming.

On AWS these move into Amazon Verified Permissions along with the rest.

## Files

| Area | Files |
|---|---|
| Shared | `shared/types.ts`, `shared/schemas.ts`, `shared/geo.ts` (new: distance, point-to-route checks, phase and flag rules, pure and tested), `shared/policies/capeofcare.cedar`, `shared/server/policy.ts`, `shared/server/awsTracking.ts` (new) |
| Local server | `local-server/routes/trips.ts` (new), `routes/custody.ts` (handoff checks), `routes/chat.ts` and `requestEvents.ts` (new event types and per-role filtering), `routes/account.ts` (pins), `timeouts.ts` (watchdog), `store.ts`, `app.ts` |
| Browser | `src/lib/useTripSharing.ts`, `src/components/LiveTripCard.tsx`, `src/components/LiveMap.tsx` (new, from `RouteMap`), `src/components/PinPicker.tsx`, `src/pages/RequestDetailPage.tsx`, `VolunteerHome.tsx` (consent on claim), `AuthPage.tsx` and `OrgDashboard.tsx` (pins), `AdminPage.tsx` (live tab), `src/lib/api.ts`, i18n files |
| Amplify | `amplify/backend.ts`, `data/resource.ts`, `functions/secure-api/*`, new `functions/trip-events/` |
| Tests | `tests/geo.test.ts` (rules), `tests/tracking.test.ts` (end-to-end simulated trip, visibility per role, rate limit, impossible jump, handoff check, watchdog) |
| Docs | `DEPLOYMENT.md` (IAM, flag), `AWS_TEST_CHECKLIST.md`, `LOCAL_TESTING.md`, `ARCHITECTURE.md` |

## Phases and effort

| Phase | What | Effort |
|---|---|---|
| 1. Live trip | Location endpoint, live stream events, phases, ETA, volunteer trip mode with consent, Wake Lock and offline queue, donor and home live card and map, visibility rules, trip simulator | About 1.5 days |
| 2. Accountability | Watchdog flags, location-verified handoffs, trip summary in the timeline, admin live tab and replay, reliability record and the review rule | About 1 day |
| 3. Exact spots and AWS | Pin confirmation with Places Geocode, Amazon Location tracker on Path A; Path B pieces (after the AWS-mode client exists) | 1 day for Path A; 2 more days for Path B |
| 4. Native app | Capacitor wrapper with background location for volunteers | 3 to 5 days, after the hackathon |

**For the Winter Hacks deadline (Sunday 20 December, midnight IST)** there is about a day of build time left, plus the video. Recommended slice:
- all of Phase 1;
- from Phase 2, location-verified handoffs and the `signal_lost` flag;
- the trip simulator, so the video can show a live delivery.

The rest follows after the deadline.

## How we'll test it

- Unit tests for every geometry and flag rule in `shared/geo.ts`.
- An end-to-end simulated trip:
  - the donor sees position before pickup and only ETA after;
  - the home sees position after pickup;
  - a stranger is refused;
  - an impossible jump is discarded and flagged;
  - a code entered far away is flagged;
  - silence for 15 minutes flags `signal_lost`.
- In the browser, with the simulator: watch the marker move for the donor, home and admin views, on desktop and phone.
- On a real phone over HTTPS: walk a short loop with the screen on, then lock the screen to confirm the `signal_lost` path.

## Decisions (settled)

See "Decisions taken" at the top: flag (not block) far-away codes, phase and ETA only for the donor after pickup, and all phases built.
