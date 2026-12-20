# What to test after deploying to AWS

Use this on the production site from [DEPLOYMENT.md](DEPLOYMENT.md) (Part 11). Test on a laptop and on a phone.

The site opens as a demo filled with made-up data. Press **Use the real site** in the bar at the top first: this checklist is for the real site, which runs on AWS.

The real site has no demo switcher. Use the accounts you made in DEPLOYMENT.md Part 9.3: one donor, one approved home, one pending home, one delivery volunteer, one time volunteer and the admin. The names below (Ananya, Lakshmi, Meera and so on) are the sample people; read them as "your donor account", "your home account" and so on.

Sections 1 to 9 test the product. Section 10 proves the AWS services are really doing the work.

## 1. First visit, signed out

- [ ] `https://<your-address>/` shows the landing page: the hero with three ways in, the most urgent need, the numbers strip, the **Warm the dorms before Sankranti** band with a live count of blankets and sweaters, how one item reaches a child, live needs, what you can give, the trust points and the section for homes.
- [ ] The page is HTTPS with a valid padlock. No sideways scrolling on a phone.
- [ ] **Needs**, **Give** and **Impact** open without signing in. The volunteer roster asks you to sign in.
- [ ] Each need card from a checked home shows **Verified home**. Hovering it shows the date Cape of Care checked it.
- [ ] Language picker: English, తెలుగు, हिन्दी. Headings in Telugu and Hindi don't collide. The choice survives a reload.
- [ ] In a private window, the three-step guide opens once. **How it works** in the footer reopens it.
- [ ] An unknown address such as `/nothing-here` returns to the landing page.

## 2. Trust: email, homes and volunteers

- [ ] **Sign up as a donor** with a new email. You land on **Check your email** and Cognito emails a 6-digit code. You cannot sign in until it is entered.
- [ ] A wrong code is refused. **Send a new code** emails a fresh one that works.
- [ ] After confirming, **You** (account page), **Your trust checks** shows **Email confirmed**.
- [ ] **Register a home** (`/register-home`, signed out): fill in the home, pick how it is registered, the registration number, a phone number and upload a certificate (PDF or photo, up to 5 MB). Submit, enter the email code, and the home shows **Waiting for admin approval**.
- [ ] Uploading a file renamed to `.pdf` that is not really a PDF is refused.
- [ ] **Admin**, Organisations: the new home shows its registration type and number, a phone link and **Open certificate** (the file opens). **Approve** stays disabled until all three boxes are ticked: certificate, registration number, phone. After approving, the row shows what was checked and when.
- [ ] The public needs page never shows a home's phone number or certificate.
- [ ] **New delivery volunteer** (sign up with Volunteer, deliveries): the Volunteer page shows **ID not checked yet** with a list of homes. **Claim this pickup** is refused with the reason. **Ask to check my ID** at a home shows **Waiting for your visit**.
- [ ] As that home's staff (Organisation page, **Volunteers asking to join**): **Approve** stays disabled until **I saw their original photo ID** is ticked. The Home screen task says **Check ID and approve** and has no one-tap approve.
- [ ] Back as the volunteer: **Your trust checks** shows **ID checked by** the home, and a pickup can now be claimed. A second claim is refused until the first is delivered (one at a time for new volunteers). Meera Nair, who has confirmed hours, can hold two.

## 3. Donor (Ananya Rao)

- [ ] **Give**: the headline names the home and item most short right now, with its progress bar.
- [ ] **List an item**: choose a photo, type a short description, **Check photo and draft details**. The fields fill in and are marked **AI drafted**.
- [ ] Photo safety: a photo of a child's face, an ID card or a weapon is refused and never stored. A clean photo of clothes or books passes.
- [ ] Choose **Send a volunteer** or **I'll drop it off**, then **Publish listing**.
- [ ] **Which homes need these?** ranks homes with a one-line reason each.
- [ ] **I can give this** on a need opens the give form with the home named. The home sees the offer and can accept or decline.
- [ ] **Your items**: edit or withdraw an item that no home has reserved yet.

## 4. Home staff (Lakshmi Devi, Sneha Balala Nilayam)

- [ ] **Post a need**: type "School kits for 15 children", **Propose items**, change a quantity, **Publish need**.
- [ ] **Speak the need**: pick **తెలుగు** or **हिन्दी**, press **Speak the need**, say what the children need, press **Stop**. The words fill the sentence (on AWS after about 10–30 seconds); **Propose items** turns them into English items.
- [ ] Choose **Urgent** under **How soon do you need it?** and publish: the page says how many nearby volunteers were alerted.
- [ ] Change the **Priority** of a posted need: it is saved and the list reorders. Making it **Urgent** alerts volunteers once; switching it back and forth does not alert them again.
- [ ] "Cash support for 20 children" is refused: items only, never money, cooked food or medicine.
- [ ] Lower a **Wanted** quantity below what is promised: refused.
- [ ] **Find items for this**, then **Reserve for this need**: the promised count goes up.
- [ ] Accept and decline offers from donors.
- [ ] **Close** a need early and **Reopen** it.
- [ ] **Post a session** for a future date. On the past session, **Confirm hours** for Rohit.
- [ ] When an item is on its way: open it under **Items on their way** and read out the delivery code.

## 5. Pending home (Priya Menon, Deccan Care Collective)

- [ ] Organisation page shows **Posting is locked**. Needs and sessions can't be posted.
- [ ] After the admin approves it (with all three checks), the lock is gone.

## 6. Delivery volunteer (Meera Nair)

- [ ] **Pickups near you** shows only pickups in her area and free times. **Show all** shows the rest.
- [ ] **Claim this pickup** reveals the donor's exact address to her only, and shows **Confirm the pickup by** a time.
- [ ] Wrong pickup code: "4 attempts left". Five wrong codes lock it; the home or admin can reset it.
- [ ] Donor's pickup code: **Picked up**. Home's delivery code: **Delivered**. The need's progress bar, Impact page and her hours all update.
- [ ] With two pickups: **Your pooled run** shows collect-then-deliver order, distance, time and a map.
- [ ] Two phones press **Claim** on the same pickup at the same moment: exactly one wins.
- [ ] Hand a pickup back: it returns to the feed.
- [ ] **Edit profile**, tick **Email me when a home near me posts an urgent need**, save. When Asha Vidya Foundation (Secunderabad, near her) posts an **Urgent** need, she gets a bell notification and, with SES set up, an email.
- [ ] Leave a claimed pickup unconfirmed past the deadline (set `PICKUP_TIMEOUT_MINUTES` to `2` on the `secure-api` Lambda to test, see DEPLOYMENT.md Part 6): it returns to the feed and everyone is told.

## 7. Time volunteer (Rohit Sharma)

- [ ] **Sessions at homes**: book a place, cancel it, and the place is freed.
- [ ] **Ask to volunteer here** at another home shows **Waiting for … to approve you**.
- [ ] After a home confirms hours: **Create certificate** downloads a PDF with a QR code.
- [ ] Scan the QR with a phone: `/verify/<number>` shows only name, hours and date, signed out. A made-up number shows **Not found**.

## 8. Everyday features (any account)

- [ ] **Home** lists the next steps for every role you hold. Its buttons (Reserve, Confirm hours, Decline) work in place.
- [ ] **Bell**: reserving, claiming, picking up, delivering, chat messages, approvals, offers and a home asking to join each notify the right people. **Mark all read** clears the count.
- [ ] **Chat** on a delivery page between donor, volunteer and home.
- [ ] **Search** on Give and Needs by words, category, area and priority. The filters stay in the address bar, so the link can be shared.
- [ ] **Cancel** a delivery as donor or home.
- [ ] **Account**: change name, area and pickup address. Change password: other signed-in devices are signed out.
- [ ] **Forgot your password?**: Cognito emails a code that resets the password.
- [ ] **Report a problem** on a need, item or delivery: it reaches the admin under **Reports**.

## 6b. Live delivery tracking (use two phones, or a phone and a laptop)

- [ ] **Claim this pickup** first asks to share location. **Not now** cancels the claim.
- [ ] On the delivery page, the volunteer's phone asks for location. The card shows "Location updated just now" and the distance travelled.
- [ ] The donor sees the volunteer on the map until pickup. After pickup, the donor sees only the step and arrival time, and the home sees the map.
- [ ] Arrival time changes as the volunteer moves.
- [ ] **Confirm pickup** stays disabled until a photo is taken. A photo with a face in it is refused.
- [ ] The donor and home see both handoff photos. When the phone was near the confirmed pin, they show "Confirmed at the spot".
- [ ] Enter a code more than 300 m from the pin: it is accepted, and the admin sees a "far from the pin" warning.
- [ ] Lock the volunteer's screen for 15 minutes: everyone is told the signal was lost. The admin sees the warning in **Live deliveries**.
- [ ] Admin **Live deliveries**: **Replay route** draws the path; **Resolve** needs a note.
- [ ] A signed-in stranger calling `getTrip` for that request (browser console) is refused.
- [ ] Set the home's exact spot on its dashboard and a donor's on their account page. **Find from address** uses Amazon Location Places.

## 9. Admin (Local Admin)

- [ ] The **Admin** tab is visible only to the admin.
- [ ] Organisations: approve with all three checks, or reject with a reason the home sees.
- [ ] Reports: **Remove** takes the item down and tells the reporter.
- [ ] People: search accounts and **suspend** one. They are signed out at once and every action is refused.
- [ ] Stuck deliveries: locked or overdue deliveries, with **Reset code** and **Cancel**.
- [ ] Items: **Remove** a listing; it disappears from Give and Matches.
- [ ] Nobody can give themselves the admin role.

## 10. Proof that AWS is doing the work

Check these in the AWS console (region ap-south-1) while you test.

- [ ] **Amazon Cognito**: **User pools →** the production pool **→ Users** lists your test accounts with **Confirmed** status and the right groups.
- [ ] **AWS AppSync and DynamoDB**: **DynamoDB → Tables → Request → Explore items** shows the deliveries you made. Two simultaneous claims leave exactly one volunteer on the row.
- [ ] **AWS Lambda**: **CloudWatch → Log groups**, the `secure-api` and `ai-assist` logs show your calls and no `AccessDenied`.
- [ ] **Amazon S3**: listing photos that passed have the tag `capeofcare-moderation=passed`; refused photos are gone from the bucket.
- [ ] **EventBridge Scheduler**: claiming a pickup creates a `pickup-...` schedule. It deletes itself at the deadline, and does nothing if the item was already picked up or handed back.
- [ ] **Amazon Rekognition**: uploading a listing photo makes three calls (moderation labels, faces, text). Check CloudWatch metrics for Rekognition in ap-south-1, or the Rekognition usage in Billing the next day.
- [ ] **Amazon Transcribe** (needs AWS's paid plan): speaking a need creates a job under **Transcription jobs** that disappears once the words appear (the clip and transcript are deleted from S3 too).
- [ ] **Amazon SES**: with a sender set (DEPLOYMENT.md 2.6), an urgent need emails opted-in volunteers; **SES → Account dashboard** shows the sends.
- [ ] **Amazon Bedrock (Nova Lite)** (needs AWS's paid plan; until then people fill in the forms by hand): the item draft, the need kit ("School kits for 15 children") and **Which homes need these?** reasons come back in natural wording. Bedrock console, **Model invocation metrics**, shows calls to Nova Lite.
- [ ] **Amazon Location Service**: **Your pooled run** shows real road distance and drive time (not straight-line estimates); with `VITE_LOCATION_API_KEY` set, the map uses Amazon Location tiles.
- [ ] **Amazon Location trackers and geofences**: **Trackers → capeofcare-trips → Devices** shows positions for the request id during a delivery; **Geofence collections → capeofcare-stops** has its `.pickup` and `.drop` fences until it ends.
- [ ] **Trust rules**: every refusal in section 2 shows the same plain-language reason as the Cedar policies in `shared/policies/capeofcare.cedar`, enforced in the Lambdas (DEPLOYMENT.md, "Trust rules on AWS").
- [ ] Turn off Bedrock model access for a minute: listing still works with a manual form (the app falls back instead of breaking).

## Not available on the real site

- The **View as a demo person** switcher, **Reset demo data** and the **Demo drive** button are only in the hosted demo and the local app, not on the real site.
- Chat refreshes every 4 seconds instead of instantly (DEPLOYMENT.md Part 4.4).
