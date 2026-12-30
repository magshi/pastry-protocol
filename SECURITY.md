# Private release checklist

Run `npm run verify` from a Git checkout with Node 22+ and Bash. No installation, Google login or private hosting file is needed. This checks tracked worktree files, runs mock tests and builds an isolated example artifact. For an authorized release, record the reviewed Git commit, deployed Apps Script version and Sites release privately.

Before publishing source, fetch every branch and tag into a complete clone and run `node scripts/check-secrets.cjs --history`. The scanner checks common project secrets in file contents. It can miss encoded or unfamiliar formats. Also review author emails, commit messages, PRs, issues, artifacts, images, Actions logs and backups. Revoke exposed credentials before removing them from history. Keep the live Site owner-only even if the source becomes public.

Only install clasp for deployment. Use `npm ci --ignore-scripts` and review `npm audit` before signing in. The lockfile pins the CLI dependency tree. Review advisories and test updates in a separate checkout. Never use automatic forced downgrades on a release checkout.

## Recovery rehearsal

Before a release or year change, make a dated private copy of the spreadsheet in a restricted Drive folder. Check its sharing, formulas, cell notes and latest entries. Keep a separate copy of the deployed source and a private inventory of configuration names. Avoid exporting credentials. Verify the new annual tab has the expected headers, one row for January 1 and the correct spreadsheet timezone. Retain the previous tab for overnight readings.

Test recovery against a private copy with a separate script and credentials. Compare the latest recorded injections against independent records before resuming logging. Never replay uncertain writes. If production becomes unavailable, use the sheet directly and reconcile once before switching back.
