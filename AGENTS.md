# Working on Croissant

This guide applies to the whole repository. Croissant is a female senior cat. Her caregiver uses an iPhone and Siri for fast, accurate diabetes record keeping. An incorrect or stale record can affect real care decisions.

## Standing security review

Apply [SECURITY.md](SECURITY.md) automatically on every task. Before changing code, identify affected permissions, trust boundaries, sensitive data and failure modes. Review the diff, use synthetic regression tests and run the required checks before merge. Include a concise security impact and evidence in each PR and release report, even when the user did not ask. Distinguish verified controls from unknown account settings. Stop and escalate exposures, failed gates, unresolved high-risk changes and unapproved access changes. Never put deployment credentials in CI or automate production access without explicit owner approval. Treat any Apps Script push as live for triggers.

## Start here

- Read README.md, check git status and inspect the relevant implementation and tests. Preserve unrelated edits. Keep changes focused and use reviewable PRs.
- GitHub is the source of truth for application code. Google Sheets holds the care records. A merged change does not prove either service is running that version.
- If pwa/ is absent, check PR #6 for the frontend and #7 for the expanded README before starting frontend work. Do not recreate the app from scratch or assume the deployed UI is on your branch.
- Keep sensitive details out of code, screenshots, fixtures, CI output and PRs. Use synthetic records and placeholder identifiers. Do not ask the user to paste credentials into chat.

## Architecture and boundaries

- Code.gs runs on Google Apps Script V8 as a standalone web app under the deployer's account. Siri shortcuts POST JSON directly to /exec. The private PWA sends same-origin requests to /api/log. Its Worker forwards allowed actions to the same script. Keep business rules in Code.gs so both clients agree.
- Keep the existing shortcut names and payloads compatible. Responses contain success and message, sometimes already_recorded. An HTTP 200 alone does not establish a successful write. Preserve clear spoken errors and distinguish existing records from new saves.
- Sheet layout is maintained externally. Annual tabs use four-digit years, headers on row 6 and existing date rows from row 7. Preserve FDSG formulas, template conventions, formatting, validation, notes and sharing. Adapt the logger to the template. Never insert, delete or reorder annual rows or columns, replace formulas (including those displaying blank), or write into merged ranges. Fail closed on unfamiliar headers. The app-managed Readings tab is separate.
- Identify each tab by row 6, never by year alone. Full layout uses B/C/D and P/Q/R for glucose, units and time, E–O and S–AC for +1 through +11, AD for weight and AE for remarks. Compact uses B/C and O/P for glucose and units, D–N and Q–AA for +1 through +11 and AB for remarks. Compact shot times live in Units cell notes. Keep the dose numeric. Never infer injection time from a schedule or use a stale note.
- Use the configured sheet timezone, normally America/Los_Angeles. The app currently displays Pacific time. Check midnight, year boundaries and daylight saving changes. Distinguish actual logging time from estimated historical times.

## Record integrity

- Record keeping only. Never calculate or suggest insulin doses, prefill a dose from history, or infer an injection or skip from missing data. Keep unavailable, blank, skipped and recorded states distinct.
- Require explicit confirmation of the exact dose after administration. Keep positive decimal units and positive whole-number glucose in mg/dL. Preserve AM/PM checks, occupied-cell and formula protections, layout validation and script locking. The script lock cannot prevent manual edits.
- For mid_cycle, preview first. Show the proposed cycle and hour. Only on confirmation send commit with the unchanged value, measured_at and confirmation. Preserve five-minute expiry, target revalidation, overnight PM handling and refusal of ambiguous shots or occupied annual targets. An explicitly confirmed repeat may append only to Readings, leaving the original numeric cell untouched. Never store tokens or confirmation signatures there.
- Append timestamped plain-text remarks to today's layout-specific Remarks cell, preserving existing content. Reject formulas in the destination and prevent formula injection. Keep the 2,000-character input limit. Reuse request_id for retries of the same remark. The last 50 IDs are reserved before writing, so a reservation alone cannot prove a save.
- Never queue offline writes or retry ambiguous writes automatically. Tell the caregiver to check the sheet. Refresh from the backend after changes and on return to the app. Keep stale-data warnings visible when records cannot be verified.

## Security

- Script Properties hold SPREADSHEET_ID, TIMEZONE, SIRI_TOKEN and PWA_TOKEN. API_TOKEN is temporary legacy compatibility. Keep credentials independent. Preserve the PWA skip restriction, authenticated rate limits and sanitized logging. Do not restore token-printing setup code.
- Keep Sites owner-only. Trust identity headers only behind the authenticated hosting boundary. Check identity, origin and action server-side. Validate Google destinations and redirects. Never forward credentials to the redirect target. Regular log requests must not override the saved endpoint or token.
- The Worker encrypts the connection per user with AES-GCM in R2 (BUCKET). CONNECTION_KEY is a separate runtime secret. Preserve both across releases. Never persist credentials in browser storage or include them in URLs. Forgetting a connection and revoking a token are distinct operations.
- Do not rotate keys, change permissions, merge PRs, publish releases or touch live care records unless the user authorizes that operation. Never test with fake entries on the live sheet.

## UI

Keep the single-screen, mobile-first dark design. Preserve Croissant's illustrated portrait, blue and green eyes, aubergine background, gold details, blush actions and italic serif headings. Prioritize readable numbers, large touch targets and clear confirmation. Keep the latest readings, compact AM/PM cards, mid-cycle and remarks close at hand. Avoid unnecessary navigation or decoration.

## Validation and delivery

Use Node.js 22+ from the repository root. No live credentials are needed for mock tests.

- Backend tests — `npm test`
- Frontend tests when present — `node --test pwa/tests/*.mjs`
- For a local PWA build, if pwa/.openai/hosting.json is missing, copy pwa/.openai/hosting.example.json to that ignored path for validation only. Never overwrite a real manifest. Run `(cd pwa && npm run build && npm run validate)`. Do not commit dist/ or a private manifest.
- Add regression tests for changed behavior. Cover failures as well as success, especially duplicates, canceled or expired confirmations, wrong cycle, unauthorized requests and stale results. Check mobile layouts with mocked data, including long errors and partial records.
- For an authorized release, deploy only the backend to the existing Apps Script deployment as a new version to preserve /exec. Publish the Worker separately through Sites from reviewed pwa/ sources, retaining its hosting manifest, access policy, bucket and key. Compare copied files against the reviewed GitHub revision and record both revisions. If both services change, preserve compatibility during rollout.
- Bump SCRIPT_RELEASE with every Code.gs release so Settings identifies the running backend. Keep diagnostics read-only and free of tokens, sheet identifiers and records.
- In the PR, state what changed, tests actually run, remaining verification gaps and any deployment or shortcut migration steps. Distinguish local tests, publication and live verification.
