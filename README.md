# Pastry Protocol

Read the [security standard and recovery plan](SECURITY.md) before changing or releasing this project. A source upload immediately changes the code used by installed triggers.

*Critical care infrastructure for one very important cat.*

Use Siri or the private iPhone web app to log Croissant’s care. Both clients use the same Google Apps Script and annual Google Sheet. The sheet holds the records.

**Record keeping only.** This tool does not recommend doses or verify that an injection actually occurred. Check the spreadsheet and your own administration records before making treatment decisions. Test on a copy of your sheet first.

## Supported spreadsheet

Use the existing FDSG annual tabs named by year. Headers are on row 6 and dates start on row 7. Each day needs an existing date row in A. The script recognizes each layout by its headers, including across New Year. Leave the template columns, formulas and formatting in place.

| Layout | AM pre / units | AM +1–11 | PM pre / units | PM +1–11 | Shot times | Weight | Remarks |
|---|---|---|---|---|---|---|---|
| Full (2026) | B / C | E–O | P / Q | S–AC | D and R | AD | AE |
| Compact (2027) | B / C | D–N | O / P | Q–AA | Notes on C and P | None | AB |

Glucose is in mg/dL. Full tabs use US-style AM/PM times. On compact tabs the app and Siri append a time to the existing Units cell note when recording a shot. Hover over the cell in Google Sheets to see it. The note is visible to spreadsheet viewers. Preserve that line when editing notes. A manual dose without a matching time cannot anchor automatic mid-cycle logging. A changed or moved note may invalidate the time. Clearing and reentering the very same dose may leave a matching old note, so check it after manual edits.

Dose and note writes are separate. After an error, check both the Units cell and its note before retrying. The script lock cannot stop someone editing the sheet at the same moment. Unrecognized layouts, merged targets and formula destinations require review. Do not change FDSG headers to work around a failed check.

## Install

1. Create a standalone project at https://script.google.com/ using your own Google account with editor access to the sheet.
2. Copy Code.gs into the editor. In Project Settings, add script properties SPREADSHEET_ID (the ID between /d/ and /edit in your sheet URL) and TIMEZONE (an IANA timezone, e.g. America/Los_Angeles). The default is Pacific time. Set the spreadsheet and project time zones to match. The app uses Pacific dates.
3. Run `openssl rand -hex 32` twice locally to generate separate `SIRI_TOKEN` and `PWA_TOKEN` values. Set the server copies in Script Properties. Give each client only its own token. Authorize access when prompted.
4. Deploy > New deployment > Web app. Choose **Execute as me** and **Anyone** for access. The endpoint is publicly reachable, but every API action requires the private token. Do not publish the token or deployment URL.
5. Copy the /exec URL. Keep the spreadsheet private or restricted to your intended collaborators.

## Connect the private app

Open the private Site in Safari, sign in and choose Share → Add to Home Screen. The Settings panel shows connection health, the last eight deployment ID characters and the last successful refresh since launch. Refresh reads the sheet. Credentials cannot be entered or removed in the browser.

Keep the Site owner-only. Preserve `BUCKET` and `CONNECTION_KEY` across releases.

- **One existing encrypted connection** — In Site settings → Environment variables, add only `PWA_TOKEN` with **Secret** enabled. Match the Apps Script property, deploy the updated frontend with that environment, then reopen the app and check Glucose history. The signed-in user must own the only saved connection. The app uses its saved URL and leaves the encrypted record untouched. An invalid secret does not trigger a retry with the old token. Removing the variable and redeploying restores the saved token if still valid. Leave `API_TOKEN` in Apps Script while Siri depends on it.
- **Fresh installation or explicit override** — Set all three private runtime values together, `PWA_OWNER_ID` (authenticated Sites user ID), `PWA_EXEC_URL` (Apps Script web app URL) and `PWA_TOKEN`. Only the specified user can use this connection. Partial owner or URL configuration blocks access.

The dashboard displays the latest records and today's AM/PM entries. Verified blank fields show **+ Add**. Recorded values replace that action. Open **Today’s entries** for the daily record and **Settings** for sync status and refresh. Tap an empty field to open its entry form. Log shots immediately after giving them. The app never queues offline writes.

### Home Screen updates

The app compares its build with a small uncached release marker on launch, on return, when the device comes online and every five minutes while visible. This check does not read the spreadsheet. A new client reloads automatically when idle. Open entries, unsaved remarks, pending saves and confirmations prevent automatic navigation. A visible receipt or expanded history also waits for you to choose **Settings → Update app**. Use **Settings → Check for updates** to check manually. A failed check leaves the current page intact.

For an older installation without that control, first finish any entries and verify any uncertain saves. Close the standalone app from the app switcher and reopen the same Home Screen icon to load the new client. Home Screen icon artwork is managed separately by iOS.

### Saved dashboard

After verifying the connection, the app can show the last saved summary and AM/PM values from the same Pacific calendar day while it checks the sheet. The timestamp shows when the last refresh started. Insulin and pre-shot entry buttons stay unavailable until today's row is verified. The first load on a device still needs a sheet read. The script normally reads seven days of values and notes and falls back to full history when necessary.

The browser stores this summary in local storage across sessions. Use **Settings → Clear saved dashboard** on a shared device. A successful refresh saves a new copy. Credentials, remarks and chart history stay out of this cache.

### Lantus vial age

Put `NEW LANTUS VIAL OPENED` in column B on a separate banner row. Column A of the row immediately below must contain the opening date. Keep the dated rows intact. After a fresh sync, the app shows the latest matching opening date and elapsed calendar days in **Settings**. It checks the current and previous annual tabs. It ignores ordinary remarks and future dates. On the opening day it shows **Opened today**. This is a date tracker only.

## Shortcuts

Optionally [set up one shared Croissant API shortcut](shortcuts/shared-api.md) to maintain the /exec URL and SIRI_TOKEN in one place. Existing shortcuts can keep calling Apps Script directly.

Create a shortcut with Get Contents of URL (POST, JSON body), Get Dictionary Value (key message, from Contents of URL), and Speak Text (Dictionary Value). Set token to SIRI_TOKEN and action to the command name in the table. For numeric commands requiring a value, prepend Ask for Input (Number), and set the JSON value field to that input. Allow decimal numbers for insulin. Use a distinct shortcut name and invoke it with Siri.

| Shortcut | action | value |
|---|---|---|
| AM Pre-shot | am_preshot | glucose |
| PM Pre-shot | pm_preshot | glucose |
| Morning Insulin | am_insulin | units |
| Evening Insulin | pm_insulin | units |
| Last Insulin | last_insulin | none |
| Last Glucose | last_glucose | none |
| Skip AM Insulin | am_skip | none |
| Skip PM Insulin | pm_skip | none |

For insulin, save the numeric input as a Dose variable, ask for verbal confirmation of that exact dose, and only send the request if the answer is Yes. Log immediately after administration. The script records the time of entry. Do not use fake doses in a live sheet. Read-only and skip commands omit `value`. Skip commands write a record.

### Add Remark

Create a shortcut named `Add Remark` (or `Croissant Remark`). Ask for Input with type Text and prompt `What would you like to record?`. Use Get Contents of URL with POST and JSON fields `token`, `action` = `remarks`, and `value` = the dictated text. Extract `message` and speak it as in the other shortcuts. Optionally confirm the dictated text before sending. Existing remarks are preserved; each new remark is appended on a new line with the current local time. Remarks go in column AE on full tabs and AB on compact tabs. Blank remarks, remarks over 2,000 characters, formula cells and missing date rows are rejected. If a request times out, check the sheet before retrying to avoid duplicate remarks.

### Logging an earlier entry

With Apps Script 2.5.0, tap **Now** inside a form or choose **Log an earlier entry** on the dashboard, even if today's slots are full. Enter the actual date and Pacific time. Confirm insulin only after checking the date, time and dose. Use this for missing entries. Existing doses and first readings stay in place. The app rejects future times, ambiguous or nonexistent Pacific times and mismatched morning/evening slots.

The private app sends a separate backdate action so an outdated deployment cannot mistake a historical event for a new one. The recorded date selects the sheet row. For overnight mid-cycle readings the shot selects the cycle. Preview and confirmation expire five minutes after preview, regardless of the age of the reading. Backdated cell notes preserve both event time and save time. In Readings, column A records receipt and the existing epoch column holds the measurement instant used by history. Reminders follow the latest injection and skip targets already past when that injection was entered.

Skip logging remains restricted to shortcuts. Existing shortcuts work unchanged. A shortcut explicitly recording an earlier skip can POST action=backdate with entry=am_skip or pm_skip, event_date as the Pacific YYYY-MM-DD date, and occurred_at as a UTC ISO instant with seconds and milliseconds zero. The Units cell note records the skip time. No shot time or dose is inferred.

### Mid Cycle

On the first new glucose save, Apps Script creates **Readings** in the same spreadsheet. It shares the spreadsheet’s visibility. No new shortcut fields or setup are needed. Existing data stays in the annual tabs. There is no backfill.

The first reading for a slot stays in its annual cell. New pre-shots and first mid-cycle tests also get an **Annual** copy in Readings. If a +1 to +11 cell already holds a numeric reading, confirm a separate test only if you actually retested. The new **Additional** row appears in history, today’s timeline by local event date, and last glucose. Its sheet cycle stays with the original shot, even overnight. Identical values from fresh previews are allowed. Reusing a confirmation cannot add another row. Formula cells, ambiguous values and pre-shot replacements remain blocked.

For ordinary entries, the time is when the preview started for mid-cycle tests or when the script received a pre-shot, not a meter timestamp. Keep the Readings headers and epoch column intact. Annual copies are informational. Correct a first reading on the annual tab and a repeat in Readings. If a save times out, inspect both tabs before retrying. The two writes are separate and a failed copy does not undo an annual save.

Ask for the glucose number, then POST token, action=mid_cycle, stage=preview and value. If success is true, speak the returned message and ask for explicit verbal confirmation. On Yes, POST the same token, action and value, stage=commit, and the measured_at and confirmation fields from the preview response. Speak the returned message. Otherwise cancel without a write. Confirmations expire after five minutes. The closest +1 through +11 bucket is selected from the last recorded shot, including overnight cycles; the exact logging timestamp is stored in a note.

## API and limitations

POST JSON to `/exec` with `token` and `action`. The table above covers routine commands. The other actions are remarks (text value and optional request_id), mid_cycle (two stages above) and today (read-only, no value). The PWA sends a UUID for remarks and reuses it when retrying an unchanged, unconfirmed remark on the same page. Reloading clears the pending ID.

Responses contain `success` and `message`. Duplicate requests may also contain `already_recorded`. The script rejects overwriting occupied glucose and insulin fields. Remarks append to existing text. Check `success` even when the HTTP status is 200. Read-back times for historical glucose entries are estimates, or unknown when no valid time is available. The script lock protects writes within this Apps Script project. Reads release it after rate limiting. Manual edits and other script projects can still change the sheet. A missing or stale record is not proof that a shot was skipped. Check the sheet if a network request fails.

## Updating an existing installation

Set SPREADSHEET_ID and TIMEZONE in your existing project's script properties before replacing the code. Keep legacy API_TOKEN only during migration. Delete it after testing both replacements. Save, then Deploy > Manage deployments > Edit > New version > Deploy. This preserves the URL and shortcut payloads. GitHub changes do not deploy automatically.

## Security rollout

To rotate one credential, replace its Script Property, update that client and verify last_glucose. Update every shortcut that embeds the Siri token. A revoked credential stops working immediately.
Check project editors, old active deployments and sheet sharing (including inherited access and Publish to web). Restrict access with the owner. If moving to a dedicated account, grant it editor access only to the intended sheet and update both clients to its new deployment URL.
Set unique random SIRI_TOKEN and PWA_TOKEN. Test last_glucose separately with each, then delete API_TOKEN. Old clients using that value will stop working. Retire unused deployments, which may still execute older code. Do not paste credentials in URLs, Git, logs or chat.
Authenticated requests have a 60/minute fixed window per slot. This cannot prevent unauthenticated quota exhaustion. The script’s audit log includes the client label, action, success, processing stage and elapsed milliseconds. The PWA cannot mark skips. Both clients can read `today` (date, cycles.am and cycles.pm with display strings glucose, dose, time, readings +1 to +11). Blank entries do not establish that a shot was missed.
For remarks, generate a fresh UUID as request_id per new note and reuse on retries. The last 50 IDs are reserved before writing under the script lock. An interrupted save can leave a reservation without a note. Verify in Sheets before creating a new request. Legacy requests without IDs have no replay protection.

## Troubleshooting

- **HTTP 401 on `/api/log`** — reopen the private app and sign in with the owner account. A 401 on `manifest.webmanifest` is a separate request.
- **Unauthorized request in the JSON response** — check the client token against its Script Property and verify the active `/exec` URL.
- **Sheet busy or refresh timed out** — wait a moment, then refresh. Dashboard summary reads share a 12-second deadline. Check the latest Apps Script execution for the stage and elapsed time. A browser timeout can leave the server running.
- **Unknown action or missing daily entries** — verify the live script version, year tab, headers, date row and timezone. Do not assume a blank field means no dose was given.
- **Timeout or duplicate** — inspect the sheet before retrying. For an expired mid-cycle confirmation start a new preview.
- **Storage unavailable** — verify the BUCKET binding and original CONNECTION_KEY. If the key was lost, configure the runtime override above.

## Source and releases

The private app keeps its HTML, CSS and browser scripts in `pwa/client/`, images in `pwa/assets/` and server code in `pwa/worker/`. The dependency-free build uses an explicit list in `pwa/scripts/bundle.mjs` to assemble the classic browser script and a single Worker module. Edit source files only. The order of the client scripts matters for startup.

Use this repository as the source of truth. GitHub merges do not publish either service. The following workflow is manual.

1. Make changes on a GitHub branch. Run `npm run verify` at the root with Node.js 22 or newer to check for secrets, test both clients and validate the isolated build. Use mocks or a test sheet. Review and merge.
2. Deploy only Code.gs to Apps Script using the update steps above. Keep the PWA outside the Apps Script upload.
3. For Sites, copy the reviewed pwa/worker, pwa/client, pwa/assets, pwa/scripts, pwa/tests and pwa/package.json into the private Sites checkout. Preserve its tracked .openai/hosting.json and host secrets. For a new checkout use pwa/.openai/hosting.example.json as a template. Configure R2 as BUCKET and a secret CONNECTION_KEY generated once with openssl rand -hex 32.
4. From the Sites checkout run npm run build and npm run validate. From the clean reviewed GitHub checkout verify each copied directory with diff -ru pwa/worker "$SITE/worker" (repeat for client, assets, scripts and tests) and cmp pwa/package.json "$SITE/package.json", where SITE is the absolute Sites checkout path. Stop on differences. Publish through Sites with owner-only access.
5. Record the GitHub SHA and corresponding Sites version or Apps Script deployment version in the release notes. Verify read-only commands. Bring any emergency production edits back through a PR before the next release.

## Local Apps Script deployment with clasp (optional)

### One-time Mac setup

Use Node.js 22+ and the existing Google account. [Enable the Apps Script API](https://script.google.com/home/usersettings). In a current checkout on main run `npm ci --ignore-scripts && npm run clasp:setup`.

1. Paste the Script ID from Apps Script → Project Settings into Terminal.
2. Sign in to Google in the browser that opens. The temporary login manifest requests Apps Script project, deployment, web app deployment and email access. It is never pushed.
3. Paste the current web app URL from Deploy → Manage deployments, ending in /exec. Keep identifiers and credentials out of chat and Git.

Setup checks that the numbered deployment and Google editor match the local Code.gs. When comparing Google code with Git, setup and release allow one empty `function myFunction() {}` at the start, normalized line endings and trailing whitespace at the end of the file. Setup makes no changes to the remote project. The target is stored at ~/.config/pastry-protocol/target.json and the named pastry-protocol clasp profile uses ~/.clasprc.json. Keep both private. Rerun setup to reauthorize. To disconnect locally, run `npx --no-install clasp --user pastry-protocol logout` and remove the target file.

### Release an approved backend change

From clean main run `git pull --ff-only && npm run clasp:release`. Refresh dependencies with `npm ci --ignore-scripts` if the lockfile changed. Frontend-only changes require no Apps Script release.

The command checks main against origin, runs the full offline verification gate and skips unchanged code. It compares the editor to the deployed version, checks the previous code against Git history and stages only Code.gs and the existing Google manifest in a private temporary folder. A push replaces the project contents. Avoid editing Google during release. The command verifies the upload and numbered version before updating the same deployment. It never edits Script Properties, the sheet, or shortcuts.

If interrupted after upload, compare the Google editor with the previous deployed version before retrying. Unpublished edits, additional files and manifest changes stop the release. Review those manually. For rollback first follow SECURITY.md to handle the trigger and editor source. Then use Manage deployments → Edit on the same deployment and select the previous numbered version. After release check Diagnostics and the Siri last glucose shortcut. Never submit a test dose.

## Reviewing recent care

Open **Glucose history** and choose 7, 14 or 30 days. Tap a reading or date to inspect the day, or use the previous and next arrows. Filled dots show pre-shot readings and hollow dots show mid-cycle readings. Each column represents one sheet date in cycle order. Overnight values stay with the PM cycle. “Logged” uses a verified logging time. “Est.” uses the shot time plus the cycle hour.

The seven-day view prints recorded insulin units. Longer ranges show relative doses with exact units for the selected date. Dose changes compare consecutive verified shots only. New vial markers use the date immediately below the sheet banner. A dash means blank. Check uncertain entries against the sheet.

The private PWA-only `care_week` action defaults to seven days. If a shorter range appears, deploy the updated `Code.gs` as a new version of the existing Apps Script deployment to enable 30 days, historical logging times and vial markers.

Today's remarks appear as plain text in the expanded view. History and remarks stay out of the saved dashboard. Switching to a shorter range while a longer request is in progress reuses the same read. Refreshing or saving starts a fresh read. Under **Add remark**, tap a topic to insert an editable label. Enter the details yourself and review them before saving. Medication prompts never create an insulin entry or infer administration.

### Unconfirmed saves

If a pre-shot, insulin or remark form stays open past Pacific midnight, reopen it to confirm the new date. Mid-cycle readings follow their confirmed shot cycle. If a save loses its response, the app checks the dashboard without repeating the write. **Save unconfirmed** stays visible until you check the spreadsheet and select **I checked the sheet**. This only dismisses the warning. A missing entry during a refresh does not prove the request failed. Check your own administration records too. The tab remembers only the affected entry types and dates for recovery in session storage. Closing the tab or blocking storage can discard that warning.

### Diagnostics

Open **Settings → Diagnostics**. The last successful sync for this session appears just above the panel. **Refresh** checks the dashboard without writing to the spreadsheet. Verified means today’s row and both summaries loaded. Partial means the row loaded but a summary was unavailable. Unverified means the app could not verify today’s row. Saved data never confirms the current layout.

Apps Script reports its code release (starting at v2.2.0), independent of the Google deployment number and frontend build. Full tabs use Time columns and compact tabs use Units cell notes. Older deployments still work but need an update to report their version and layout. The panel reports the current sheet date’s tab only.

### Request timings

Open **Settings → Request timings** after refreshing. The most recent request of each type stays in memory until reload. Setup is the Worker connection lookup. Google includes the Apps Script call, sheet operations and response retrieval. Compare it with elapsedMs in Apps Script executions to investigate slow requests. A timeout can occur before the breakdown arrives. No extra sheet reads are made.

### Daily timeline

Expand **Today’s entries** for readings, insulin and remarks in Pacific time. A hollow dot and *Estimated* mark times calculated from a recorded shot and a cycle hour. A solid dot marks a recorded time, which may be when an entry was logged. The timeline groups entries without a reliable clock time separately. It checks the previous evening cycle for readings after midnight. If the timeline is incomplete or the sheet changed, refresh and check the spreadsheet before logging.

### Appearance

The portrait and palette follow Pacific time. Morning starts at 6 AM, afternoon at noon, evening at 5 PM and overnight at 10 PM. Changes wait for open dialogs to close. The theme conveys no information about whether a shot was given.

### Vet visit report

Open **Glucose history**, choose 7, 14 or 30 days and tap **Vet report**. The private app requests a fresh read with `care_week` and `report: true`. Deploy the current Code.gs to enable this option. Ordinary history reads still return only today’s remarks. The report opens with numeric test count, range, median and last recorded timed dose in the period. Every numeric test counts, including repeats. Color bands follow the sheet key, with 500 included in the highest band. The table separates AM and PM mid-cycle tests by labeled hour. Scroll sideways on small screens. The chart uses one scale for the full period. Longer reports move timestamps after the notes so the daily table stays compact. An overnight test stays with its PM cycle.

Review each section and uncheck **Include sheet remarks** to omit free text throughout the report. Vial openings and recorded dose changes remain visible. Use **Print / Save PDF** to open the system print dialog. Saved or shared copies can include private information. The app does not send the report to anyone or keep it in the saved dashboard.

## Optional Home Screen notifications

1. Use a distinct PWA_TOKEN on the private owner-only Site and in Script Properties. Keep existing Siri credentials. Release Code.gs with the usual `npm run clasp:release` from the configured Mac.
2. In the same Apps Script project, select **installReminderClock** and run it once as the owner. Approve Google’s trigger and external request permissions. If the manifest has explicit scopes, include script.scriptapp and script.external_request alongside the existing scopes. Check Triggers for one **checkReminders** clock. Running the installer again is safe. Confirm Settings shows Apps Script 2.5.0 and a successful refresh.
3. Open the private app from your iPhone Home Screen. Choose **Settings → Notifications**, turn on **Allow notifications**, customize the switches and tap **Save changes**. Allow the system prompt and send a test. One device can receive reminders. Moving to another requires confirmation. Turning the master switch off and saving removes the receiver. To remove the timer entirely, also delete checkReminders under Triggers and remove REMINDER_CLOCK from Script Properties.

The five-minute timer reads the sheet only while enrolled. It follows the recorded injection time, including late shots. Skips and uncertain times suspend shot and mid-cycle alerts. Vial age uses the opening banner and fires from 9 am in the configured zone on the selected day. Delivery is best effort. Clock delays, service limits or stale records can cause missed or outdated alerts. Events are reserved before sending and have no automatic retry. Verify the log independently. Messages may appear on a locked screen and never recommend a dose.

Keep REMINDER_SEED and REMINDER_DEVICE private. These Script Properties hold key material, the push subscription, preferences and delivery state. The Worker initializes the seed with Web Crypto. Apps Script sends encrypted Web Push directly to the browser’s service. No extra hosting or runtime npm install is needed. To reproduce the bundled Web Push primitives and licenses after source changes, run `cd push && npm ci --ignore-scripts && node build.mjs` and review Code.gs. The normal release still uploads only Code.gs and the preserved manifest.
