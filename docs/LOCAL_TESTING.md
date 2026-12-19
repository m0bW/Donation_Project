# Testing Cape of Care locally

**Short answer: you do not need AWS to test any feature.** Every flow (1–9) runs on your laptop. Each AWS service has a local stand-in that enforces the same rules and returns the same data shapes:

| On AWS | Locally | Same rules? |
|---|---|---|
| Cognito sign-in + groups | Signed tokens + the **View as demo person** switcher | Yes: admin can't be self-assigned, roles are checked on the server |
| AppSync + DynamoDB | Express API + `local-server/.data/db.json` | Yes: atomic reserve, claim and seat booking via a store lock (DynamoDB conditional writes on AWS) |
| S3 private bucket + presigned URLs | `local-server/.data/media` + 15-minute HMAC-signed URLs | Yes |
| Rekognition + Bedrock (Nova Lite) | Deterministic simulator (`shared/aiSimulator.ts`) | Same strict JSON contracts and fallbacks |
| AppSync subscriptions (chat) | Server-Sent Events | Yes: participant-only |
| EventBridge Scheduler (pickup timeout) | A sweep every 30 s (`PICKUP_TIMEOUT_MINUTES`) | Same condition: still accepted, still held by the same volunteer |
| Amazon Location (routes, map) | Straight-line nearest-neighbour + schematic map | Same stop order |

You can also mix in **real** AWS services without deploying anything, if you have AWS CLI credentials:

```bash
LOCAL_USE_AWS_AI=true        # real Rekognition + Bedrock for photos, need kits and matching
LOCAL_USE_AWS_ROUTES=true    # real road distance/time from Amazon Location v2
VITE_LOCATION_API_KEY=...    # real map tiles on the volunteer route
```

What only a real AWS deployment can prove is listed at the end.

## Start

```bash
npm install
npm run dev        # API on http://localhost:8787, app on http://localhost:5173
npm test           # the automated tests, across all phases
```

Demo password for every demo account: `DemoPass123!`. The quickest way to switch is **View as demo person** (header on desktop, **Menu** on phones). To start from a clean slate: sign in as **Local Admin** → Admin → **Reset demo data**.

To see a pickup time out quickly, start the API with `PICKUP_TIMEOUT_MINUTES=1`.

## Test script by account

Tick each line. Run it once at desktop width and once on a phone (or the browser's 375px device mode).

### Admin: Local Admin (Demo)
- [ ] Admin tab is visible (it is hidden for everyone else).
- [ ] Deccan Care Collective shows **Waiting for review** with its registration number and phone. **Approve** stays disabled until all three checks are ticked (certificate, registration number, phone); or **Reject** with a reason.
- [ ] **Remove** a listing; it disappears from Donate and Matches.
- [ ] **Reset demo data** restores 3 organisations, 6 needs, 8 listings, 4 volunteers.
- [ ] Sign-up can't create an admin (Account page has no admin role).

### Pending organisation: Priya Menon (Deccan Staff)
- [ ] Organisation page shows **Posting is locked**; you can't propose items, post needs or post sessions.
- [ ] After the admin approves Deccan, the lock is gone.

### Approved organisation: Lakshmi Devi (Sneha Staff)
- [ ] **Post a need**: type "School kits for 15 children" → **Propose items** → edit a quantity → **Publish need**. It appears under Your needs with a progress bar.
- [ ] **Speak the need** (Chrome or Edge): pick **తెలుగు**, **हिन्दी** or English, press the button, say "20 మంది పిల్లలకు చలి దుప్పట్లు కావాలి" or "School kits for 15 children", press **Stop**. The words fill the sentence; **Propose items** gives English items. (Locally the browser writes the words; on AWS, Amazon Transcribe does.)
- [ ] Under **How soon do you need it?** choose **Urgent** and publish a need (the "Winter blankets for 20 kids" example is urgent by itself): the page says "2 nearby volunteers were alerted". Karthik and Fatima get a bell notification; the API terminal prints the email Karthik would get, because he opted in. (After pulling this change, **Reset demo data** once so Karthik's opt-in is in your data.)
- [ ] Try "cash support for 20 children": refused (no money, food or medicine).
- [ ] Under **Your needs**, change a need's **Priority** to **Urgent**: it moves to the top and nearby volunteers are alerted (once per need, however often you switch). Donors see it first on the Needs page; volunteers see an **Urgent** badge on its pickups, above less urgent ones.
- [ ] Change a **Wanted** quantity and **Save**; setting it below what's pledged is refused.
- [ ] **Find items for this** on a need item → Matches → **Reserve for this need**. The progress bar's pledged count goes up.
- [ ] **Volunteer sessions**: **Post a session** for a future date. The past "Art and craft afternoon" shows Rohit; **Confirm hours**.
- [ ] **Volunteers asking to join**: Fatima Begum is waiting. **Approve** stays disabled until you tick *I saw their original photo ID in person*.
- [ ] When a volunteer has picked up an item: open it under **Items on their way** and read the **delivery code** to them.

### Donor: Ananya Rao
- [ ] **List an item** → choose a photo (any JPEG/PNG/WebP) → type "4 unused winter sweaters" → **Check photo and draft details**: the fields fill in and are marked **AI drafted**.
- [ ] Choose **Send a volunteer** or **I'll drop it off** → **Publish listing**.
- [ ] Safety refusals (rename a photo before choosing it): `selfie.jpg` (child), `aadhaar.jpg` (ID document), `weapon.jpg` (unsafe). Each is refused and never stored.
- [ ] `ai-fail.jpg` → the AI fails and the form opens empty for manual entry.
- [ ] **Which homes need these?** shows homes ranked with one-line reasons.
- [ ] Once a home reserves your item and a volunteer claims it: the handoff page shows your **pickup code**, and chat works.

### Delivery volunteer: Meera Nair
- [ ] **Pickups near you** lists only pickups that fit her area and time. Tick **Show all** to see the rest.
- [ ] **Claim this pickup** opens the handoff page with the donor's **exact address** (visible only to her).
- [ ] The page warns **Confirm the pickup by …**. A wrong code shows "4 attempts left"; five wrong codes lock it.
- [ ] Enter the donor's pickup code → **Picked up**; enter the home's delivery code → **Delivered**. The need's progress bar and the Impact page both update; her hours go up by 1.
- [ ] Claim two pickups: **Your pooled run** shows collect-then-deliver order, distance, time and a map.
- [ ] Two volunteers clicking **Claim** on the same pickup at once: exactly one wins; the other sees "Another volunteer claimed this pickup".

### Live delivery and handoff photos (Meera, then Ananya and Lakshmi)
- [ ] Claim a pickup: a dialog asks to share location while carrying the item. Agree.
- [ ] The delivery page shows **Live delivery** with five steps. A desktop browser may block location; the card then says so.
- [ ] Press **Demo drive** (demo mode only). The volunteer moves toward the donor, with arrival time and distance. Press it again after each step.
- [ ] Before the pickup code, take a **photo of the item**. **Confirm pickup** stays disabled until the photo is saved. The local photo checker refuses a file named like `selfie.jpg`, `child.jpg`, `face.jpg` or `aadhaar.jpg`.
- [ ] Enter Ananya's pickup code (her delivery page shows it). Then **Demo drive** to the home, take the delivery photo and enter Lakshmi's code.
- [ ] As Ananya after pickup: steps and arrival time, no moving dot. As Lakshmi: the moving dot and both photos.
- [ ] As the admin: **Live deliveries** lists the trip. **Replay route** draws it, and warnings can be resolved with a note.
- [ ] Lakshmi's dashboard and Ananya's account page: **Exact spot** with **Find from address**, nudge arrows and **Save this spot**.

### Time volunteer: Rohit Sharma
- [ ] **Sessions at homes**: booked at Sneha's reading circle (**Cancel booking** frees the place); **Ask to volunteer here** at Asha shows **Waiting for … to approve you**.
- [ ] Once a home confirms hours: **Your certificate** → **Create certificate** downloads a PDF with a QR code.
- [ ] Scan the QR (or open `/verify/<number>`): shows only name, hours and date. A made-up number shows **Not found**.

### Donor + volunteer: Karthik Reddy
- [ ] Has both Donate and Volunteer features. Approved at Asha, so he can book Asha's sessions straight away.
- [ ] **Edit profile** shows **Email me when a home near me posts an urgent need** ticked. Untick it and save: the next urgent need still alerts him in the app, but no email is printed.

### Anyone, signed out
- [ ] `/` shows the landing page: three ways in (give, volunteer, run a home), a live urgent need, stats, how it works, what you can give, and a section for homes. Signed in, `/` goes to your Home screen; signing out returns here.
- [ ] **For homes** (or *I run a children's home*) opens `/register-home`: one form creates the staff account and the home together, the home shows *Waiting for admin approval*, and the admin's bell says it asked to join. Opening `/org` signed out, or picking *Organisation staff* on sign-up, points to the same form.
- [ ] Donate, Needs and Impact are readable; the volunteer roster asks you to sign in.
- [ ] Impact: **Live activity only** hides the seeded demo numbers.

### Trust checks (new accounts)
- [ ] Sign up: you land on *Check your email*, and the demo code is shown on screen. Until you enter it, a yellow banner shows on every page and giving, claiming and posting are refused.
- [ ] Register a home at `/register-home`: registration type and number, phone and a certificate (PDF or photo) are required; the email code is asked for in the same flow.
- [ ] A new delivery volunteer sees *ID not checked yet* above the pickups and can't claim until a home ticks *I saw their original photo ID*. Then only one pickup at a time until two deliveries or four confirmed hours.
- [ ] Account page, *Your trust checks*: email, 18+, ID checked by which home, deliveries and confirmed hours.
- [ ] Need cards from checked homes show *Verified home*.

### Everyday features (any account)
- [ ] **Home** (`/home`) lists what to do next for every role you hold; buttons like *Approve*, *Confirm hours* and *Reserve* work in place.
- [ ] **Bell**: reserving, claiming, picking up, delivering, chat messages, approvals and offers each ring the bell for the other people involved. *Mark all read* clears the count.
- [ ] **Language**: the picker in the header switches English, తెలుగు and हिन्दी; the choice is remembered.
- [ ] **First visit**: in a private window, the three-step guide opens once; *How it works* in the footer reopens it.
- [ ] **Search**: Give and Needs pages filter by words, category and area (Needs also by priority); the filters stay in the address bar.
- [ ] **I can give this** (on any need that is still short): the give form opens with the home named; after posting, the home sees the offer on its Home and Organisation pages and can accept or decline. Accepting creates the delivery.
- [ ] **Change your mind**: a donor can edit or withdraw an unreserved item from *Your items*; on a delivery page, the donor or home can cancel, the volunteer can hand a pickup back, and the home can reset a locked code.
- [ ] **Homes** can close a need early and reopen it.
- [ ] **Account** (`/account`): change name, area and pickup address; change password (other signed-in devices are signed out). *Forgot your password?* prints a reset link in the server console and, in demo mode, shows it on screen.
- [ ] **Report a problem** (on needs, items and deliveries) appears for the admin under *Reports*; *Remove* takes the item down and tells the reporter.
- [ ] **Admin**: *People* searches every account and can suspend one (they are signed out at once); *Stuck deliveries* lists locked or overdue deliveries with *Reset code* and *Cancel*.

## What only a real AWS deployment proves

These are coded, and typechecked against the real Amplify types, but can't run locally:

- Cognito sign-up with email confirmation, and group changes taking effect after token refresh.
- AppSync authorization rules on the models (clients read-only; writes only through the Lambdas).
- DynamoDB transactions and conditional writes under real concurrency.
- S3 uploads from the browser, moderation tags, and object deletion on refusal.
- EventBridge one-shot schedules firing the pickup-timeout Lambda.
- Amazon Location tracker, geofence ENTER events, the trip watchdog schedule and the AppSync trip signal (live tracking itself works locally).
- Location sharing from a real phone over HTTPS, including a locked screen and the Android app (Phase 4).
- IAM least-privilege policies (Bedrock, Rekognition, Location, Scheduler, S3, Cognito).
- Amplify Hosting, custom domain and HTTPS.
- Password reset by email (Cognito sends the code) and suspension (Cognito disables the user).
- Amazon Transcribe for **Speak the need** (locally the browser's speech recognition stands in).
- Urgent-need emails through SES (locally they are printed in the API terminal; in-app alerts work in both modes). Other notifications are in-app only.

See [DEPLOYMENT.md](DEPLOYMENT.md) for how to get there.
