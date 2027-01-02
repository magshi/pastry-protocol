# Security standard

This is a personal care log. An incorrect injection record, an unauthorized read and a missed reminder have different consequences. Protect the records first. Reminders are optional and never authorize a dose. Stop feature work during a suspected incident.

## For every change

1. **Before writing code**, identify who can initiate the action, what they can read or change, where the data travels and what remains on the device. Check explicit authorization for production operations. Use synthetic fixtures. Never probe a live endpoint to test credentials or write test records to the real sheet.
2. **Before opening a PR**, review the complete diff for private material, new permissions, external destinations, dependencies and generated content. Add a regression test for each changed trust boundary. Include failed, duplicate, stale and interrupted operations where relevant. Never paste a token, subscription, sheet URL, OAuth link, personal account identifier, real reading or unredacted diagnostic into GitHub, chat or a test.
3. **Before merging**, require green Tests jobs on the exact head, a written security assessment, and review of the actual changes. Request explicit owner review for access changes, new Google scopes, release automation, secret handling, new external recipients and weakening these checks. An agent must not approve its own exception. Stop on suspected exposure, unauthorized access, ambiguous care writes, unknown production drift or a failed required check. Report blockers and safe recovery steps.
4. **Before release**, verify the reviewed SHA, target, access policy, current advisory status, rollback sources and service compatibility. Keep source review, merge, publication and live verification distinct. A merge is never production verification. Record versions privately. See the checklist below.
5. **After release**, report the change, security impact, checks run, production confirmation and any residual risk. Do not wait for a security question. If no release occurred, say so.

## Required controls

| Boundary | Standard and evidence |
| --- | --- |
| Public source and CI | Protect main with PRs, required checks from GitHub Actions, no force pushes or deletion, and no routine bypasses. Enable secret scanning, push protection and dependency alerts. Use read-only GitHub-hosted CI, no production secrets, no privileged PR workflows and no persistent checkout credentials. Pin actions to verified upstream commit SHAs. Inspect changes to workflows, lifecycle hooks, tests, ignored paths and the checkers themselves. |
| Release machine | Use a trusted checkout of the intended origin and a dedicated local profile. Never run unreviewed PRs, setup scripts or tests in the account that holds deployment credentials. Local code inherits that account's access. Keep Google credentials and target settings out of shared folders, logs and CI. Use file permissions restricted to the owner. Do not enable unattended release or a public-repo self-hosted runner. |
| Google | Keep editors to the minimum, use only needed scopes and inventory active deployments and installed triggers. Prefer an isolated owner account limited to the care sheet when redesigning ownership. Treat a source upload as a production change because installable triggers run editor HEAD. Never rely on the numbered web deployment alone for isolation or rollback. |
| Worker and hosting | Require exactly the intended owner at the hosting boundary. Verify identity, same origin, request type, scope and allowlisted operations. Treat identity headers as trusted only behind that boundary. Keep the private manifest separate. Use per-owner encrypted connection storage, separate secret configuration, constrained Google redirects and explicit response fields. Do not send credentials to redirects. |
| Client and shortcuts | Keep separate random credentials per client. No account or API secrets in browser storage, URL parameters, builds or shortcut exports. Allow only the documented minimal dashboard cache and value-free recovery flags. Keep report data in memory and render untrusted text as text. Explain lock-screen visibility, local copies and revocation before adding new data. |
| Apps Script | Authenticate and authorize each operation before accessing data. Preserve server-side validation, locking, rate limits, bounded inputs, separate client capabilities, fixed destinations and sanitized logs. Legacy support requires a migration plan. Do not delete a working credential until the replacement is verified with a read. |
| Care records | Preserve sheet layout, date and timezone checks, formula and merged-cell protections, note validation, dose confirmation, signed expiring previews and duplicate protection. Do not infer a dose or skip. Do not queue offline writes, overwrite care history, or automatically retry uncertain writes. Show the uncertainty and reconcile manually. |
| Push and reports | Keep registrations opt-in, device changes explicit and endpoints restricted. Never log subscription material. Validate expiry, suppress stale or skipped cycles and use synthetic delivery tests. A successful test push cannot verify the timer. Check the most recent scheduled execution separately. Treat reports, backups and notification previews as private. |

## Verification and ongoing review

- Run `npm run verify` in an isolated checkout. It checks the tracked tree, workflow and dependency rules, release entry point, tests and example build. The release helper repeats this offline gate. Static checks cannot guarantee that an edited workflow or test is safe. Inspect the diff independently.
- CI scans fetched history, checks both dependency trees and reproduces the notification bundle. Review all action versions and dependency PRs manually. Use `npm ci --ignore-scripts` only from reviewed lockfiles. Do not force a downgrade or run automatic fixes in a release checkout.
- On pushes and PRs the advisory job fails on new advisories, critical results or audit errors. A fixed list of pre-existing local tool findings at exact versions emits warnings. Those warnings are unresolved, not approval to release. Never expand this list to make CI green. Remove entries when resolved. Manual and weekly runs and `node scripts/check-advisories.cjs` locally fail on all findings. Review the first scheduled failure and each changed result. Review the existing backlog by 2027-01-09, then weekly until cleared.
- The owner triages alerts. Treat suspected exposure or possible incorrect care data immediately. Review high severity within one day and remaining findings within seven days. Ask for a dated, explicit risk decision when a safe fix is unavailable. Document scope, mitigation and expiry privately. Do not publish sensitive incident details.
- Monthly and after changes to ownership or integrations, verify GitHub collaborators, branch rules, app grants, CI permissions, Google editors, OAuth grants, deployed versions, timer executions, Drive sharing including inherited access and publishing, Site audience, saved devices and shortcut sharing. Record evidence or mark unknown. Every quarter and before year rollover rehearse recovery using a restricted test copy. Recheck immediately after an incident.

## Incident and rollback procedure

1. Pause deployment and automated processing for the affected boundary. Use independent records while verifying the sheet. Do not replay writes. Preserve timestamps, reviewed commit IDs and redacted evidence privately.
2. With owner approval, contain the affected access first. Revoke suspected grants or keys at the issuer, remove unintended sharing and disable affected deployments or timers. Reconnect only the intended clients. Removing a file or deleting a commit does not revoke credentials.
3. For Apps Script, inspect **both** editor HEAD and the active numbered deployment. If HEAD is suspect, pause the trigger before restoring reviewed source and manifest. Restore the prior numbered version on the existing deployment, verify both surfaces and only then re-enable the timer. Reverting only the deployment leaves triggers on HEAD. Restore a compatible private Site revision and verify access and secret bindings separately.
4. Reconcile sheet changes with independent care records, preserving valid later entries. Verify with read-only dashboard diagnostics, a shortcut read and the timer execution history. Use the opt-in test notification only with permission. Record the cause and add a regression check before resuming.

## Private release checklist

Run `npm run verify` from a Git checkout with Node 22+ and Bash. No installation, Google login or private hosting file is needed. This checks tracked worktree files, runs mock tests and builds an isolated example artifact. For an authorized release, record the reviewed Git commit, deployed Apps Script version and Sites release privately.

Before publishing source, fetch every branch and tag into a complete clone and run `node scripts/check-secrets.cjs --history`. The scanner checks common project secrets in file contents. It can miss encoded or unfamiliar formats. Also review author emails, commit messages, PRs, issues, artifacts, images, Actions logs and backups. Revoke exposed credentials before removing them from history. Keep the live Site owner-only even if the source becomes public.

Only install clasp for deployment. Use `npm ci --ignore-scripts` and review `npm audit` before signing in. The lockfile pins the CLI dependency tree. Review advisories and test updates in a separate checkout. Never use automatic forced downgrades on a release checkout.

### Recovery rehearsal

Before a release or year change, make a dated private copy of the spreadsheet in a restricted Drive folder. Check its sharing, formulas, cell notes and latest entries. Keep a separate copy of the deployed source and a private inventory of configuration names. Avoid exporting credentials. Verify the new annual tab has the expected headers, one row for January 1 and the correct spreadsheet timezone. Retain the previous tab for overnight readings.

Test recovery against a private copy with a separate script and credentials. Compare the latest recorded injections against independent records before resuming logging. Never replay uncertain writes. If production becomes unavailable, use the sheet directly and reconcile once before switching back.
