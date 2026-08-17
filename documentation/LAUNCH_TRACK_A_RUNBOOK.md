# Track A Runbook — the owner-only launch steps

**Created 2026-08-16.** Companion to `LAUNCH_CHECKLIST.md` Track A.

Every item here needs the project owner's own identity, payment method, or account session. None
of it can be delegated to an agent. What *can* be delegated is the preparation around each one,
and that is noted per item as **Prepared** (already done in the repo) or **Then hand back** (what
an agent can do the moment the item completes).

**Do these in parallel, not in sequence.** They all wait on other people — a registrar, a
registry, Google's review queues — and none of them depends on another finishing first. The only
real ordering constraint is that the domain must exist before its DNS records can be verified.

---

## 1. PACRA business-name registration

**Why it blocks:** pawaPay will not issue live credentials to an unregistered business, so no
real money can be collected until this clears. Everything else about subscriptions already
works against the mock gateway.

**Then hand back:** implement `PawaPayGateway` against the existing `MomoGateway` seam
(`api/src/subscriptions/momo/momo.gateway.ts`) — one class plus a webhook mapping. The
subscription logic does not change.

> **Do not start this until Gate 0 is answered** (see `LAUNCH_CHECKLIST.md`). If Play Billing
> turns out to be obliged for Student+, the rail is Google's, not pawaPay's, and this
> integration would be wasted work.

---

## 2. Buy a domain

**Why it blocks two separate things:**

- Resend will not deliver to real inboxes until a domain you control is verified with SPF/DKIM.
  Until then password reset and signup verification reach nobody. `onboarding@resend.dev`
  delivers only to the Resend account owner.
- Play requires a publicly hosted **privacy policy URL** and a **web account-deletion URL**.

**Lead time:** purchase is minutes; DNS propagation adds hours to a day. Start it first.

**Then hand back:** set `RESEND_FROM_EMAIL` and `PASSWORD_RESET_URL` in the production
environment, and publish the privacy policy and deletion-request pages.

---

## 3. Generate the Android upload keystore

**Why it blocks:** `app/android/app/build.gradle.kts` falls back to **debug signing** when
`key.properties` is missing, and it does so silently. Play rejects debug-signed uploads, and
nothing in the build output warns you.

**Prepared:** `app/android/key.properties.example` documents the exact format. Both
`key.properties` and `*.jks` are already gitignored (`app/.gitignore:48-50`), so neither can be
committed by accident.

Run this yourself — do not paste the passwords into a chat, including to me:

```bash
keytool -genkeypair -v -keystore D:\PeerTute\app\android\upload-keystore.jks -storetype JKS -keyalg RSA -keysize 2048 -validity 10000 -alias upload
```

Then copy `key.properties.example` to `key.properties` and fill in the two passwords you just
chose, leaving `keyAlias=upload` and `storeFile=upload-keystore.jks` as they are.

**Back it up somewhere you cannot lose** — a password manager, plus one offline copy. Losing an
upload key is a slow recovery process with Google. **Enrol in Play App Signing** when you create
the Play Console listing; it makes key loss survivable instead of fatal.

---

## 4. Create the Firebase project

**Why it blocks:** without `google-services.json`, push notifications do not work in production,
which silently disables the session alerts from URGENT_BUGS item 9 — the timer stop/pause
notifications the whole session lifecycle depends on.

Register the Android app with package name **`com.peertute.peertute`** (an older design doc
guessed `com.peertute.app` — wrong, do not reuse it). Download `google-services.json` into
`app/android/app/`.

**Decision needed:** `google-services.json` is **not** currently gitignored, so it will be
committed once you drop it in. That is the common choice and it keeps builds reproducible — the
file holds identifiers rather than secrets, and Firebase security comes from its rules, not from
hiding it. If this repo might ever become public, ignore it instead and supply it at build time.
Say which and I will set it up either way.

**Then hand back:** apply the Google Services Gradle plugin (deliberately unapplied until the
file exists — it is currently absent from every Gradle file) and verify push end to end.

---

## 5. Provision hosting + Postgres

**Why it blocks:** nothing is deployed. `app/lib/core/config.dart` points at localhost, so a
published build talks to nothing at all.

Needs a payment method on file. Railway/Render/Fly were the aspirational stack.

**Then hand back:** all of Track B — deployment config, production env vars (including rotating
every `dev-*-change-me` secret and unsetting `ALLOW_TEST_GOOGLE_TOKENS`), running the migrations
against the hosted database, and building with `--dart-define=API_BASE_URL=`.

---

## 6. Provision object storage (Cloudflare R2 or S3)

**Why it blocks:** verification documents and chat attachments currently use the local-disk
driver, which will not survive a redeploy. It is dev-only.

**Then hand back:** switch `STORAGE_DRIVER` and fill `STORAGE_S3_*`.

**Make the bucket private.** It will hold national IDs and student IDs — see the data-safety
inventory below.

---

## 7. Play Console developer identity verification

Has its own review wait, independent of app review. Start it now so it is not the thing holding
up submission at the end.

---

## Data-safety declaration — inventory from the code

Play's Data safety form is answered per data type, and under-declaring is a common rejection
cause. This is what PeerTute actually collects, read off the schema rather than from memory.
Verify before submitting — it is an attestation, not a form.

| Data | Where | Notes for the form |
|---|---|---|
| Name, email, phone | `app_user` | Collected at signup. Required. |
| Password | `app_user.password_hash` | Hashed (argon2id). Declare as collected, not shared. |
| Profile photo | `app_user.avatar_key` | Optional, user-supplied. |
| **Government ID + student ID** | `verification_document`, `doc_type` includes `national_id`, `student_id` | **Sensitive.** Tutor verification also collects a live selfie (`live_photo`) and academic records (`result_slip`, `admissions_letter`). Declare explicitly. |
| Messages and attachments | `message`, `group_message`, `request_message` | User-generated content, includes uploaded documents. |
| Request-brief attachments | `tutoring_request_attachment` | Same category. |
| Push token | `device_token` | Device identifier. |
| Course search history | `course_search_history` | Drives dashboard recommendations. App activity. |
| Payment reference | `payment_transaction.payer_number_ref`, `subscription.payer_number_ref` | **Masked only** (`****1234`) — the raw mobile-money number is never stored. Worth stating precisely. |
| Reports and strikes | `report`, `strike_record` | Moderation records about a user, written by other users. |
| Reviews and ratings | `review` | User-generated, publicly visible. |

Two things the form will ask that are worth getting right:

- **Is data deleted on request?** Yes — in-app account deletion exists (Feature 13). You still
  need a *web* URL for deletion requests, which is why this waits on the domain.
- **Is data encrypted in transit?** Yes once the API is behind HTTPS, which is a Track B item —
  do not attest to it before the deployment actually terminates TLS.

---

## Already verified, no action needed

- **Target API level** — Flutter's toolchain defaults `targetSdk` to **36** (Android 16), which
  meets Play's requirement for new apps from 2026-08-31. Nothing to change.
- **Signing secrets are gitignored** — `key.properties`, `*.jks` and `*.keystore` all covered.
- **Package name** — `com.peertute.peertute`, consistent across the Gradle config.
