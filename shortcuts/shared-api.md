# Shared API shortcut

Use this optional helper to keep the endpoint and Siri credential in one private shortcut. Keep the original callers until you have verified their replacements.

## Build Croissant API

1. Create a shortcut named **Croissant API**. Add two Text actions and use Set Variable after each to save your existing Apps Script /exec URL as Endpoint and the value of SIRI_TOKEN as Token. Keep PWA_TOKEN and CONNECTION_KEY out of Shortcuts.
2. Use Get Dictionary from Input with **Shortcut Input** explicitly selected. Use Set Dictionary Value to set the key `token` to Token in that dictionary. Save the updated dictionary as Authenticated Request.
3. Use Get Text from Input on Authenticated Request to serialize the complete dictionary as JSON. Use Get Contents of URL with Endpoint, method POST, header `Content-Type` set to `application/json`, and request body File set to that text. If your editor cannot send the complete dictionary this way, retain the direct JSON callers.
4. Use Get Dictionary from Input on **Contents of URL** and Stop and Output with the response dictionary. Never output the authenticated request or send it to a caller-supplied URL.

## Migrate one caller at a time

Keep prompts and confirmations in the caller. Replace its network action with Dictionary followed by Run Shortcut → Croissant API, passing that dictionary. Start with `action` set to `last_glucose`. Get Dictionary Value for `message` from the shortcut result and speak it. Check `success` before proceeding. Stop on errors or missing responses.

| Action | Fields in addition to action |
|---|---|
| am_preshot, pm_preshot, am_insulin, pm_insulin | Numeric value. Preserve decimal doses and confirmation prompts. |
| last_insulin, last_glucose, today, am_skip, pm_skip | None. Confirm skips before sending. |
| remarks | Text value and optionally request_id |
| mid_cycle | stage set to preview and numeric value |
| mid_cycle after confirmation | stage set to commit, same value, measured_at and confirmation copied from preview |

For mid-cycle readings, save the entire successful preview, speak its message and ask for explicit confirmation. Cancel without writing on anything except Yes. After five minutes, start a fresh preview and confirm again.

For remarks, use a new UUID as request_id per note if available. Reuse it only for an unchanged retry. Without it, retries can duplicate notes. After a timeout or duplicate warning check the sheet before submitting again, since an ID may have been reserved before the write completed.

Keep configured shortcuts private. Anyone able to inspect the helper can copy its token. Avoid screenshots, exports and logging request bodies. Test writes only against a separate deployment using a copy of the sheet. After migrating all callers, update the helper when rotating SIRI_TOKEN. Update any remaining direct callers separately. No server deployment is needed for this shortcut change.
