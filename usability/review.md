# Usability review procedure

How a reviewer (a person, or a coding agent asked to "review the usability run") turns one
`pnpm usability` run into a design and usability review. The testers are cheap models acting as
first-time users: their findings are leads, not verdicts.

Input: a run directory, `.cache/usability/<timestamp>/` (the newest unless told otherwise):
- `index.md`: per-scenario status and counts, then every finding grouped by severity;
- `findings.json`: the same findings as data; `<scenario>/findings.jsonl` per tester;
- `<scenario>/report.md`: the tester's ranked issues and per-person narratives;
- `<scenario>/shots/` + `shots.jsonl`: every screenshot with who, what and the URL;
- `<scenario>/console.json`: console errors and page errors; `<scenario>/agent.log`, `sessions/`.

## Steps

1. Read `index.md`, then every `report.md`. Note scenarios that failed or ended early: their
   coverage is missing from the review, and the review says so.
2. Look at the screenshots yourself: every one cited by a blocker or major finding, plus the
   first screen of each structure and each viewport (phone, desktop) per scenario. Visual and
   layout judgments come from the pictures, never from the tester's words alone.
3. Triage every blocker and major finding before accepting it:
   - **Product issue**: reproduced in the browser against the same build, or confirmed in the
     source (name the file and line).
   - **Tester error**: the agent misused the UI, misread it, or hit a harness limit. Drop it, but
     keep it as friction when a first-time user could plausibly make the same mistake.
   - **Unverified**: neither; keep it, marked as such.

   The run stops its server when the last tester finishes. To reproduce against the same build,
   serve it again without rebuilding:
   `PUBLIC_ORIGIN=http://localhost:4175 node scripts/test-server.mjs --port 4175 --ip 127.0.0.1`.
   Triage can be split by area (room authority, flow, layout, agents, one slice per structure
   scenario) across parallel read-only reviewer agents; keep their notes in `<run>/triage/` and
   cite them from the review.
4. Deduplicate across scenarios: one issue, every scenario and person that hit it. An issue
   several testers hit independently ranks higher.
5. Compare against `docs/ISSUES.md` (hand-collected feedback) and the previous run's `review.md`:
   mark each earlier issue fixed, still open, or regressed.
6. Review the two products separately (PRODUCT.md: the participant surface and the facilitator
   console carry equal weight), against `DESIGN.md` and the binding behaviour in
   `docs/STRUCTURE_VISUAL_CATALOG.md` §1–§2. Use the impeccable critique rubric
   (`.omp/skills/impeccable/reference/critique-rubric.md`): Nielsen heuristics scored 0–4,
   cognitive load, personas from PRODUCT.md `## Users`, findings at P0–P3. Check every
   structure against the democratic test of ADR 0035 (D1–D6): a facilitator who can write
   into, reveal or decide what the group owns is a finding, whatever the tester thought of it.
7. Write `<run>/review.md`:
   - coverage: scenarios run, structures and viewports reached, what was not reached;
   - heuristic scores per product with the findings that would earn the next point;
   - priority issues (P0/P1) with evidence (screenshots, repro, `file:line`) and a concrete fix;
   - all findings in one table: ID, P, product, where, what, fix, evidence, scenarios;
   - structure-by-structure status: complete, rough, or broken;
   - what works, worth keeping;
   - changes to the test routine itself (scenarios that were too vague, harness gaps).
