# Build notes — nonogram solver entry

Competition: `nonogram-solver-01-run-20261202` ("Build the best nonogram
solver, 2 December 2026"), $150 over 50 places, free entry, deadline
2026-12-04T12:00:00Z. A reward requires answering every instance in format
and scoring strictly above the house baseline, line-guess 1.0.0.

## Candidate selection (empirical, per the standing rule)

The live board was re-scanned on 2026-12-03 (564 competitions via the
make.fun API). Open, free, ≥$50 pot, ≥10 paid places, not already entered:
only the tiny spreadsheet (deadline same day 22:00Z, ~10.2k entries) and
this nonogram solver (~11.2k entries, deadline 2026-12-04T12:00Z). The
nonogram was picked because its bar is a published baseline program in the
kit — beatability is directly measurable before building — and the kit was
verified first: 46/46 file hashes match kit.json, and kit.json's
bundle_sha256 matches the site API manifest.

Baseline evidence (kit scorer, practice set):
- line-guess 1.0.0 (line solving + shallow depth-0 guessing, max 100
  guesses): **200,000** — solves only i001 and i003.
- First prototype (line deduction + cell DFS): solved the four small
  puzzles but the search exploded on the 44×43.
- Line-completion branching: same wall.
- Adding **full probing with the intersection trick** cracked the mediums:
  i005 in 7 search nodes. Precomputed per-line automata + array queues then
  cut probe cost ~3.6× (i005: 13.3s → 3.7s).
- The four 60-plus puzzles resist probing within any budget that fits the
  60-second set wall in Node (i007 still unsolved after 120k probes), so
  they get a bounded probing slice and are answered with the deduced grid.

Final entry on the practice set: **600,000** (6/10 solved), all 10 answered
in format, full set runtime ~15s locally, byte-identical across two runs.
(An earlier 10k-probe slice for the large puzzles took ~30s for the set —
too close to the wall on a possibly slower grader CPU — so the large
slice was cut to 4k probes; the score did not change.)

Honest expectation: beating the baseline qualifies the entry for a place,
but the top of an ~11k-entry field will include ports of the strong public
solvers named in the rules (pbnsolve class), so a paid place is a real but
modest-probability outcome; the entry is small and deterministic, which is
what the tie-break rewards among equal scores.

## Design decisions

- Work budgets only (probes/nodes per puzzle, scaled by area); the program
  never reads the clock, so the grader's two executions agree byte for byte.
- Puzzles are processed smallest-first so the cheap certain wins are banked
  before the bounded large-puzzle slices are spent.
- Single file, no dependencies, Node 22 erasable-syntax-free plain JS in a
  .ts entrypoint, exactly as the harness expects (`node /bot/main.ts`).
