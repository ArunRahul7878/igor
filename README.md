# IGOR

IGOR turns a wiring plan into a verified, step-by-step physical build.

You paste the wiring plan an AI gave you, or describe what you want. IGOR checks every pin against verified part data, fixes what is wrong, and then guides the build:

- one wire at a time;
- a multimeter check after each stage, showing the reading you should see;
- a board that tests its own wiring over USB;
- a printable wiring pack.

When every check passes, IGOR says: **"It's alive!"**

*Other tools draw the circuit. IGOR makes sure the one on your desk works.*

Rules decide. The AI only reads and talks.

Built for Kiroween 2026, category Frankenstein. Submitted under Nozzle & Vernier.

## Run it

Requires Node.js 20.9 or newer.

```
npm install
npm run dev            # app at http://localhost:3000
```

| Command | What it does |
|---|---|
| `npm run dev` | Start the app |
| `npm run build` | Production build |
| `npm run typecheck` | TypeScript, strict |
| `npm run lint` | ESLint |
| `npm test` | Vitest (unit and property tests) |
| `npm run test:property` | Property tests only |
| `npm run validate:data` | Check every file in `data/` against its schema in `data/schemas` |

## Layout

See `.kiro/steering/structure.md`. Parts, boards and recipes are JSON in `data/`. Core logic is pure TypeScript in `src/`. `app/` holds routes and pages only.

## Built with Kiro

*To be filled in as the project goes.* The day-by-day record is in [`docs/kiro-log.md`](docs/kiro-log.md).

## Licence

MIT. See [LICENSE](LICENSE).

Third-party data keeps its own licence and lives in `data/third-party/` with its licence file.
