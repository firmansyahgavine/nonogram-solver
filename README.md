# Nonogram Solver — propagation, probing, and search

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/firmansyahgavine/nonogram-solver/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/firmansyahgavine/nonogram-solver/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

An original nonogram (paint-by-numbers) solver in a single dependency-free
`main.ts`, built for the make.fun bounty
“Build the best nonogram solver, 2 December 2026”.

## How it solves

1. **Line deduction** — each row and column is a small automaton (gap states
   between blocks, fill states inside a block). Forward + backward
   reachability over the line finds every cell that has the same value in all
   of the line's completions; those cells are set, and the crossing lines are
   re-examined to a fixed point.
2. **Probing** — for each unknown cell, both values are tried on a copy and
   layer 1 runs. A contradicting value is impossible; and any cell the two
   hypotheses settle identically is certain (the intersection trick). Probing
   repeats until it stalls.
3. **Search** — if probing stalls, the first unknown cell of the most nearly
   finished row is branched on (filled first), with layers 1–2 inside each
   branch.

Everything is budgeted by **work, never by the clock** — fixed probe and node
budgets scaled by puzzle area — so two executions write byte-identical
answers. A puzzle whose budget runs out is still answered with the grid as
far as it was deduced, in the exact required format, so every instance of
the set is always answered.

## Measured on the kit's practice set

| Solver | Score (of 1,000,000) | Puzzles solved |
| --- | ---: | ---: |
| House baseline (line-guess 1.0.0) | 200,000 | 2 / 10 |
| **This solver** | **600,000** | **6 / 10** |

The four puzzles left unsolved on the practice set are the 60×60-plus ones;
the bounded probing slice keeps the whole 10-puzzle set comfortably inside
the 60-second wall (about 15 seconds locally for the full practice set).

## Run it

```sh
# the grader's way (defaults):
node main.ts            # reads /input/<id>/puzzle.txt, writes /output/<id>/solution.txt

# locally, on the kit's practice set:
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Node 22, no dependencies, no network.
