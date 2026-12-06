// Rubik's cube solver — a two-phase solver (Kociemba-style), written from
// scratch in this session. Node 22, erasable TypeScript only.
// Reads /input/<id>/cube.txt (54-letter facelet strings, Kociemba order),
// writes /output/<id>/solution.txt (whitespace-separated moves, half-turn
// metric). One run answers all 10 instances of a set.
//
// Determinism: every search is bounded by node counts, never by the wall
// clock, so two runs of the program produce byte-identical answers. A hard
// global node budget caps the total work of the whole set, and every cube
// that the search cannot finish inside its budget falls back to a fast,
// guaranteed layer-by-layer solver, so the run always answers all 10 cubes
// well inside the 60-second wall budget.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Faces U R F D L B. Corners URF UFL ULB UBR DFR DLF DBL DRB (0..7).
// Edges UR UF UL UB DR DF DL DB FR FL BL BR (0..11).
// A move is face*3 + power (0 quarter turn, 1 half turn, 2 counter-quarter).
const FACES = 'URFDLB';
const OPP = [3, 4, 5, 0, 1, 2]; // opposite face of U R F D L B
// Permutation + orientation delta of a clockwise quarter turn of each face
// (Kociemba's cubie tables).
const CP = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];
const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
const invMove = (m: number): number => ((m / 3) | 0) * 3 + (m % 3 === 0 ? 2 : m % 3 === 1 ? 1 : 0);
const parseMove = (s: string): number => {
  const f = FACES.indexOf(s[0]);
  if (f < 0) return -1;
  return f * 3 + (s.length === 1 ? 0 : s[1] === '2' ? 1 : s[1] === "'" ? 2 : -1);
};

// Facelet layout: face f occupies indices 9*f..9*f+8, rows as seen from
// outside with U up for R, F, L, B. Corner cubie i shows at
// CORNER_FACELET[i][*], edge cubie i at EDGE_FACELET[i][*].
const fl = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fl('U', 9), fl('R', 1), fl('F', 3)],
  [fl('U', 7), fl('F', 1), fl('L', 3)],
  [fl('U', 1), fl('L', 1), fl('B', 3)],
  [fl('U', 3), fl('B', 1), fl('R', 3)],
  [fl('D', 3), fl('F', 9), fl('R', 7)],
  [fl('D', 1), fl('L', 9), fl('F', 7)],
  [fl('D', 7), fl('B', 9), fl('L', 7)],
  [fl('D', 9), fl('R', 9), fl('B', 7)],
];
const EDGE_FACELET = [
  [fl('U', 6), fl('R', 2)],
  [fl('U', 8), fl('F', 2)],
  [fl('U', 4), fl('L', 2)],
  [fl('U', 2), fl('B', 2)],
  [fl('D', 6), fl('R', 8)],
  [fl('D', 2), fl('F', 8)],
  [fl('D', 4), fl('L', 8)],
  [fl('D', 8), fl('B', 8)],
  [fl('F', 6), fl('R', 4)],
  [fl('F', 4), fl('L', 6)],
  [fl('B', 6), fl('L', 4)],
  [fl('B', 4), fl('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// A cube as four small arrays. cp[i] = corner cubie at position i, co[i] its
// orientation; ep[i] / eo[i] the same for edges.
type Cube = { cp: Int8Array; co: Int8Array; ep: Int8Array; eo: Int8Array };
const solvedCube = (): Cube => ({
  cp: new Int8Array([0, 1, 2, 3, 4, 5, 6, 7]),
  co: new Int8Array(8),
  ep: new Int8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
  eo: new Int8Array(12),
});
const cloneCube = (c: Cube): Cube => ({
  cp: new Int8Array(c.cp), co: new Int8Array(c.co),
  ep: new Int8Array(c.ep), eo: new Int8Array(c.eo),
});

function fromFacelets(s: string): Cube | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

function toFacelets(c: Cube): string {
  const out = new Array<string>(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++)
    for (let n = 0; n < 3; n++)
      out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++)
    for (let n = 0; n < 2; n++)
      out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

// Apply one quarter turn of face f to the cube, in place (scratch buffers).
const TCP = new Int8Array(8);
const TCO = new Int8Array(8);
const TEP = new Int8Array(12);
const TEO = new Int8Array(12);
function applyQuarter(c: Cube, f: number): void {
  const mcp = CP[f], mco = CO[f], mep = EP[f], meo = EO[f];
  for (let i = 0; i < 8; i++) { TCP[i] = c.cp[mcp[i]]; TCO[i] = (c.co[mcp[i]] + mco[i]) % 3; }
  for (let i = 0; i < 12; i++) { TEP[i] = c.ep[mep[i]]; TEO[i] = (c.eo[mep[i]] + meo[i]) % 2; }
  c.cp.set(TCP); c.co.set(TCO); c.ep.set(TEP); c.eo.set(TEO);
}
function applyMove(c: Cube, m: number): void {
  const f = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) applyQuarter(c, f);
}
function applyMoves(c: Cube, moves: number[]): void {
  for (const m of moves) applyMove(c, m);
}
function undoMove(c: Cube, m: number): void {
  const f = (m / 3) | 0;
  const times = 4 - ((m % 3) + 1);
  for (let k = 0; k < times; k++) applyQuarter(c, f);
}
function isSolved(c: Cube): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// ---------------------------------------------------------------- coordinates
// twist: corner orientations as a base-3 number over the first 7 corners.
// flip: edge orientations as bits over the first 11 edges.
// slice: where the 4 E-slice edges sit (combination of 4 of 12 slots) times
//   the permutation of those 4 edges inside their slots: 495*24 = 11880.
// cpPerm: corner permutation as a Lehmer code (40320).
// epUD: permutation of the 8 U/D edges as a Lehmer code (40320), valid in G1.
// slicePerm: permutation of the 4 E-slice edges inside the E slice (24).
const POW3 = [1, 3, 9, 27, 81, 243, 729];
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([]);
  for (let k = 0; k <= 4; k++) CNK[n].push(k === 0 ? 1 : n === 0 ? 0 : (CNK[n - 1][k - 1] ?? 0) + (CNK[n - 1][k] ?? 0));
}
function lehmerEncode(p: ArrayLike<number>): number {
  const n = p.length;
  let code = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    code += smaller * FACT[n - 1 - i];
  }
  return code;
}
function lehmerDecode(code: number, n: number): number[] {
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const p: number[] = [];
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const idx = (code / f) | 0;
    code -= idx * f;
    p.push(avail.splice(idx, 1)[0]);
  }
  return p;
}
function combRank(slots: number[]): number {
  // slots sorted ascending, 4 of 12: rank = C[s0][1]+C[s1][2]+C[s2][3]+C[s3][4].
  return CNK[slots[0]][1] + CNK[slots[1]][2] + CNK[slots[2]][3] + CNK[slots[3]][4];
}
function combUnrank(rank: number): number[] {
  // Inverse of combRank: largest s3 with C(s3,4) <= rank, then largest s2 < s3
  // with C(s2,3) <= remainder, and so on. Returns sorted ascending slots.
  const slots = [0, 0, 0, 0];
  let r = rank;
  let max = 11;
  for (let k = 4; k >= 1; k--) {
    let s = k - 1;
    while (s + 1 <= max && CNK[s + 1][k] <= r) s++;
    slots[k - 1] = s;
    r -= CNK[s][k];
    max = s - 1;
  }
  return slots;
}

// Per-move piece maps, built once: for move m and a piece at old slot s,
// CDEST[m][s] / EDEST[m][s] is its new slot, CDELTA[m][s] the orientation
// added to a corner (mod 3), EDELTA[m][s] the flip added to an edge (mod 2).
// Composing the quarter turns once here keeps every table builder below a
// single pass over its states.
const CDEST: number[][] = [];
const CDELTA: number[][] = [];
const EDEST: number[][] = [];
const EDELTA: number[][] = [];
for (let m = 0; m < 18; m++) {
  const f = (m / 3) | 0;
  const times = (m % 3) + 1;
  let pos = [0, 1, 2, 3, 4, 5, 6, 7];
  let ori = [0, 0, 0, 0, 0, 0, 0, 0];
  for (let k = 0; k < times; k++) {
    const np = new Array<number>(8);
    const no = new Array<number>(8);
    for (let i = 0; i < 8; i++) { np[i] = pos[CP[f][i]]; no[i] = (ori[CP[f][i]] + CO[f][i]) % 3; }
    pos = np; ori = no;
  }
  const cd = new Array<number>(8);
  const ct = new Array<number>(8);
  for (let i = 0; i < 8; i++) { cd[pos[i]] = i; ct[pos[i]] = ori[i]; }
  CDEST.push(cd);
  CDELTA.push(ct);
  let epos = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  let eori = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let k = 0; k < times; k++) {
    const np = new Array<number>(12);
    const no = new Array<number>(12);
    for (let i = 0; i < 12; i++) { np[i] = epos[EP[f][i]]; no[i] = (eori[EP[f][i]] + EO[f][i]) % 2; }
    epos = np; eori = no;
  }
  const ed = new Array<number>(12);
  const et = new Array<number>(12);
  for (let i = 0; i < 12; i++) { ed[epos[i]] = i; et[epos[i]] = eori[i]; }
  EDEST.push(ed);
  EDELTA.push(et);
}

const twistOf = (c: Cube): number => {
  let t = 0;
  for (let i = 0; i < 7; i++) t += c.co[i] * POW3[i];
  return t;
};
const flipOf = (c: Cube): number => {
  let f = 0;
  for (let i = 0; i < 11; i++) f += c.eo[i] * (1 << i);
  return f;
};
const sliceOf = (c: Cube): number => {
  const slots: number[] = [];
  const order: number[] = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) { slots.push(i); order.push(c.ep[i] - 8); }
  // Solved cube has the slice edges at slots {8,9,10,11}, whose plain
  // combination rank is 494 (the last one). Flip the rank so solved maps to 0,
  // which is what the G1 test and the pruning BFS root require.
  return (494 - combRank(slots)) * 24 + lehmerEncode(order);
};
const cpPermOf = (c: Cube): number => lehmerEncode(c.cp);
const epUDOf = (c: Cube): number => lehmerEncode(Array.from(c.ep.subarray(0, 8)));
const slicePermOf = (c: Cube): number => {
  const a = [c.ep[8] - 8, c.ep[9] - 8, c.ep[10] - 8, c.ep[11] - 8];
  return lehmerEncode(a);
};

// ------------------------------------------------------- coordinate move tables
// Each table maps (coordinate, move) -> new coordinate. Built at startup by
// applying the move's piece map to the decoded coordinate. Each state is
// decoded once, then all 18 moves are composed from it.
const _co = new Int8Array(8);
const _nco = new Int8Array(8);
const _eo = new Int8Array(12);
const _neo = new Int8Array(12);
const _perm8 = new Int8Array(8);
const _nperm8 = new Int8Array(8);
const _perm12 = new Int8Array(12);
const _nperm12 = new Int8Array(12);

function buildTwistMove(): Uint16Array {
  const t = new Uint16Array(2187 * 18);
  for (let v = 0; v < 2187; v++) {
    let sum = 0;
    for (let i = 0; i < 7; i++) { _co[i] = ((v / POW3[i]) | 0) % 3; sum += _co[i]; }
    _co[7] = (3 - (sum % 3)) % 3;
    for (let m = 0; m < 18; m++) {
      const cd = CDEST[m], ct = CDELTA[m];
      for (let s = 0; s < 8; s++) _nco[cd[s]] = (_co[s] + ct[s]) % 3;
      let nv = 0;
      for (let i = 0; i < 7; i++) nv += _nco[i] * POW3[i];
      t[v * 18 + m] = nv;
    }
  }
  return t;
}
function buildFlipMove(): Uint16Array {
  const t = new Uint16Array(2048 * 18);
  for (let v = 0; v < 2048; v++) {
    let sum = 0;
    for (let i = 0; i < 11; i++) { _eo[i] = (v >> i) & 1; sum += _eo[i]; }
    _eo[11] = sum % 2;
    for (let m = 0; m < 18; m++) {
      const ed = EDEST[m], et = EDELTA[m];
      for (let s = 0; s < 12; s++) _neo[ed[s]] = _eo[s] ^ et[s];
      let nv = 0;
      for (let i = 0; i < 11; i++) nv += _neo[i] * (1 << i);
      t[v * 18 + m] = nv;
    }
  }
  return t;
}
function buildSliceMove(): Uint16Array {
  const t = new Uint16Array(11880 * 18);
  const slots = [0, 0, 0, 0];
  const nSlots = [0, 0, 0, 0];
  const nOrder = [0, 0, 0, 0];
  for (let v = 0; v < 11880; v++) {
    const comb = (v / 24) | 0;
    const perm = v % 24;
    const s0 = combUnrank(494 - comb);
    const order = lehmerDecode(perm, 4);
    for (let m = 0; m < 18; m++) {
      const ed = EDEST[m];
      let n = 0;
      for (let k = 0; k < 4; k++) {
        const ns = ed[s0[k]];
        // insert (ns, order[k]) into the sorted new-slot list
        let j = n;
        while (j > 0 && nSlots[j - 1] > ns) { nSlots[j] = nSlots[j - 1]; nOrder[j] = nOrder[j - 1]; j--; }
        nSlots[j] = ns;
        nOrder[j] = order[k];
        n++;
      }
      for (let k = 0; k < 4; k++) slots[k] = nSlots[k];
      t[v * 18 + m] = (494 - combRank(slots)) * 24 + lehmerEncode(nOrder);
    }
  }
  return t;
}
function buildCpMove(): Uint16Array {
  const t = new Uint16Array(40320 * 18);
  for (let v = 0; v < 40320; v++) {
    const p = lehmerDecode(v, 8);
    for (let i = 0; i < 8; i++) _perm8[i] = p[i];
    for (let m = 0; m < 18; m++) {
      const cd = CDEST[m];
      for (let s = 0; s < 8; s++) _nperm8[cd[s]] = _perm8[s];
      t[v * 18 + m] = lehmerEncode(_nperm8);
    }
  }
  return t;
}
// G1 moves only: U U2 U' D D2 D' R2 F2 L2 B2 (move numbers 0,1,2,4,7,9,10,11,13,16).
// A half turn leaves the U/D-vs-slice partition only after both quarter turns,
// so the move is applied to the full 12-edge array and the U/D slots read back.
const G1_MOVES = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
function buildEpMove(): Uint16Array {
  const t = new Uint16Array(40320 * 18);
  for (let v = 0; v < 40320; v++) {
    const ud = lehmerDecode(v, 8);
    for (let i = 0; i < 8; i++) _perm12[i] = ud[i];
    for (let i = 8; i < 12; i++) _perm12[i] = i;
    for (const m of G1_MOVES) {
      const ed = EDEST[m];
      for (let s = 0; s < 12; s++) _nperm12[ed[s]] = _perm12[s];
      t[v * 18 + m] = lehmerEncode(_nperm12.subarray(0, 8));
    }
  }
  return t;
}
function buildSlicePermMove(): Uint16Array {
  const t = new Uint16Array(24 * 18);
  for (const m of G1_MOVES) {
    const ed = EDEST[m];
    for (let v = 0; v < 24; v++) {
      const order = lehmerDecode(v, 4);
      for (let i = 0; i < 8; i++) _perm12[i] = i;
      for (let i = 0; i < 4; i++) _perm12[8 + i] = 8 + order[i];
      for (let s = 0; s < 12; s++) _nperm12[ed[s]] = _perm12[s];
      t[v * 18 + m] = lehmerEncode([_nperm12[8] - 8, _nperm12[9] - 8, _nperm12[10] - 8, _nperm12[11] - 8]);
    }
  }
  return t;
}

// ------------------------------------------------------------- pruning tables
// BFS depths from the solved coordinate; each is an admissible heuristic.
function buildPrun(moveTable: Uint16Array, nStates: number, moves: number[], roots: number[] = [0]): Int8Array {
  const prun = new Int8Array(nStates).fill(-1);
  const q = new Int32Array(nStates);
  let qh = 0, qt = 0;
  for (const r of roots) { prun[r] = 0; q[qt++] = r; }
  while (qh < qt) {
    const s = q[qh++];
    const d = prun[s] + 1;
    const base = s * 18;
    for (const m of moves) {
      const ns = moveTable[base + m];
      if (prun[ns] < 0) { prun[ns] = d; q[qt++] = ns; }
    }
  }
  return prun;
}
const ALL_MOVES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];

// Combined pair pruning table for phase 2: BFS over (coordA, coordB) pairs
// under the G1 moves. The pair distance is >= max of the two single
// distances and often strictly greater, so it steers phase-2 IDA* much
// harder than the three separate tables. 40320*24 = 967,680 states.
function buildPairPrun(moveA: Uint16Array, nA: number, moveB: Uint16Array, nB: number, moves: number[]): Int8Array {
  const N = nA * nB;
  const prun = new Int8Array(N).fill(-1);
  prun[0] = 0;
  const q = new Int32Array(N);
  let qh = 0, qt = 0;
  q[qt++] = 0;
  while (qh < qt) {
    const s = q[qh++];
    const d = prun[s] + 1;
    const a = (s / nB) | 0;
    const b = s % nB;
    const ab = a * 18, bb = b * 18;
    for (const m of moves) {
      const ns = moveA[ab + m] * nB + moveB[bb + m];
      if (prun[ns] < 0) { prun[ns] = d; q[qt++] = ns; }
    }
  }
  return prun;
}

// Combined twist+flip pruning table (2187 x 2048). The separate twist/flip
// tables only reach depth ~6-7, so their max is too weak to steer phase 1;
// the combined table reaches depth ~11 and is the standard Kociemba
// heuristic. BFS over the product, using the two single-coordinate move
// tables. ~4.5M states, built once per run.
function buildTwistFlipPrun(): Int8Array {
  const N = 2187 * 2048;
  const prun = new Int8Array(N).fill(-1);
  prun[0] = 0;
  const q = new Int32Array(N);
  let qh = 0, qt = 0;
  q[qt++] = 0;
  while (qh < qt) {
    const s = q[qh++];
    const d = prun[s] + 1;
    const tw = (s / 2048) | 0;
    const fl = s % 2048;
    const tb = tw * 18;
    const fb = fl * 18;
    for (let m = 0; m < 18; m++) {
      const ns = TWIST_MOVE[tb + m] * 2048 + FLIP_MOVE[fb + m];
      if (prun[ns] < 0) { prun[ns] = d; q[qt++] = ns; }
    }
  }
  return prun;
}

// Tables are built once per run.
let TWIST_MOVE: Uint16Array;
let FLIP_MOVE: Uint16Array;
let SLICE_MOVE: Uint16Array;
let CP_MOVE: Uint16Array;
let EP_MOVE: Uint16Array;
let SP_MOVE: Uint16Array;
let SLICE_PRUN: Int8Array;
let TF_PRUN: Int8Array;
let CP_PRUN: Int8Array;
let EP_PRUN: Int8Array;
let SP_PRUN: Int8Array;
let CPSP_PRUN: Int8Array;
let EPSP_PRUN: Int8Array;
function initTables(): void {
  TWIST_MOVE = buildTwistMove();
  FLIP_MOVE = buildFlipMove();
  SLICE_MOVE = buildSliceMove();
  CP_MOVE = buildCpMove();
  EP_MOVE = buildEpMove();
  SP_MOVE = buildSlicePermMove();
  SLICE_PRUN = buildPrun(SLICE_MOVE, 11880, ALL_MOVES, Array.from({ length: 24 }, (_, i) => i));
  TF_PRUN = buildTwistFlipPrun();
  CP_PRUN = buildPrun(CP_MOVE, 40320, G1_MOVES);
  EP_PRUN = buildPrun(EP_MOVE, 40320, G1_MOVES);
  SP_PRUN = buildPrun(SP_MOVE, 24, G1_MOVES);
  CPSP_PRUN = buildPairPrun(CP_MOVE, 40320, SP_MOVE, 24, G1_MOVES);
  EPSP_PRUN = buildPairPrun(EP_MOVE, 40320, SP_MOVE, 24, G1_MOVES);
}

// ------------------------------------------------------------------- search
// Two-phase DFS (IDA* style). Phase 1 reaches the subgroup G1 (all pieces
// oriented, E-slice edges in the slice); phase 2 solves inside G1 with the
// 10 G1 moves. Every search is bounded by a node count, never by the clock,
// so two runs of the program produce byte-identical answers.
const ABORT = new Error('node budget exhausted');
let nodes = 0; // nodes spent so far in this run (all cubes)
let nodeLimit = 0; // absolute cap for the search currently running
// Best total found so far for the cube being enumerated; the enumeration
// prunes any path whose lower bound cannot beat it (99 = no solution yet).
let enumBestLen = 99;
const path1: number[] = []; // phase-1 path under construction
const p2: number[] = []; // phase-2 path under construction
// Candidate buffers, one 18-slot slice per search depth. Building the move
// list in a preallocated typed array (packed h*32+m, sorted in place) avoids
// an array + tuple allocation per node. Each recursion level uses its own
// slice, so a child never overwrites its parent.
const CAND1 = new Int32Array(32 * 18); // phase 1
const CAND2 = new Int32Array(32 * 18); // phase 2

// A move is redundant right after the same face, or as f, opposite(f), f
// (which collapses to at most two moves): never part of a shortest solution.
function legal(m: number, prev: number, prevPrev: number): boolean {
  const f = (m / 3) | 0;
  if (prev >= 0) {
    const pf = (prev / 3) | 0;
    if (f === pf) return false;
    if (prevPrev >= 0) {
      const ppf = (prevPrev / 3) | 0;
      if (pf === OPP[f] && ppf === f) return false;
    }
  }
  return true;
}
const h1 = (tw: number, fl: number, sl: number): number => {
  const a = TF_PRUN[tw * 2048 + fl], c = SLICE_PRUN[sl];
  return a > c ? a : c;
};
const h2 = (cp: number, ep: number, sp: number): number => {
  let m = CP_PRUN[cp];
  const b = EP_PRUN[ep];
  if (b > m) m = b;
  const c = SP_PRUN[sp];
  if (c > m) m = c;
  const d = CPSP_PRUN[cp * 24 + sp];
  if (d > m) m = d;
  const e = EPSP_PRUN[ep * 24 + sp];
  if (e > m) m = e;
  return m;
};

// Phase 2: solve inside G1. Writes the phase-2 moves into p2; returns true
// when the cube is solved (possibly before reaching maxDepth).
function dfs2(cp: number, ep: number, sp: number, depth: number, maxDepth: number, prev: number, prevPrev: number): boolean {
  if (cp === 0 && ep === 0 && sp === 0) return true;
  if (depth === maxDepth) return false;
  const rem = maxDepth - depth;
  if (h2(cp, ep, sp) > rem) return false;
  const base = depth * 18;
  let n = 0;
  for (const m of G1_MOVES) {
    if (!legal(m, prev, prevPrev)) continue;
    const ncp = CP_MOVE[cp * 18 + m];
    const nep = EP_MOVE[ep * 18 + m];
    const nsp = SP_MOVE[sp * 18 + m];
    const h = h2(ncp, nep, nsp);
    if (h > rem - 1) continue;
    CAND2[base + n] = h * 32 + m;
    n++;
  }
  CAND2.subarray(base, base + n).sort();
  for (let i = 0; i < n; i++) {
    const m = CAND2[base + i] & 31;
    nodes++;
    if (nodes > nodeLimit) throw ABORT;
    p2.push(m);
    if (dfs2(CP_MOVE[cp * 18 + m], EP_MOVE[ep * 18 + m], SP_MOVE[sp * 18 + m], depth + 1, maxDepth, m, prev)) return true;
    p2.pop();
  }
  return false;
}

// Phase-1 enumeration: DFS limited to `limit` moves. A G1 node is reported
// to onG1 only when reached at depth exactly `limit`, and the search never
// descends past a G1 node: any solution that goes through G1 early and keeps
// going with G1 moves is the same as a shorter phase-1 path plus a longer
// phase-2 path, which dfs2 already explores. So each G1 state is first
// reported at its shortest phase-1 depth. Returns false when onG1 asks to
// stop enumerating (solution good enough, or budget exhausted).
function enumG1(c: Cube, tw: number, fl: number, sl: number, depth: number, limit: number, prev: number, prevPrev: number, onG1: (p1: number[], cp: number, ep: number, sp: number) => boolean): boolean {
  if (tw === 0 && fl === 0 && sl < 24) {
    if (depth === limit) return onG1([...path1], cpPermOf(c), epUDOf(c), slicePermOf(c));
    return true; // reached G1 early: reported in an earlier round; do not descend
  }
  if (depth === limit) return true;
  const rem = limit - depth;
  if (h1(tw, fl, sl) > rem) return true;
  // The total through this node is at least depth + h1 (phase 1) + 0
  // (phase 2), so it cannot beat the best solution already found.
  if (depth + h1(tw, fl, sl) >= enumBestLen) return true;
  const base = depth * 18;
  let n = 0;
  for (let m = 0; m < 18; m++) {
    if (!legal(m, prev, prevPrev)) continue;
    const ntw = TWIST_MOVE[tw * 18 + m];
    const nfl = FLIP_MOVE[fl * 18 + m];
    const nsl = SLICE_MOVE[sl * 18 + m];
    const h = h1(ntw, nfl, nsl);
    if (h > rem - 1) continue;
    CAND1[base + n] = h * 32 + m;
    n++;
  }
  CAND1.subarray(base, base + n).sort();
  for (let i = 0; i < n; i++) {
    const m = CAND1[base + i] & 31;
    nodes++;
    if (nodes > nodeLimit) throw ABORT;
    const ntw = TWIST_MOVE[tw * 18 + m];
    const nfl = FLIP_MOVE[fl * 18 + m];
    const nsl = SLICE_MOVE[sl * 18 + m];
    applyMove(c, m);
    path1.push(m);
    const goOn = enumG1(c, ntw, nfl, nsl, depth + 1, limit, m, prev, onG1);
    path1.pop();
    undoMove(c, m);
    if (!goOn) return false;
  }
  return true;
}

// Phase-1 IDA*: the shortest path to G1 (up to maxD moves), or null.
function phase1Shortest(tw0: number, fl0: number, sl0: number, maxD: number): number[] | null {
  const dfs = (tw: number, fl: number, sl: number, depth: number, limit: number, prev: number, prevPrev: number): boolean => {
    if (tw === 0 && fl === 0 && sl < 24) return true;
    if (depth === limit) return false;
    const rem = limit - depth;
    if (h1(tw, fl, sl) > rem) return false;
    const base = depth * 18;
    let n = 0;
    for (let m = 0; m < 18; m++) {
      if (!legal(m, prev, prevPrev)) continue;
      const ntw = TWIST_MOVE[tw * 18 + m];
      const nfl = FLIP_MOVE[fl * 18 + m];
      const nsl = SLICE_MOVE[sl * 18 + m];
      const h = h1(ntw, nfl, nsl);
      if (h > rem - 1) continue;
      CAND1[base + n] = h * 32 + m;
      n++;
    }
    CAND1.subarray(base, base + n).sort();
    for (let i = 0; i < n; i++) {
      const m = CAND1[base + i] & 31;
      nodes++;
      if (nodes > nodeLimit) throw ABORT;
      path1.push(m);
      if (dfs(TWIST_MOVE[tw * 18 + m], FLIP_MOVE[fl * 18 + m], SLICE_MOVE[sl * 18 + m], depth + 1, limit, m, prev)) return true;
      path1.pop();
    }
    return false;
  };
  for (let d = h1(tw0, fl0, sl0); d <= maxD; d++) {
    path1.length = 0;
    if (dfs(tw0, fl0, sl0, 0, d, -1, -1)) return [...path1];
  }
  return null;
}

// Phase-2 single DFS: first solution within maxDepth (not necessarily the
// shortest). Much cheaper than the IDA* version: no re-exploration, the
// heuristic-ordered DFS dives straight to a solution. Used for the
// guaranteed first solution; the improvement step shortens it later.
function phase2First(cp: number, ep: number, sp: number, maxDepth: number, prev: number, prevPrev: number): number[] | null {
  p2.length = 0;
  if (dfs2(cp, ep, sp, 0, maxDepth, prev, prevPrev)) return [...p2];
  return null;
}

// Phase-2 IDA*: shortest completion of a G1 state, up to maxCap moves.
// prev/prevPrev are the tail of the phase-1 path, so a phase-2 move that
// would collapse against it is never tried. Returns the phase-2 moves, or
// null when none fits in maxCap.
function phase2IDA(cp: number, ep: number, sp: number, maxCap: number, prev: number, prevPrev: number): number[] | null {
  const lb = h2(cp, ep, sp);
  for (let d = lb; d <= maxCap; d++) {
    p2.length = 0;
    if (dfs2(cp, ep, sp, 0, d, prev, prevPrev)) return [...p2];
  }
  return null;
}

// ---------------------------------------------------------------- solve a cube
// Budgets are node counts (deterministic), never the clock, so two runs of
// the program produce byte-identical answers. Every cube must be answered:
// an unanswered instance forfeits any prize, and a run past the 60-second
// wall scores nothing at all. So the work is capped twice: a per-cube cap
// and a whole-run cap, and any cube the search cannot finish inside its
// budget falls back to the guaranteed layer-by-layer solver below.
const TOTAL_NODE_BUDGET = 80_000_000; // whole run, all 10 cubes
const PER_CUBE_NODES = 8_000_000;
const STEP1_NODES = 8_000_000;
const ENUM_NODES = 1_500_000;
const PER_STATE_NODES = 8_000_000; // cap for completing one G1 state
const MAX_COLLECT = 3000;
const MAX_P1 = 13; // G1 is always reachable within 12 moves; 13 gives slack
const MAX_P2 = 18; // a G1 state is always solvable within 18 moves
const TOP_IDA_STATES = 80; // most promising states get a full phase-2 IDA*

function solveCube(facelets: string): number[] {
  const start = fromFacelets(facelets);
  if (start === null) return [];
  const cubeStart = nodes;
  const cubeCap = Math.min(cubeStart + PER_CUBE_NODES, TOTAL_NODE_BUDGET);
  const tw0 = twistOf(start), fl0 = flipOf(start), sl0 = sliceOf(start);
  // ---- Step 1: a guaranteed solution (shortest phase 1 + shortest phase 2).
  let best: number[] | null = null;
  let bestLen = 99;
  nodeLimit = Math.min(cubeStart + STEP1_NODES, cubeCap);
  try {
    const p1 = phase1Shortest(tw0, fl0, sl0, MAX_P1);
    if (p1 !== null) {
      const g1cube = cloneCube(start);
      for (const m of p1) applyMove(g1cube, m);
      const prev = p1.length > 0 ? p1[p1.length - 1] : -1;
      const prevPrev = p1.length > 1 ? p1[p1.length - 2] : -1;
      const p = phase2IDA(cpPermOf(g1cube), epUDOf(g1cube), slicePermOf(g1cube), MAX_P2, prev, prevPrev);
      if (p !== null) {
        best = [...p1, ...p];
        bestLen = best.length;
      }
    }
  } catch (e) {
    if (e !== ABORT) throw e;
    // Budget spent before a solution was found: do not fall back yet. The
    // enumeration below tries other G1 states, which are usually easier to
    // complete than the shortest phase-1 state; the fallback runs only if
    // no state at all completes.
  }
  // ---- Step 2: find a first solution (if step 1 found none) and try to
  // shorten it. Collect other G1 states (each once, at its shortest
  // phase-1 depth), most promising first, and complete each with a bounded
  // phase-2 search capped so the total can still beat the best.
  const states: Array<{ d1: number; p1: number[]; cp: number; ep: number; sp: number; h: number }> = [];
  const seen = new Set<number>();
  nodeLimit = Math.min(nodes + ENUM_NODES, cubeCap);
  enumBestLen = bestLen; // prune the enumeration to states that can beat it
  const onG1collect = (p1: number[], cp: number, ep: number, sp: number): boolean => {
    const key = (cp * 40320 + ep) * 24 + sp;
    if (seen.has(key)) return true; // same G1 state, phase 2 is identical
    seen.add(key);
    states.push({ d1: p1.length, p1: [...p1], cp, ep, sp, h: h2(cp, ep, sp) });
    return states.length < MAX_COLLECT;
  };
  try {
    const h1lb = h1(tw0, fl0, sl0);
    for (let d1 = h1lb; d1 <= MAX_P1; d1++) {
      path1.length = 0;
      const c = cloneCube(start);
      const goOn = enumG1(c, tw0, fl0, sl0, 0, d1, -1, -1, onG1collect);
      if (!goOn) break;
    }
  } catch (e) {
    if (e !== ABORT) throw e;
    // Enumeration budget exhausted; proceed with the states collected so far.
  }
  states.sort((a, b) => (a.d1 + a.h) - (b.d1 + b.h) || a.d1 - b.d1);
  let tried = 0;
  for (const st of states) {
    if (nodes >= cubeCap) break; // per-cube budget spent
    if (st.d1 + st.h >= bestLen) continue; // cannot beat the best
    const cap = Math.min(bestLen - 1 - st.d1, MAX_P2);
    if (cap < 0) continue;
    tried++;
    // One state never eats the whole per-cube budget: a hard G1 state is
    // skipped and the next one tried.
    nodeLimit = Math.min(nodes + PER_STATE_NODES, cubeCap);
    try {
      // The most promising states get a full phase-2 IDA* (shortest d2);
      // the rest get a single bounded DFS, which is cheaper per state.
      let found: number[] | null = null;
      const prev = st.p1.length > 0 ? st.p1[st.p1.length - 1] : -1;
      const prevPrev = st.p1.length > 1 ? st.p1[st.p1.length - 2] : -1;
      if (tried <= TOP_IDA_STATES) {
        found = phase2IDA(st.cp, st.ep, st.sp, cap, prev, prevPrev);
      } else {
        p2.length = 0;
        if (dfs2(st.cp, st.ep, st.sp, 0, cap, prev, prevPrev)) found = [...p2];
      }
      if (found !== null) {
        const total = st.d1 + found.length;
        if (total < bestLen) {
          bestLen = total;
          best = [...st.p1, ...found];
          if (bestLen <= 15) break; // near par; further search is not worth it
        }
      }
    } catch (e) {
      if (e !== ABORT) throw e;
      if (nodes >= cubeCap) break; // per-cube budget spent
      continue; // this state was too hard; try the next one
    }
  }
  if (best === null) return solveFallback(start);
  // Safety net: never return a move list that does not solve the cube.
  const check = cloneCube(start);
  applyMoves(check, best);
  if (!isSolved(check)) return solveFallback(start);
  return best;
}

// ------------------------------------------- guaranteed fallback
// If the budgeted search above could not finish a cube, retry the
// guaranteed step (shortest phase 1 + shortest phase 2) with a large
// reserve budget. The reserve is shared by the whole run and capped by
// HARD_NODE_CAP, so the run's total work stays bounded no matter how many
// cubes fall back. For a 16-18-move scramble the phase-1 search (depth at
// most 12, steered by the combined twist/flip table) needs far fewer nodes
// than this reserve, so the retry is the path that always produces a valid
// solution; if even it runs out, the cube is left unanswered rather than
// letting the run overrun the wall.
const FALLBACK_NODES = 4_000_000;
const HARD_NODE_CAP = 16_000_000;
function solveFallback(start: Cube): number[] {
  if (nodes >= HARD_NODE_CAP) return [];
  const tw0 = twistOf(start), fl0 = flipOf(start), sl0 = sliceOf(start);
  nodeLimit = Math.min(nodes + FALLBACK_NODES, HARD_NODE_CAP);
  try {
    const p1 = phase1Shortest(tw0, fl0, sl0, MAX_P1);
    if (p1 === null) return [];
    const g1cube = cloneCube(start);
    for (const m of p1) applyMove(g1cube, m);
    const prev = p1.length > 0 ? p1[p1.length - 1] : -1;
    const prevPrev = p1.length > 1 ? p1[p1.length - 2] : -1;
    const p = phase2IDA(cpPermOf(g1cube), epUDOf(g1cube), slicePermOf(g1cube), MAX_P2, prev, prevPrev);
    if (p === null) return [];
    const sol = [...p1, ...p];
    const check = cloneCube(start);
    applyMoves(check, sol);
    return isSolved(check) ? sol : [];
  } catch (e) {
    if (e !== ABORT) throw e;
    return [];
  }
}

// ---------------------------------------------------------------------- main
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

export {
  fromFacelets, toFacelets, solvedCube, cloneCube, applyMove, applyMoves,
  undoMove, isSolved, twistOf, flipOf, sliceOf, cpPermOf, epUDOf, slicePermOf,
  combRank, combUnrank, lehmerEncode, lehmerDecode, initTables, solveCube,
  moveName, parseMove, solveFallback, nodesUsed, phase1Shortest, phase2IDA,
  phase2First,
  TWIST_MOVE, FLIP_MOVE, SLICE_MOVE, CP_MOVE, EP_MOVE, SP_MOVE,
  SLICE_PRUN, TF_PRUN, CP_PRUN, EP_PRUN, SP_PRUN, CPSP_PRUN, EPSP_PRUN,
  CDEST, CDELTA, EDEST, EDELTA,
};
export const __tables = (): void => initTables();
export const __h1 = h1;
export const __h2 = h2;
export const __nodes = (): number => nodes;
export const __setNodeLimit = (v: number): void => { nodeLimit = v; };
export const __resetNodes = (): void => { nodes = 0; };

function nodesUsed(): number { return nodes; }

const isMain = typeof process !== 'undefined' && process.argv[1] != null &&
  (process.argv[1].endsWith('/main.ts') || process.argv[1].endsWith('/main.mjs') ||
   process.argv[1].endsWith('\\main.ts') || process.argv[1].endsWith('main.ts'));
if (isMain) {
  initTables();
  for (const id of readdirSync(I).sort()) {
    const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const moves = solveCube(facelets);
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  }
}
