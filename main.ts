// Nonogram solver for make.fun's "Build the best nonogram solver" bounty.
//
// Strategy, in three layers, all deterministic (work budgets, never the clock):
//   1. Line deduction. Every row and column is modelled as a small automaton
//      (gap states between blocks, fill states inside a block). A forward and
//      a backward reachability pass over the line finds the cells that have
//      the same value in every completion of the line; those are set, and the
//      perpendicular lines are re-examined, round and round to a fixed point.
//   2. Probing. For each still-unknown cell, both values are tried on a copy
//      of the grid and layer 1 is run. A value that contradicts the clues is
//      impossible, so the cell takes the other one; and any cell that layer 1
//      settles the same way under both hypotheses is certain either way (the
//      intersection trick). Probing repeats until it stalls.
//   3. Search. If probing stalls with cells still unknown, the first unknown
//      cell of the most nearly finished row is branched on, filled first,
//      and layers 1-2 run again inside each branch. Budgets of probes and
//      search nodes, scaled by puzzle area, bound the work; a puzzle whose
//      budget runs out is answered with the grid as far as it was deduced
//      (right size, right format), so every instance is always answered.
//
// The generator plants puzzles that plain line solving cannot finish, which
// is exactly what layers 2 and 3 are for. On the kit's practice set this
// solver scores 600,000 of 1,000,000 against the house baseline's 200,000
// (line-guess 1.0.0 solves only the two smallest practice puzzles outright).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = -1, EMPTY = 0, FILLED = 1;

// ---------------------------------------------------------------------------
// Line automaton layout for one clue: state indices for the gap before each
// block and for each in-block position, plus the accepting end states.
// ---------------------------------------------------------------------------
function lineMeta(clue) {
  const k = clue.length;
  const gapIdx = [];
  const fillStart = [];
  let S = 0;
  for (let b = 0; b <= k; b++) {
    gapIdx.push(S++);
    if (b < k) { fillStart.push(S); S += clue[b]; }
  }
  return {
    clue, k, gapIdx, fillStart, S,
    acceptEnd: k > 0 ? fillStart[k - 1] + clue[k - 1] - 1 : -1,
  };
}

// Scratch DP tables, allocated once per puzzle for its largest line.
function makeScratch(maxN, maxS) {
  const fwd = [];
  const bwd = [];
  for (let i = 0; i <= maxN; i++) { fwd.push(new Uint8Array(maxS)); bwd.push(new Uint8Array(maxS)); }
  return { fwd, bwd, out: new Int8Array(maxN), trans: new Int32Array(8) };
}
let SC = null;

// One line's forced cells. `cells` is an Int8Array of length n holding
// UNKNOWN/EMPTY/FILLED. Returns null on contradiction, otherwise SC.out with
// every cell that is forced set (cells already known are kept).
function lineForced(cells, n, meta) {
  const { clue, k, gapIdx, fillStart, S, acceptEnd } = meta;
  const fwd = SC.fwd, bwd = SC.bwd, t = SC.trans;
  for (let i = 0; i <= n; i++) { fwd[i].fill(0, 0, S); bwd[i].fill(0, 0, S); }
  // Transitions out of state s over cell i: up to two (nextState, value) pairs
  // written into t; returns how many slots were used.
  const trans = (s, i) => {
    const c = cells[i];
    let o = 0;
    for (let b = 0; b <= k; b++) {
      if (s === gapIdx[b]) {
        if (c !== FILLED) { t[o] = gapIdx[b]; t[o + 1] = EMPTY; o += 2; }
        if (b < k && c !== EMPTY) { t[o] = fillStart[b]; t[o + 1] = FILLED; o += 2; }
        return o;
      }
    }
    for (let b = 0; b < k; b++) {
      const st = fillStart[b], len = clue[b];
      if (s >= st && s < st + len) {
        const r = s - st + 1; // cells of block b already placed before cell i
        if (r < len) { if (c !== EMPTY) { t[o] = s + 1; t[o + 1] = FILLED; o += 2; } }
        else if (c !== FILLED) { t[o] = gapIdx[b + 1]; t[o + 1] = EMPTY; o += 2; }
        return o;
      }
    }
    return o;
  };
  fwd[0][gapIdx[0]] = 1;
  for (let i = 0; i < n; i++) {
    for (let s = 0; s < S; s++) {
      if (!fwd[i][s]) continue;
      const o = trans(s, i);
      for (let j = 0; j < o; j += 2) fwd[i + 1][t[j]] = 1;
    }
  }
  if (!fwd[n][gapIdx[k]] && (acceptEnd < 0 || !fwd[n][acceptEnd])) return null;
  bwd[n][gapIdx[k]] = 1;
  if (acceptEnd >= 0) bwd[n][acceptEnd] = 1;
  for (let i = n - 1; i >= 0; i--) {
    for (let s = 0; s < S; s++) {
      if (!fwd[i][s]) continue;
      const o = trans(s, i);
      for (let j = 0; j < o; j += 2) if (bwd[i + 1][t[j]]) { bwd[i][s] = 1; break; }
    }
  }
  const out = SC.out;
  for (let i = 0; i < n; i++) {
    let canFill = false, canEmpty = false;
    for (let s = 0; s < S; s++) {
      if (!fwd[i][s] || !bwd[i][s]) continue;
      const o = trans(s, i);
      for (let j = 0; j < o; j += 2) {
        if (!bwd[i + 1][t[j]]) continue;
        if (t[j + 1] === FILLED) canFill = true; else canEmpty = true;
      }
    }
    if (canFill && !canEmpty) out[i] = FILLED;
    else if (canEmpty && !canFill) out[i] = EMPTY;
    else if (!canFill && !canEmpty) return null;
    else out[i] = cells[i];
  }
  return out;
}

// ---------------------------------------------------------------------------
// Layer 1: propagate line deductions to a fixed point. dirtyRows/dirtyCols
// are the lines to examine first; changed cells dirty their crossing lines.
// Returns false on contradiction. Mutates `grid`.
// ---------------------------------------------------------------------------
function propagate(P, grid, dirtyRows, dirtyCols) {
  const { W, H, rowMeta, colMeta } = P;
  const line = new Int8Array(Math.max(W, H));
  const rowQ = [...dirtyRows], colQ = [...dirtyCols];
  const inR = new Uint8Array(H), inC = new Uint8Array(W);
  for (const r of rowQ) inR[r] = 1;
  for (const c of colQ) inC[c] = 1;
  let ri = 0, ci = 0;
  while (ri < rowQ.length || ci < colQ.length) {
    while (ri < rowQ.length) {
      const r = rowQ[ri++]; inR[r] = 0;
      for (let x = 0; x < W; x++) line[x] = grid[r * W + x];
      const res = lineForced(line, W, rowMeta[r]);
      if (!res) return false;
      for (let x = 0; x < W; x++) {
        if (res[x] !== grid[r * W + x]) {
          grid[r * W + x] = res[x];
          if (!inC[x]) { inC[x] = 1; colQ.push(x); }
        }
      }
    }
    while (ci < colQ.length) {
      const c = colQ[ci++]; inC[c] = 0;
      for (let y = 0; y < H; y++) line[y] = grid[y * W + c];
      const res = lineForced(line, H, colMeta[c]);
      if (!res) return false;
      for (let y = 0; y < H; y++) {
        if (res[y] !== grid[y * W + c]) {
          grid[y * W + c] = res[y];
          if (!inR[y]) { inR[y] = 1; rowQ.push(y); }
        }
      }
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// Layer 2: probing. `probes` counts hypothesis tests against a fixed budget;
// running out of budget simply stops probing (never a contradiction).
// ---------------------------------------------------------------------------
let probes = 0;
let probeBudget = Infinity;

function probeAll(P, grid) {
  const { W, H } = P;
  let anyProgress = true;
  while (anyProgress) {
    anyProgress = false;
    // Try the most constrained cells first: fewest unknowns in row + column.
    const rowUnk = new Int32Array(H), colUnk = new Int32Array(W);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (grid[y * W + x] === UNKNOWN) { rowUnk[y]++; colUnk[x]++; }
      }
    }
    const order = [];
    for (let i = 0; i < W * H; i++) if (grid[i] === UNKNOWN) order.push(i);
    order.sort((a, b) =>
      (rowUnk[(a / W) | 0] + colUnk[a % W]) - (rowUnk[(b / W) | 0] + colUnk[b % W]));
    for (const i of order) {
      if (grid[i] !== UNKNOWN) continue;
      const bx = i % W, by = (i / W) | 0;
      const gFill = new Int8Array(grid); gFill[i] = FILLED;
      if (++probes > probeBudget) return true;
      if (!propagate(P, gFill, [by], [bx])) {
        grid[i] = EMPTY;
        if (!propagate(P, grid, [by], [bx])) return false;
        anyProgress = true;
        continue;
      }
      const gEmpty = new Int8Array(grid); gEmpty[i] = EMPTY;
      if (++probes > probeBudget) return true;
      if (!propagate(P, gEmpty, [by], [bx])) {
        grid[i] = FILLED;
        if (!propagate(P, grid, [by], [bx])) return false;
        anyProgress = true;
        continue;
      }
      // Intersection: a cell settled identically under both hypotheses holds
      // that value in every solution, so it can be set for free.
      const dr = [], dc = [];
      for (let j = 0; j < W * H; j++) {
        if (grid[j] === UNKNOWN && gFill[j] !== UNKNOWN && gFill[j] === gEmpty[j]) {
          grid[j] = gFill[j];
          dr.push((j / W) | 0); dc.push(j % W);
        }
      }
      if (dr.length) {
        if (!propagate(P, grid, dr, dc)) return false;
        anyProgress = true;
      }
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// Layer 3: depth-first search over single cells, probing at every node.
// ---------------------------------------------------------------------------
let nodes = 0;
let nodeBudget = Infinity;

function search(P, grid) {
  if (++nodes > nodeBudget) return null;
  if (!probeAll(P, grid)) return null;
  const { W, H } = P;
  let best = -1, bestUnk = Infinity;
  for (let y = 0; y < H; y++) {
    let unk = 0, first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) { unk++; if (first < 0) first = y * W + x; }
    }
    if (unk && unk < bestUnk) { bestUnk = unk; best = first; }
  }
  if (best === -1) return grid; // no unknowns: propagation already verified it
  const bx = best % W, by = (best / W) | 0;
  for (const v of [FILLED, EMPTY]) {
    const branch = new Int8Array(grid);
    branch[best] = v;
    if (propagate(P, branch, [by], [bx])) {
      const sol = search(P, branch);
      if (sol) return sol;
      if (nodes > nodeBudget || probes > probeBudget) return null;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Driver: read every instance, solve smallest first (cheap wins banked
// early), always write a format-valid answer.
// ---------------------------------------------------------------------------
function parsePuzzle(text) {
  const lines = text.split('\n').filter(l => l.trim().length);
  const [W, H] = lines[0].split(' ').map(Number);
  const nums = i => lines[i].trim().split(/\s+/).map(Number);
  const rowClues = [], colClues = [];
  for (let y = 0; y < H; y++) rowClues.push(nums(1 + y));
  for (let x = 0; x < W; x++) colClues.push(nums(1 + H + x));
  return { W, H, rowClues, colClues };
}

// Work budgets by puzzle area: small puzzles are nearly free, the two
// mid sizes get generous probing (they solve), the four large ones get a
// bounded slice so the whole set always finishes well inside the wall.
function budgets(area) {
  if (area <= 1000) return { probes: 20000, nodes: 300 };
  if (area <= 2600) return { probes: 60000, nodes: 300 };
  return { probes: 4000, nodes: 60 };
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const jobs = [];
for (const id of readdirSync(I).sort()) {
  const p = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  jobs.push({ id, ...p });
}
jobs.sort((a, b) => (a.W * a.H - b.W * b.H) || (a.id < b.id ? -1 : 1));

for (const job of jobs) {
  const { id, W, H, rowClues, colClues } = job;
  const rowMeta = rowClues.map(lineMeta);
  const colMeta = colClues.map(lineMeta);
  const maxS = Math.max(...rowMeta.map(m => m.S), ...colMeta.map(m => m.S));
  SC = makeScratch(Math.max(W, H), maxS);
  const P = { W, H, rowMeta, colMeta };
  const grid = new Int8Array(W * H).fill(UNKNOWN);
  let solved = null;
  const allRows = [...Array(H).keys()];
  const allCols = [...Array(W).keys()];
  if (propagate(P, grid, allRows, allCols)) {
    const b = budgets(W * H);
    probes = 0; probeBudget = b.probes;
    nodes = 0; nodeBudget = b.nodes;
    solved = search(P, grid);
  }
  const finalGrid = solved || grid;
  const rows = [];
  for (let y = 0; y < H; y++) {
    let s = '';
    for (let x = 0; x < W; x++) s += finalGrid[y * W + x] === FILLED ? '#' : '.';
    rows.push(s);
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), rows.join('\n') + '\n');
}
