# Phases 2 & 3: AI Photo Listing, Moderation, Need Kits and Progress Bars

Built together because both are "AI proposes, a human confirms, the server validates" flows that share the same
strict-JSON contracts, timeout and manual fallback.

## What shipped

### Shared core (`shared/`)
| File | Purpose |
|---|---|
| `safety.ts` | Pure moderation decision (`evaluateModeration`) from Rekognition-style signals: unsafe labels ≥ 60 % confidence, any face with `AgeRange.Low < 18`, Aadhaar / PAN / voter ID / passport numbers in detected text. Image check: MIME allowlist + magic bytes + 5 MB cap. `findGovernmentId` for free text. |
| `ai.ts` | Strict Zod contracts (`listingAiDraftSchema`, `needKitProposalSchema`, unknown keys rejected), `parseStrictAiJson` (handles ```json fences), `withTimeout` (8 s), Bedrock prompts. |
| `aiSimulator.ts` | Deterministic offline stand-ins for Rekognition + Bedrock with the same output contracts. |
| `server/awsAi.ts` | Real `DetectModerationLabels` + `DetectFaces(AGE_RANGE)` + `DetectText`, and Bedrock `ConverseCommand` (vision for photos). Server-only. |
| `schemas.ts` | Hyderabad areas are now a strict allowlist; ID numbers rejected in listing/need text; `createListingSchema`, `updateNeedItemSchema`, `photoUploadSchema`. |

### Local server (`local-server/`)
| Endpoint | Rule |
|---|---|
| `POST /api/listings/photo` | Donor only. Type/size/magic-byte check → moderation → stored privately. Blocked photos get `422 {blocked, reasons}` and are never stored. If moderation itself fails the server returns `503` (fails closed). |
| `POST /api/ai/listing-draft` | Donor's own photo only. Returns `{ok:true, draft}` or `{ok:false, fallback:'manual', reason, message}`. |
| `POST /api/listings` | Donor only; photos must be the donor's own; exact address/coords kept private. |
| `GET /api/listings`, `/api/listings/mine` | Listings carry `photoUrls`: HMAC-signed, 15-minute URLs (the local stand-in for S3 presigned GETs). |
| `GET /api/media?key&exp&sig` | Serves a photo only with a valid, unexpired signature. |
| `POST /api/ai/need-kit` | Approved org owner only. Refuses money/food/medicine and ID numbers. Proposal is never saved: the org edits, then publishes via `POST /api/needs`. |
| `PATCH /api/need-items/:id` | Approved org owner only; `quantityWanted` can never go below what is already pledged or received. |

`LOCAL_USE_AWS_AI=true` makes the local server call real Rekognition + Bedrock with your AWS CLI credentials.

### Demo triggers for the offline simulator (put the word in the photo's file name)
- `selfie`, `child`, `face`, `portrait` → blocked as possible minor
- `aadhaar`, `pan-card`, `id-card`, `passport`, `voter` → blocked as government ID
- `nsfw`, `weapon`, `alcohol`, `cigarette`, `blood` → blocked as unsafe
- `ai-fail` → AI fails and the manual form opens
- The optional "What is it?" hint (e.g. `4 unused winter sweaters`) drives category, quantity and condition.

### AWS (`amplify/`)
- **`secure-api` Lambda** (custom mutations): `assignSelfRoles` (syncs only donor/volunteer/organisation Cognito groups, never admin), `registerOrganisation` (status forced to `pending`, one per owner), `reviewOrganisation` and `removeListing` (admin group), `createNeedSecure` and `updateNeedItemSecure` (approved owner gate), `createListingSecure` (every photo must carry the moderation-passed S3 tag), `verifyCertificate` (public: returns only name, hours, date).
- **`ai-assist` Lambda**: `analyzeListingPhoto` (S3 → type check → Rekognition → delete if blocked, tag if passed → Bedrock draft) and `proposeNeedKit` (approved owner gate → Bedrock).
- Models are read-only for clients; all writes go through the Lambdas. Exact listing location moved to an owner-only `ListingPrivate` model. `Certificate` is no longer publicly readable.
- Least-privilege IAM is wired in `amplify/backend.ts`. The post-confirmation trigger now has `addUserToGroup` permission.
- `npm run typecheck` now also typechecks `amplify/`.

## Verification
- `npm test`: 20 tests (5 Phase 1 + 15 Phase 2/3 and gap fixes).
- `npm run typecheck` (app + amplify) and `npm run build` pass.
- Browser walkthrough at 1280×860 and 375×812: blocked selfie, AI-drafted listing published with signed photo, need kit proposed → edited → published, mobile kit rows.

## Not yet verified
- Nothing in `amplify/` has been deployed. The Lambdas typecheck against the generated schema types but have not run against real Cognito, AppSync, S3, Rekognition or Bedrock.
- The AWS-mode frontend client (`VITE_RUNTIME_MODE=aws`) is still not written: the UI talks to the local server only.
