# Pilot Pack Data Directory

Place the Dellivery NDR Rescue pilot pack files inside `data/pilot-pack/`:

- `data/pilot-pack/client_brief.md`
- `data/pilot-pack/kickoff_transcript.md`
- `data/pilot-pack/README.md`
- `data/pilot-pack/ndr_events.jsonl` (2,000 NDR events)
- `data/pilot-pack/sample_conversations.jsonl` (300 sample conversations with gold outcomes)

## Privacy & Security

`data/pilot-pack/*.jsonl` files are ignored by `.gitignore` and are never served from `public/` so customer names, phone numbers, and street addresses are not exposed publicly or committed to git.

## Available Data Scripts

- Analyze datasets and regenerate `docs/data-analysis.md`:
  ```bash
  npm run data:analyze
  ```
- Seed demo shipments into PostgreSQL (optional `--limit=100` and `--with-conversations`):
  ```bash
  npm run data:import -- --limit=100
  ```
- Run the 300-conversation evaluation harness:
  ```bash
  npm run eval
  ```
