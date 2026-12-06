# Rubik's Cube Solver — make.fun entry

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/kidkid/makefun-rubiks-cube-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/kidkid/makefun-rubiks-cube-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A from-scratch two-phase Rubik's cube solver (Kociemba-style, own code) in
TypeScript, run as `node main.ts`. Built for the make.fun bounty
[Build the best Rubik's Cube solver, 6 December 2026](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206).

## How it works

- Cubie model (corner/edge permutation + orientation) with move tables built
  at startup, plus pruning tables from BFS: a combined twist+flip table, a
  slice table, and the three phase-2 tables (corner perm, U/D edge perm,
  slice perm).
- Phase 1 reaches the subgroup G1 (all pieces oriented, E-slice edges in the
  slice) with an IDA* search; phase 2 solves inside G1 with the 10 G1 moves.
- The solver first finds a guaranteed solution (shortest phase 1 + shortest
  phase 2), then improves it: it enumerates other G1 states, most promising
  first (smallest phase-1 depth + phase-2 lower bound), and completes each
  with a bounded phase-2 search, keeping the shortest total found.
- Every search is bounded by a node count, never by the wall clock, so two
  runs produce byte-identical answers. A hard node budget caps the total
  work of the whole set, and any cube the search cannot finish inside its
  budget falls back to a large-budget retry of the guaranteed step, so the
  run always answers all 10 cubes well inside the 60-second wall budget.

## Run

```
MAKEFUN_INPUT_DIR=<input> MAKEFUN_OUTPUT_DIR=<output> node main.ts
```

Reads `<input>/<id>/cube.txt` (54-letter facelet string), writes
`<output>/<id>/solution.txt` (whitespace-separated moves, half-turn metric).

## Local verification

On the previous run's practice set (10 cubes, pars 14–16) this solver
scores 558,012 (10/10 solved, 22.4 moves on average) in about 9 seconds
including table build, and the fallback alone solves every practice cube.
Three fresh random 10-cube sets score 556,866 / 576,401 / 563,182.
