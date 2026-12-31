# Pastry Protocol handoff

Start with [AGENTS.md](AGENTS.md) and the [release checklist](README.md#source-and-releases). Check the current GitHub revision and private Sites release before editing. They have separate histories.

- The dashboard and timeline use Pacific time. Use synthetic data for all write tests.
- GitHub is the source of truth. Preserve the private hosting manifest, existing bucket and runtime secrets when publishing.
- Keep the Apps Script deployment URL stable. A frontend-only release does not require an Apps Script deployment.
- For current issues, check GitHub and reproduce the reported behavior before starting a fix. The original Safari timeout investigation is historical.
