# WhatsApp report and ECG PDF delivery: rollout status

Status as of 2026-12-06.

Camp lab reports and 12-lead ECGs go to the patient's WhatsApp as a PDF, and the patient can also view and download them from the Health Camp Pass in the app.
The code shipped in commit `7c1c87f` and is deployed to production.
Everything that remains is configuration in Meta, not code.

Read the "Still to do" section first if you are picking this up.
Nothing in this repository needs to change to finish the rollout.

## What the feature does

An admin uploads an ECG or publishes a lab report from the camp desk.
The file is sent to the patient's registered WhatsApp number as a PDF, using the Meta template `nivar_camp_report_pdf` with the file as its document header.
A document header is used rather than a plain document message because a plain document message is only delivered inside the 24-hour customer service window, and most camp patients have never messaged Nivar.

JPG and PNG uploads are wrapped into a one-page PDF with `pdf-lib`.
WebP is refused for the PDF path.
If the PDF cannot go out for any reason, the patient instead gets the `nivar_camp_report_ready` secure-link template.
The patient always gets exactly one message, never two.

Admins can untick "Send the PDF to WhatsApp" on the upload form to send the secure link only.
Email is always link-only and never carries an attachment.

### Key files

| Concern | File |
| --- | --- |
| Admin upload form and WhatsApp toggle | `apps/web/src/app/(product)/admin/camp/_components/camp-desk-tab.tsx` |
| The toggle component | `apps/web/src/app/(product)/admin/camp/_components/whatsapp-pdf-toggle.tsx` |
| Admin ECG upload route | `apps/web/src/app/api/admin/camps/[campId]/registrations/[id]/ecg/route.ts` |
| Notification orchestration | `apps/web/src/server/camp-notifications.ts` |
| Meta Cloud API send and template shape | `apps/web/src/server/whatsapp.ts` |
| Image to PDF conversion | `apps/web/src/server/report-pdf.ts` |
| Patient download route | `apps/web/src/app/api/camp/registrations/[id]/ecg/route.ts` |
| Patient Camp Pass UI | `apps/web/src/app/(product)/app/camp/[id]/_components/camp-pass-view.tsx` |
| Unit tests | `apps/web/test/report-whatsapp.unit.test.ts` |

## Already done

### Code

Shipped in `7c1c87f` on `main` and deployed to production on Vercel.
No further code changes are needed for this rollout.

### Vercel environment variables

Checked on the `nivar` project under the `dev-71308192` account on 2026-12-06.
All five WhatsApp variables are set, scoped to Production:

- `WHATSAPP_PHONE_NUMBER_ID`
- `WHATSAPP_ACCESS_TOKEN`
- `WHATSAPP_APP_SECRET`
- `WHATSAPP_WEBHOOK_VERIFY_TOKEN`
- `NEXT_PUBLIC_WHATSAPP_NUMBER`

Two variables are deliberately absent, which is the correct state:

- `WHATSAPP_SANDBOX_MODE` is not set, so live mode is not overridden back to sandbox.
- `WHATSAPP_SEND_REPORT_PDF` is not set, so PDF sending defaults to on.

The production deployment is newer than all of these values, so it is running with them.

The live gate is `isWhatsAppLiveConfigured()` in `apps/web/src/server/whatsapp.ts`.
It requires both `WHATSAPP_PHONE_NUMBER_ID` and `WHATSAPP_ACCESS_TOKEN` to be set, and `WHATSAPP_SANDBOX_MODE` to not be `true`.
If that returns false, every send is simulated and written to `whatsapp_messages` with `provider = console` and `metadata.simulated = true`.

### Verified end to end on a local stack

Run on 2026-12-06 against local Supabase in Docker, with WhatsApp in sandbox mode.
Registration `NV-SS-0013` was created through the real public camp flow as the demo patient, then an ECG was uploaded from the admin desk.

| Check | Result |
| --- | --- |
| Admin upload with the WhatsApp toggle on | `nivar_camp_report_pdf`, `message_type = document`, status sent |
| JPG wrapped into a PDF | 343,829 byte JPG became a 344,770 byte PDF |
| Message count for one upload | Exactly one, link fallback correctly skipped |
| Message body | Carries only first name, report label and booking code, no health values |
| Admin upload with the toggle off | `nivar_camp_report_ready` link template instead, no PDF |
| ECG versioning | v1 `is_latest` false, v2 `is_latest` true, Camp Pass showed "v2 Ready" |
| In-app notification | "Your 12-Lead ECG is ready" created |
| Patient download | 200, `attachment; filename="Nivar-ECG-NV-SS-0013.jpg"`, `private, no-store`, `noindex`, bytes matched the upload |
| Patient view | 200, `inline`, same bytes |
| No token and bad token | 401 for both |
| Audit log | `CAMP_ECG_UPLOADED` by admin, `CAMP_ECG_DOWNLOADED` with `actor_role = customer` for inline and attachment |
| Unit tests | `apps/web/test/report-whatsapp.unit.test.ts`, 4 of 4 pass |

The admin toast is honest about sandbox mode.
In sandbox it reads "test mode: WhatsApp isn't connected, so nothing actually left Nivar".
In live mode that caveat is absent.

## Still to do

All of this is in Meta Business Suite, at WhatsApp Manager.
It was not verified because the Meta account was not signed in on the machine used for the check.

### 1. Create and get the template approved

Confirm whether `nivar_camp_report_pdf` exists and is Approved.
It is the only new template in this feature.
The other six camp templates predate it and are presumably already approved, since camp WhatsApp already works.

Create it with exactly these settings:

| Field | Value |
| --- | --- |
| Name | `nivar_camp_report_pdf` |
| Category | Utility |
| Language | English (India), which is the code `en_IN` |
| Header | Document |
| Body variables | Three, in order |

The language must be English (India).
`apps/web/src/server/whatsapp.ts` hardcodes `language: { code: "en_IN" }` in `buildReportPdfTemplateMessage`, and Meta rejects a send whose language does not match the approved template.

The header must be of type Document, not Text.
The code sends the uploaded media id as a document header parameter.

The three body variables, in order:

1. `{{1}}` the patient's first name
2. `{{2}}` the report label, which is either "lab report" or "12-lead ECG report"
3. `{{3}}` the booking code, for example `NV-SS-0013`

Body text that matches what the app already renders as its preview:

> Hi {{1}}, your {{2}} ({{3}}) from the Nivar Health Camp is attached as a PDF. Please keep it for your records, and reply here if you have any questions.

### 2. Confirm the WhatsApp Business Account is past development mode

While the account is in development mode, Meta only delivers to numbers on the test recipient list.
General sending needs business verification.

### 3. Confirm the access token is permanent

`WHATSAPP_ACCESS_TOKEN` was added to Vercel on 2026-12-05.
Its value was not inspected.
If it is a temporary token from Meta's API Setup page it expires 24 hours after creation.
It should be a System User permanent token.

### 4. Optional: point the webhook at production

Set the callback URL to `https://<production-domain>/api/webhooks/whatsapp` with the value already stored in `WHATSAPP_WEBHOOK_VERIFY_TOKEN`.
This is only needed for delivery and read receipts in the admin WhatsApp Inbox.
Sending works without it.

## How to confirm it went live

Upload one ECG from the admin camp desk against a real registration.

The toast tells you directly.
If it still says "test mode: WhatsApp isn't connected", the environment is not live and the problem is configuration, not Meta.
If that caveat is gone, the app believes it is live and the send reached Meta.

Then confirm in the database that the row is a real send rather than a simulated one:

```sql
select template_name, message_type, status, provider, metadata from whatsapp_messages order by created_at desc limit 1;
```

A real send has `provider = meta_cloud` and no `"simulated": true` in `metadata`.
A failed send has `status = failed`, and the error text from Meta is logged by `sendWhatsAppDocument`.

## If the template is not approved yet

Nothing breaks.
`deliverReportOnWhatsApp` falls back to the `nivar_camp_report_ready` secure-link template, so the patient still gets one message with a link to their Camp Pass.
The patient can still view and download the file in the app, which does not depend on WhatsApp at all.

## Reproducing the local test

The local stack needs Docker Desktop running.

```bash
pnpm supabase:up && pnpm db:migrate && pnpm seed
```

Customer login is hidden by default on this branch.
`NEXT_PUBLIC_MOBILE_OTP_ENABLED` defaults to false, so `/login` offers only Google, which is not configured locally.
To sign in as a patient locally, set both of these in `apps/web/.env.local` and revert them afterwards:

```
NEXT_PUBLIC_DEMO_MODE=true
NEXT_PUBLIC_MOBILE_OTP_ENABLED=true
```

Then sign in at `/login` with the demo phone `9876543210` and OTP `123456`.
Staff sign in at `/staff/login` as `admin@nivar.health` with password `nivar123`.

Note that admin and patient sessions share one `nivar-auth` localStorage key per origin.
Signing in as admin in a second tab overwrites it, so use separate browser profiles if you need both roles reading the API at once.
