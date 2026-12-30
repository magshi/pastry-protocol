# Pastry Protocol handoff

Snapshot from December 30, 2026. Read [AGENTS.md](AGENTS.md) first. Check current GitHub branches and releases before acting on this snapshot.

## Start here

**Find out why the signed-in dashboard stays on “Checking the sheet…” in Safari.** Keep the existing connection intact. Use synthetic fixtures for writes. The caregiver uses this for real insulin records and needs to distinguish an unverified entry from a blank cell.

- Main at handoff was `320ed08` (PR #17). Private Sites version 9 was published from Sites source commit `40e37e4`. The GitHub and Sites repositories have separate histories.
- [PR #18](https://github.com/magshi/pastry-protocol/pull/18), branch `fix/refresh-deadline` at `efe06dd`, is open. CI passed and 47 tests passed locally. It has **not** been deployed. Review it before writing another timeout fix. This handoff does not authorize merging it.
- The caregiver updated the standalone Apps Script manually. The last observed active deployment was version 3. Its precise source revision has not been verified. Saving editor code, updating the active deployment and publishing the frontend are separate operations.

## Evidence from the incident

| Observation | What it establishes |
| --- | --- |
| The app previously returned a missing SPREADSHEET_ID error. After setting the property, the caregiver ran testSpreadsheetAccess in the editor successfully. | The editor could open the sheet and locate today's row. That test did not exercise the deployed web app. |
| A temporary editor test using ScriptApp.getService().getUrl() and UrlFetchApp returned HTTP 401. | The HTTP test failed. The exact target and redirect stage were not captured. Code.gs normally reports a rejected token in a JSON response with HTTP 200. |
| The active web app showed “Execute as Me” and “Anyone”. The last eight deployment ID characters matched Settings. | An old deployment is less likely. The suffix alone cannot verify the deployed code or credential. |
| The signed-in app displayed “Connection saved” and the masked ID, then stayed on “Checking the sheet…” with no successful sync. | The Worker retrieved the saved connection. The subsequent dashboard read remains unverified. |
| Safari reported access-control failures for /api/log and an inline-script CSP violation. Sites logs returned no events in the queried windows. | Neither the failing request stage nor the source of the blocked script is known. An unauthenticated browser reached the ChatGPT sign-in screen as expected. |

## Next debugging session

1. Start with a fresh checkout. Run `git status --short`, inspect #18 and run `npm run verify` with Node 22+ and Bash. Tests use mocks and the isolated build uses an example manifest. No Google login or clasp installation is needed.
2. Follow the request in [pwa/worker/index.js](pwa/worker/index.js) from restore → connection_status → refreshInside → today with summary enabled. The browser only calls same-origin /api/log. The Worker handles the Google POST and expected redirect. [Code.gs](Code.gs) handles authentication, locking, reading both annual tabs and building the summaries. Older responses may trigger last_glucose and last_insulin fallback reads.
3. Compare #17 and #18. The old timeout relies on cancellation and applies separately to each request. #18 races the response body against a timer, shares a 12-second dashboard budget and handles display failures. This bounds waiting in tests. It does not identify why a real request fails. Check whether a visibility change restarts a refresh.
4. With authorized access, reproduce one read in the signed-in owner's session. Record only the action, elapsed time, HTTP status, redirect occurrence and response type. Compare with Apps Script **Executions** at the same time. If no execution appears, isolate the browser, sign-in boundary and Worker stages. If execution starts, check duration, lock wait, spreadsheet reads and deployment version. Distinguish an HTTP 401 from a JSON rejection and from a login page returned as HTML.
5. If diagnostics are needed, use a reviewable PR with sanitized stage names and timings. Never log request bodies, credentials, sheet data, cookies, full URLs or redirect locations. Keep CSP and origin checks in place. Do not publish the app publicly to troubleshoot sign-in.
6. Verify success with a read-only refresh, updated sync time and agreement with the sheet. Check the weekly view separately. Never infer that a dose was missed from a blank or stale card. Never retry an uncertain write automatically.

## Architecture and product choices

- Pastry Protocol is the project name. Croissant is the app name and the cat is female. Preserve the compact portrait, dark aubergine palette, gold accents, readable numbers and simple morning/evening controls. Keep Siri replies conversational. Label estimated times and keep care notes out of the session cache.
- Siri calls Apps Script directly. The private PWA uses an authenticated Worker. #17 removed browser credential editing and deletion. Settings shows connection health, deployment suffix and last successful sync. The existing identity-bound encrypted R2 record needs BUCKET and the original CONNECTION_KEY. Preserve both. See [README.md](README.md) for optional owner-bound runtime configuration. No routine re-entry is expected.
- Apps Script properties include SPREADSHEET_ID, TIMEZONE, SIRI_TOKEN and PWA_TOKEN. API_TOKEN is legacy compatibility. The caregiver's exact token migration state is unknown. The care_week action requires the PWA credential. Do not rotate or remove credentials as a diagnostic step.
- The spreadsheet is the record of truth. The app records pre-shots, administered insulin, confirmed mid-cycle readings and timestamped remarks. The weekly view and editable wellness prompts already exist. No dosing advice, queued offline writes or automated medication entries.

## Release and follow-up

Use [README.md](README.md) and [SECURITY.md](SECURITY.md) for release and recovery instructions. GitHub holds reviewed source. An authorized backend release updates the existing deployment in place to preserve the /exec URL. An authorized frontend release copies reviewed PWA files to the existing private Site, retains its hosting manifest and secrets, and verifies the published version. If Codex lacks Sites access, report the exact GitHub revision for publication in the original ChatGPT workspace.

After restoring reliable reads, review clasp development advisories before authenticated CLI use. Keep the repository private pending a broader disclosure review. Discuss private backups and recovery testing before creating copies of care records.
