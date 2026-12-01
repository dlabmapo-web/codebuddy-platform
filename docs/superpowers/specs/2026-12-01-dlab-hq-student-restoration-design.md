# D.LAB HQ-requested student restoration

Date 2026-12-01

Branch `feat/dlab-hq-student-restoration`, based on `origin/feat/cove-studio-v2` at `ffc6a2c2`.

## 1. Outcome

D.LAB HQ has implemented its side of the explicit restore request and provided a test student in 대치(샘플). Cove must handle that request before the joint production test. On success, the campus manager can see the student's original Cove account and campus membership as Active before the student signs in.

HQ deliberately requests recovery only after verifying the student in OS. Routine profile updates, periodic sync and course re-enrollment continue to send the existing payload. Keeping those requests separate from recovery avoids reactivating accounts that Cove removed during duplicate cleanup.

The existing D.LAB SSO return path continues to restore eligible saved class enrollments. The HQ request restores campus access before login. Classes remain pending for that existing SSO path, and older removals without saved enrollment history require a confirmed roster. The Platform Admin recovery control has its own design.

## 2. HTTP contract

Continue using `PUT /v1/users/{external_user_id}` and the existing inbound credentials, rollout policy and required `X-Request-Id` header. Add an optional UUID string `restore_request_id` to the inbound PUT schema only. Keep the OS login payload schema independent of that field. The delivery header identifies a single HTTP request for tracing. HQ generates one restore UUID per deliberate recovery and reuses it on every retry.

| Request | HTTP | Result |
| --- | --- | --- |
| Valid ordinary PUT for a deleted student or an active student with a Left membership | 200 | Preserve the existing restricted outcome and keep access unchanged. |
| First eligible restore UUID for an existing removed student and their mapped campus | 200 | Commit restoration of the original account and campus membership and record the receipt. |
| First eligible restore UUID for an already active account and membership | 200 | Record the receipt and acknowledge that both were already active. |
| Completed UUID replayed for the same OS user and campus | 200 | Acknowledge the receipt. Apply zero account, membership, profile or class changes, including after a later removal. |
| Completed UUID reused for a different OS user or campus | 409 | Reject the conflict before applying any source or access changes. |
| Malformed, unauthorized, ineligible, stale or temporarily unprocessable new request | Existing error status conventions | Return a reason code and leave the restore UUID unconsumed. |

Keep the existing response envelope, including the current delivery `request_id`. A tagged success adds `restoration.restore_request_id` and `restoration.outcome`. A new completion uses `restored` or `already_active` and includes `restoration.account_status` and `restoration.membership_status` as `ACTIVE`. The outer outcome is `applied` for a restoration and `unchanged` for an already-active result. A completed replay uses `already_processed` and outer outcome `unchanged`. Omit the status fields in that response so it makes no claim about present-day access. Its user and membership IDs identify the original receipt targets. Ordinary requests retain their existing wire shape and legacy error handling.

## 3. Recovery rules and transaction

1. Authenticate and validate the ordinary inbound request first. Route untagged requests through the current directory sync. For a tagged request, look for its completed receipt before applying profile updates or enforcing source freshness. A matching replay returns immediately, even when its source version is now older or its student has since been deleted.
2. For a new UUID, find the existing D.LAB student by the route's external user ID and verify the selected campus by the payload's external campus ID. Verify that the original user, reserved sign-in ID, membership and D.LAB binding all agree. The student and campus must remain eligible under the existing OS access policy, with an active SSO-enabled mapped academy. Apply the existing source version rules for the new request. A current payload can explicitly request restoration without changing the student's source timestamp.
3. Require an existing recoverable state. An eligible active account with a Left membership can regain the membership. An eligible deleted account and its recoverable membership can be restored together. A source-related Suspended membership can recover when the source allows access and Cove has no independent local suspension. An independently suspended account or membership remains restricted. For a captured Left removal use the snapshot's prior-suspension flag. For a legacy Left removal with a local marker, require the matching successful deletion evidence and verify that the marker belongs to that deletion.
4. Use the existing per-user lock and D.LAB database serialization before the academy roster and target account locks. Recheck receipt identity, source freshness and current restrictions inside the write transaction. Reuse the existing database-backed membership restore guard and people revision update. Commit the account and selected membership changes, audit and receipt together. Any failed restore leaves account and membership restrictions intact and the UUID available for retry. Keep provider and notification calls outside database transactions.
5. Preserve the original user, membership and reserved sign-in IDs. Do not create a new student, transfer memberships, set a login timestamp or issue a session. A missing provider record can be recreated by the existing fresh D.LAB SSO path. Record an HQ-initiated audit action with the campus, logical restore UUID and delivery ID. Publish the usual targeted access notification after commit when access changes.

The additive migration creates a receipt table with a unique restore UUID, exact external user and campus IDs, original Cove user and membership IDs, the completion outcome and a completion timestamp. Receipts survive later removals. The database constraint and serialized receipt check prevent duplicate successful applications even if simultaneous deliveries target different users. A committed no-change receipt also consumes its UUID, so that request cannot restore the student after a later removal.

## 4. Implementation areas

- `packages/shared/src/integrations/dlab/contract.ts` for distinct inbound PUT and SSO schemas and the optional restore acknowledgement.
- `packages/api/src/integrations/dlab/dlab.controller.ts` and the directory service for routing, post-commit acknowledgement and unchanged ordinary sync.
- The existing D.LAB source eligibility, roster locking and local membership restore utilities for the write. Keep the source-version decision shared with ordinary sync and avoid duplicating the SSO session bridge.
- Prisma schema and an additive migration for completed restore receipts. Extend the existing D.LAB integration fixtures with authenticated route coverage and disposable PostgreSQL data.

The untagged path should incur no receipt query. Use indexed receipt lookups and bounded reads for a tagged request. Verify any new or changed read path with statement counts on disposable PostgreSQL per `AGENTS.md`.

## 5. Local acceptance and production handoff

1. In disposable PostgreSQL test the actual authenticated PUT. Verify ordinary 200 responses for Deleted and Left records and unchanged access. Verify a fresh eligible restore returns 200 and exposes the original IDs in the campus directory before login. Include a same-name account with a different external ID.
2. Retry the same UUID with a different delivery ID, after a newer OS update and after another Cove deletion. Each valid replay returns 200 with no new access or audit changes. A new eligible UUID can restore the student again. Cover the already-active receipt path and competing requests for the same UUID across different targets.
3. Cover stale first deliveries, ineligible students, independent local restrictions, campus mismatches and transaction rollback. Verify retry after rollback, first SSO with an absent provider record, and saved class recovery through the existing SSO path.
4. After local verification and authorized deployment, confirm the migration is applied. Use the exact external user ID supplied privately by HQ and verify the 대치(샘플) mapping. Record the original IDs and statuses. Perform the normal Cove removal for that exact test account before notifying HQ.
5. Ask HQ to send their restore request. Correlate the delivery and restore IDs and verify a 200 response, one completed receipt and one restoration for that target. Confirm the same account and membership are Active in Cove before the student signs in. Ask HQ to retry the same UUID and verify a second 200 with one receipt and one restoration. The replay-after-second-deletion case is covered locally.
