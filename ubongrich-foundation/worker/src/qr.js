// Small QR code maker (byte mode, error correction level M, versions 1 to 10).
// Used on PDF receipts so anyone can scan the code and check the receipt is real.
// qrMatrix(text) returns an array of rows of booleans (true = dark module).

// [total codewords, EC codewords per block, [[block count, data codewords per block], ...]] for level M
const SPEC = [null,
  [26, 10, [[1, 16]]], [44, 16, [[1, 28]]], [70, 26, [[1, 44]]], [100, 18, [[2, 32]]], [134, 24, [[2, 43]]],
  [172, 16, [[4, 27]]], [196, 18, [[4, 31]]], [242, 22, [[2, 38], [2, 39]]], [292, 22, [[3, 36], [2, 37]]], [346, 26, [[4, 43], [1, 44]]]];
const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
(() => { let x = 1; for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; } for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]; })();
const gmul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
function rsEc(data, n) {
  let g = [1];
  for (let i = 0; i < n; i++) { const ng = new Array(g.length + 1).fill(0); for (let j = 0; j < g.length; j++) { ng[j] ^= g[j]; ng[j + 1] ^= gmul(g[j], EXP[i]); } g = ng; }
  const r = new Array(n).fill(0);
  for (const d of data) { const f = d ^ r[0]; r.shift(); r.push(0); if (f) for (let j = 0; j < n; j++) r[j] ^= gmul(g[j + 1], f); }
  return r;
}
const bch = (v, poly, bits) => { let x = v << bits; const top = Math.floor(Math.log2(poly)); for (let i = Math.floor(Math.log2(x)); i >= top; i--) if (x >> i & 1) x ^= poly << (i - top); return (v << bits) | x; };

export function qrMatrix(text) {
  const bytes = [...new TextEncoder().encode(text)];
  let ver = 0;
  for (let v = 1; v <= 10; v++) { const cap = SPEC[v][2].reduce((s, [c, d]) => s + c * d, 0); if (4 + (v < 10 ? 8 : 16) + bytes.length * 8 <= cap * 8) { ver = v; break; } }
  if (!ver) throw new Error('QR text too long');
  const [, ecn, groups] = SPEC[ver], dataCap = groups.reduce((s, [c, d]) => s + c * d, 0);
  // data bits
  const bits = []; const put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push(v >> i & 1); };
  put(4, 4); put(bytes.length, ver < 10 ? 8 : 16); bytes.forEach((b) => put(b, 8));
  put(0, Math.min(4, dataCap * 8 - bits.length)); while (bits.length % 8) bits.push(0);
  const cw = []; for (let i = 0; i < bits.length; i += 8) cw.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let p = 0; cw.length < dataCap; p++) cw.push(p % 2 ? 0x11 : 0xec);
  // blocks, error correction, interleave
  const blocks = []; let k = 0;
  for (const [c, d] of groups) for (let i = 0; i < c; i++) { const data = cw.slice(k, k + d); k += d; blocks.push({ data, ec: rsEc(data, ecn) }); }
  const out = []; const maxD = Math.max(...blocks.map((b) => b.data.length));
  for (let i = 0; i < maxD; i++) blocks.forEach((b) => { if (i < b.data.length) out.push(b.data[i]); });
  for (let i = 0; i < ecn; i++) blocks.forEach((b) => out.push(b.ec[i]));
  // matrix
  const N = 17 + ver * 4, M = [...Array(N)].map(() => new Array(N).fill(null));
  const fn = (r, c, v) => { if (r >= 0 && c >= 0 && r < N && c < N) M[r][c] = v; };
  const finder = (r, c) => { for (let i = -1; i <= 7; i++) for (let j = -1; j <= 7; j++) fn(r + i, c + j, i >= 0 && i <= 6 && j >= 0 && j <= 6 && (i === 0 || i === 6 || j === 0 || j === 6 || (i >= 2 && i <= 4 && j >= 2 && j <= 4))); };
  finder(0, 0); finder(0, N - 7); finder(N - 7, 0);
  for (let i = 8; i < N - 8; i++) { M[6][i] = i % 2 === 0; M[i][6] = i % 2 === 0; }
  const al = ALIGN[ver];
  for (const r of al) for (const c of al) { if ((r < 9 && c < 9) || (r < 9 && c > N - 10) || (r > N - 10 && c < 9)) continue; for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) M[r + i][c + j] = Math.max(Math.abs(i), Math.abs(j)) !== 1; }
  // reserve format and version areas
  for (let i = 0; i < 9; i++) { if (M[8][i] === null) M[8][i] = false; if (M[i][8] === null) M[i][8] = false; }
  for (let i = 0; i < 8; i++) { M[8][N - 1 - i] = false; M[N - 1 - i][8] = false; }
  M[N - 8][8] = true;
  if (ver >= 7) { const v = bch(ver, 0x1f25, 12); for (let i = 0; i < 18; i++) { const b = !!(v >> i & 1); M[Math.floor(i / 3)][N - 11 + i % 3] = b; M[N - 11 + i % 3][Math.floor(i / 3)] = b; } }
  const isFn = M.map((row) => row.map((x) => x !== null));
  // place data in the zigzag
  const dbits = []; out.forEach((b) => { for (let i = 7; i >= 0; i--) dbits.push(b >> i & 1); });
  let bi = 0;
  for (let col = N - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let n = 0; n < N; n++) {
      const up = ((N - 1 - col) >> 1) % 2 === 0, r = up ? N - 1 - n : n;
      for (let j = 0; j < 2; j++) { const c = col - j; if (isFn[r][c]) continue; M[r][c] = bi < dbits.length ? !!dbits[bi] : false; bi++; }
    }
  }
  const MASKS = [(r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0, (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => (r * c) % 2 + (r * c) % 3 === 0, (r, c) => ((r * c) % 2 + (r * c) % 3) % 2 === 0, (r, c) => ((r + c) % 2 + (r * c) % 3) % 2 === 0];
  const withMask = (m) => {
    const A = M.map((row, r) => row.map((v, c) => (isFn[r][c] ? v : v !== MASKS[m](r, c))));
    const f = bch((0 << 3) | m, 0x537, 10) ^ 0x5412; // level M = 00
    for (let i = 0; i < 15; i++) {
      const b = !!(f >> i & 1);
      // first copy, around the top-left finder
      if (i < 6) A[i][8] = b; else if (i < 8) A[i + 1][8] = b; else if (i === 8) A[8][7] = b; else A[8][14 - i] = b;
      // second copy, split between the top-right and bottom-left finders
      if (i < 8) A[8][N - 1 - i] = b; else A[N - 15 + i][8] = b;
    }
    A[N - 8][8] = true;
    return A;
  };
  const penalty = (A) => {
    let p = 0;
    for (let t = 0; t < 2; t++) for (let i = 0; i < N; i++) { let run = 1; for (let j = 1; j < N; j++) { const a = t ? A[j][i] : A[i][j], b = t ? A[j - 1][i] : A[i][j - 1]; if (a === b) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1; } }
    for (let i = 0; i < N - 1; i++) for (let j = 0; j < N - 1; j++) { const a = A[i][j]; if (a === A[i + 1][j] && a === A[i][j + 1] && a === A[i + 1][j + 1]) p += 3; }
    const pat = [true, false, true, true, true, false, true];
    for (let i = 0; i < N; i++) for (let j = 0; j <= N - 7; j++) for (let t = 0; t < 2; t++) {
      if (!pat.every((v, k) => (t ? A[j + k][i] : A[i][j + k]) === v)) continue;
      const before = [1, 2, 3, 4].every((k) => j - k < 0 || !(t ? A[j - k][i] : A[i][j - k])), after = [7, 8, 9, 10].every((k) => j + k >= N || !(t ? A[j + k][i] : A[i][j + k]));
      if (before || after) p += 40;
    }
    let dark = 0; A.forEach((row) => row.forEach((v) => { if (v) dark++; }));
    p += Math.floor(Math.abs(dark * 20 - N * N * 10) / (N * N)) * 10;
    return p;
  };
  let best = null, bp = Infinity;
  for (let m = 0; m < 8; m++) { const A = withMask(m), pp = penalty(A); if (pp < bp) { bp = pp; best = A; } }
  return best;
}
