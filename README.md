# Croissant Siri Logger

Hands-free feline diabetes record keeping with Siri, Apple Shortcuts and Google Apps Script. No separate database or paid automation service is required.

**Record keeping only.** This tool does not recommend doses or verify that an injection actually occurred. Check the spreadsheet and your own administration records before making treatment decisions. Test on a copy of your sheet first.

## Supported spreadsheet

Annual tabs named by year (for example, 2026), headers in row 6, dates starting in row 7. Columns A–AE: Date, AMPS, Units, Time, +1 through +11, PMPS, Units, Time, +1 through +11, Weight (lbs), Remarks. Glucose is in mg/dL. Dates must already exist; the script does not create rows. Use the US-style AM/PM time format.

## Install

1. Create a standalone project at https://script.google.com/ using your own Google account with editor access to the sheet.
2. Copy Code.gs into the editor. In Project Settings, add script properties SPREADSHEET_ID (the ID between /d/ and /edit in your sheet URL) and TIMEZONE (an IANA timezone, e.g. America/Los_Angeles). The default timezone is Pacific; set the sheet and project timezone to match.
3. Generate separate SIRI_TOKEN and PWA_TOKEN locally with openssl rand -hex 32 twice. Save in Script Properties only. Authorize access when prompted.
4. Deploy > New deployment > Web app. Execute as Me; access Anyone. The endpoint is publicly reachable, but every API action requires the private token. Do not publish the token or deployment URL.
5. Copy the /exec URL. Keep the spreadsheet private or restricted to your intended collaborators.

## Shortcuts

Create a shortcut with Get Contents of URL (POST, JSON body), Get Dictionary Value (key message, from Contents of URL), and Speak Text (Dictionary Value). Include token and action as text fields. For commands requiring a value, prepend Ask for Input (Number), and set the JSON value field to that input. Allow decimal numbers for insulin. Use a distinct shortcut name and invoke it with Siri.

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

For insulin, save the numeric input as a Dose variable, ask for verbal confirmation of that exact dose, and only send the request if the answer is Yes. Log immediately AFTER administration; current time is recorded, not the actual injection time if entered later. Do not use fake doses in a live sheet. Read-only commands need no value field.


### Add Remark

Create a shortcut named `Add Remark` (or `Croissant Remark`). Ask for Input with type Text and prompt `What would you like to record?`. Use Get Contents of URL with POST and JSON fields `token`, `action` = `remarks`, and `value` = the dictated text. Extract `message` and speak it as in the other shortcuts. Optionally confirm the dictated text before sending. Existing remarks are preserved; each new remark is appended on a new line with the current local time. Remarks go in column AE of today's row. Blank remarks, remarks over 2,000 characters, formula cells and missing date rows are rejected. If a request times out, check the sheet before retrying to avoid duplicate remarks.

### Mid Cycle

Ask for the glucose number, then POST token, action=mid_cycle, stage=preview and value. If success is true, speak the returned message and ask for explicit verbal confirmation. On Yes, POST the same token, action and value, stage=commit, and the measured_at and confirmation fields from the preview response. Speak the returned message. Otherwise cancel without a write. Confirmations expire after five minutes. The closest +1 through +11 bucket is selected from the last recorded shot, including overnight cycles; the exact logging timestamp is stored in a note.

## API and limitations

Responses are JSON containing success and message; duplicate requests may also contain already_recorded. The script rejects occupied cells and inconsistent shot records. Read-back times for historical glucose entries are estimates, or unknown when no valid time is available. Manual edits and separate script deployments are not protected by this project's lock. A missing or stale record is not proof that a shot was skipped. Check the sheet if a network request fails.

## Updating an existing installation

Set SPREADSHEET_ID and TIMEZONE in your existing project's script properties before replacing the code. Keep legacy API_TOKEN only during migration. Delete it after testing both replacements. Save, then Deploy > Manage deployments > Edit > New version > Deploy. This preserves the URL and shortcut payloads. GitHub changes do not deploy automatically.

## Development

Run `npm test` with Node.js 22+. Tests use local mocks and do not contact Google. Keep real data, deployment identifiers and secrets out of Git. See the repository license.


## Security rollout
Includes the changes from PRs 2 and 4. Do not deploy those older branches over this version.
Check project editors, old active deployments and sheet sharing (including inherited access and Publish to web). Restrict access with the owner. If moving to a dedicated account, grant it editor access only to the intended sheet and update both clients to its new deployment URL.
Set unique random SIRI_TOKEN and PWA_TOKEN. Test last_glucose separately with each, then delete API_TOKEN. Old clients using that value will stop working. Retire unused deployments, which may still execute older code. Do not paste credentials in URLs, Git, logs or chat.
Authenticated requests have a 60/minute fixed window per slot. This cannot prevent unauthenticated quota exhaustion. Logs include authorized client label, allowlisted action and success only. PWA cannot mark skips. Both clients can read today (date, cycles.am and cycles.pm with display strings glucose, dose, time, readings +1 to +11). Blank entries do not establish that a shot was missed.
For remarks generate a fresh UUID as request_id per new note and reuse on retries. Latest 50 IDs are reserved before writing under the script lock. An interrupted save can leave a reservation without a note. Verify in Sheets before creating a new request. Legacy requests without IDs have no replay protection.
