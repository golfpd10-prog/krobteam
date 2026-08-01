# Runbook: Meta App Review submission (Publishing Department)

## Scope

Preparing the Facebook Page-publishing feature (`src/app/api/app/publishing/*`, `/app/publishing`, `/app/publishing/connect`) for Meta App Review, so `pages_manage_posts` etc. move from Development mode (works only for the App's own admins/testers) to Live mode (works for any real Owner's Facebook Page). This is documentation/checklist only — actually submitting happens in the Meta App Dashboard, which this repo has no access to.

## Permissions requested (justification text — ready to paste into the App Review form)

| Permission | Access level | Why this app needs it |
|---|---|---|
| `pages_show_list` | Standard | After the Owner logs in via Facebook Login, the app calls `GET /me/accounts` to list the Facebook Pages they manage, so they can pick which Page to connect (`facebook/callback/route.ts`). Without this, the app cannot show the Owner their own Pages to choose from. |
| `pages_manage_posts` | **Advanced Access** (requires App Review) | Once a Page is connected, the Owner uploads an image or video and a caption in the app's own UI (`/app/publishing`) and clicks "โพสต์" (Post). The app calls `POST /{page-id}/photos` or `POST /{page-id}/videos` with the Page access token to publish that exact content to the Owner's own Page (`src/lib/facebook-graph.ts`, `postPhotoToPage`/`postVideoToPage`). This is the core feature — manual, Owner-initiated publishing to their own Page, no scheduling, no auto-posting, no posting on behalf of anyone other than the authenticated Page admin. |

`pages_manage_posts` is the one that gates Live mode and is the one the screencast must center on.

## Reviewer test instructions (draft — fill in the blanks before submitting)

Meta's reviewer needs to be able to complete the flow themselves. They will need:
- A test Facebook account that is an admin of at least one test Facebook Page (**Owner must create/provide this** — do not use the Owner's real business Page for the reviewer).
- A KrobTeam Owner login (email/password) for a test tenant on `https://krobteam.com` (**Owner must create/provide this** — e.g. a fresh signup, or reuse an existing QA tenant).

Steps to hand to the reviewer:
1. Go to `https://krobteam.com/login`, log in with the provided test credentials.
2. Go to `https://krobteam.com/app/publishing/connect`.
3. Click "เชื่อมต่อ Page เพิ่ม" (Connect a Page).
4. Log in with Facebook, grant the requested permissions, select the test Page.
5. You'll be redirected back and see the Page listed as connected.
6. Go to `https://krobteam.com/app/publishing`.
7. Select the connected Page, drag in an image or video, optionally add a caption, click "โพสต์" (Post).
8. Confirm the post appears on the test Facebook Page.

## Screencast script (Owner records this — I can't drive a real Facebook login myself)

Meta wants a single continuous screen recording, no cuts, showing the real login/consent screen and the permission actually being exercised:

1. Start on `https://krobteam.com/login`, log in as the Owner.
2. Navigate to `/app/publishing/connect`, click "เชื่อมต่อ Page เพิ่ม" — show the real Facebook OAuth consent screen listing the requested permissions, approve it.
3. Show the redirect back and the connected Page appearing in the list (`pages_show_list` in action).
4. Navigate to `/app/publishing`, select the Page, drag-and-drop a test image (or video), type a caption.
5. Click "โพสต์" — show the success message with the returned Facebook Post ID.
6. Cut to the actual Facebook Page (in a browser tab or the Facebook app) showing the post live, matching the caption/image just submitted (`pages_manage_posts` in action, proven end-to-end).

Already verified working in production for this exact flow — see `publishing_jobs` row `id=2`, `status='posted'`, `facebook_post_id=1755271579292170`, posted 2026-07-31 17:59:47.

## Compliance links (already built, reference these in the submission form)

- Privacy Policy: `https://krobteam.com/privacy` — already discloses Facebook Page data access (see the "Meta/Facebook" section).
- Terms of Service: `https://krobteam.com/terms`
- Data Deletion Instructions: `https://krobteam.com/data-deletion`, backed by `POST /api/facebook/data-deletion-callback` (HMAC-signed_request verification, already live).

## Known gaps — things only the Owner can do, not code changes

- Reviewer test account (Facebook) and test Facebook Page — must be created by the Owner, not a real business asset.
- Reviewer login credentials for a KrobTeam test tenant — must be created/chosen by the Owner.
- The actual screencast recording — requires a real Facebook login in a real browser, which I have no way to drive.
- App icon, category, and business details in the Meta App Dashboard itself — outside this repo entirely.
- Depending on the App's current verification tier, Meta may also require **Business Verification** (a separate, longer process — submitting business documents to Meta) before `pages_manage_posts` can go Live even after App Review passes. Worth checking the App Dashboard's current status before assuming App Review alone is sufficient.
