// Turns a tap-along take into three levels. Runs in a Web Worker on the phone, and in Node for tests.
// The taps decide which sounds get notes. Measurements move each tap onto the hit it was aimed at, and pick lanes, holds, chords, swipes and what the easier levels leave out.
'use strict';
const TUNE = { fit: 1.2, change: .8, tight: 260, grid: .5, rate: 7, sd: 32, str: 2.2, none: 1.6, gap: 45, snap: .3, lsd: 4000 };
const LV = { nightmare: .07, extreme: .08, hard: .095 }, REUSE = .185;
const pct = (a, q) => { const s = Float32Array.from(a).sort(); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; };
const mid2 = a => { const s = Array.from(a).sort((p, q) => p - q); return s.length ? s[s.length >> 1] : 0; };

// Half the sample rate is plenty: the top band ends near 10 kHz.
function halve(x, sr) {
  if (sr < 40000) return [x, sr]; const h = [-.0087, 0, .0476, 0, -.1456 - .15 * 0, 0, .6067], c = 1; // short half-band filter, same on both sides
  const n = x.length >> 1, o = new Float32Array(n); for (let i = 0; i < n; i++) { const k = 2 * i; o[i] = c * (x[k] || 0); let s = .5 * (x[k] || 0); s += .3065 * ((x[k - 1] || 0) + (x[k + 1] || 0)) - .0702 * ((x[k - 3] || 0) + (x[k + 3] || 0)) + .0137 * ((x[k - 5] || 0) + (x[k + 5] || 0)); o[i] = s; }
  return [o, sr / 2];
}
function smooth(e, w) { const k = []; let t = 0; for (let i = 1; i <= w; i++) { const v = .5 - .5 * Math.cos(2 * Math.PI * i / (w + 1)); k.push(v); t += v; } const r = w >> 1, n = e.length, o = new Float32Array(n); for (let i = 0; i < n; i++) { let s = 0; for (let j = 0; j < w; j++) { const q = i + j - r; if (q >= 0 && q < n) s += e[q] * k[j]; } o[i] = s / t; } return o; }

// How much louder each millisecond is than the 90 ms before it, added up over 24 ear-like bands, so tails and echoes score low.
function jumps(x, sr, progress) {
  const ms = sr / 1000, n = Math.floor(x.length / ms) - 1, J = new Float32Array(n), erb = f => 21.4 * Math.log10(1 + .00437 * f), inv = e => (10 ** (e / 21.4) - 1) / .00437, top = Math.min(13000, sr * .45), NB = 24, F = Math.ceil(n / 8), B = new Float32Array(F * NB), lev = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; const a = Math.floor(i * ms), b = Math.floor((i + 1) * ms); for (let k = a; k < b; k++) s += x[k] * x[k]; lev[i] = s / (b - a); }
  const fl = pct(lev, .95) * 1e-5 + 1e-12, f3 = fl ** .3, e0 = erb(40), e1 = erb(top);
  for (let b = 0; b < NB; b++) {
    const lo = inv(e0 + (e1 - e0) * b / NB), hi = inv(e0 + (e1 - e0) * (b + 1) / NB), f = Math.sqrt(lo * hi), w = 2 * Math.PI * f / sr, al = Math.sin(w) / (2 * f / ((hi - lo) * 1.55)), a0 = 1 + al, b0 = al / a0, a1 = -2 * Math.cos(w) / a0, a2 = (1 - al) / a0;
    let p1 = 0, p2 = 0, q1 = 0, q2 = 0, r1 = 0, r2 = 0; const e = new Float32Array(n); let i = 0, next = Math.floor(ms), s = 0, c = 0;
    for (let k = 0; i < n; k++) { const v = x[k], y = b0 * (v - p2) - a1 * q1 - a2 * q2, z = b0 * (y - q2) - a1 * r1 - a2 * r2; p2 = p1; p1 = v; q2 = q1; q1 = y; r2 = r1; r1 = z; s += z * z; c++; if (k + 1 >= next) { e[i++] = s / c; s = 0; c = 0; next = Math.floor((i + 1) * ms); } }
    const L = smooth(e, lo > 200 ? 13 : 21); for (let t = 0; t < n; t++) L[t] = (L[t] + fl) ** .3 - f3;
    for (let t = 90; t < n - 24; t++) { let m = 0; for (let j = 8; j < 90; j += 6) { const v = L[t - j] * (1 - .0035 * j); if (v > m) m = v; } const a = Math.max(L[t + 6], L[t + 12], L[t + 18], L[t + 24]), d = a - m; if (d > 0) { J[t] += d; const q = (t >> 3) * NB + b; if (d > B[q]) B[q] = d; } }
    progress && progress((b + 1) / NB);
  }
  const g = pct(J, .99) || 1; for (let t = 0; t < n; t++) J[t] /= g; for (let i = 0; i < B.length; i++) B[i] /= g; return { J, B, NB, n, lev };
}
function peaks(J) { const o = []; for (let t = 30; t < J.length - 30; t++) if (J[t] > .1) { let ok = true; for (let k = -18; k <= 18 && ok; k++) if (J[t + k] > J[t]) ok = false; if (ok) { o.push(t); t += 4; } } return o; }

// One steady delay for the take: the shift where the taps land on the loudest attacks in nearly every stretch of the song.
function findLag(J, T) {
  const n = J.length, S = new Float32Array(n), w = [], R = 45; let tot = 0; for (let k = -R; k <= R; k++) { const v = Math.exp(-.5 * (k / 16) ** 2); w.push(v); tot += v; } for (let t = R; t < n - R; t++) { let s = 0; for (let k = -R; k <= R; k += 3) s += Math.min(1.1, J[t + k]) * w[k + R]; S[t] = s / tot * 3; }
  const L = []; for (let l = -150; l <= 320; l += 2) L.push(l); const sum = new Float64Array(L.length);
  for (let a = 0; a < T.length; a += 40) { const g = T.slice(a, a + 40); if (g.length < 20 && a) break; const v = L.map(l => g.reduce((s, t) => s + (S[Math.max(0, Math.min(n - 1, Math.round(t - l)))] || 0), 0) / g.length), m = v.reduce((x, y) => x + y, 0) / v.length, d = Math.sqrt(v.reduce((x, y) => x + (y - m) ** 2, 0) / v.length) + 1e-9; v.forEach((y, i) => { sum[i] += (y - m) / d; }); }
  const k = T.length / 40; let b = 0, bv = -1e9; L.forEach((l, i) => { const v = sum[i] / Math.max(1, k) - .5 * ((l - 20) / 190) ** 2; if (v > bv) { bv = v; b = l; } }); return b;
}
// Ties taps to hits in order. The gaps between taps count as much as the taps, and the delay may drift.
function align(J, pk, T, near = null, l0 = findLag(J, T), tol = 105) {
  const n = T.length, lag = new Float64Array(n).fill(l0); let A = [], lo;
  for (let round = 0; round < 4; round++) {
    const C = []; lo = 0; for (let i = 0; i < n; i++) { const u = T[i] - lag[i]; let a = 0, z = pk.length; while (a < z) { const m = (a + z) >> 1; pk[m] < u - tol ? a = m + 1 : z = m; } const c = []; for (let k = a; k < pk.length && pk[k] < u + tol; k++) c.push([pk[k], .5 * ((u - pk[k]) / TUNE.sd) ** 2 - TUNE.str * Math.min(1, J[pk[k]]) + (near ? TUNE.grid * near(pk[k]) : 0)]); c.push([null, TUNE.none]); C.push(c); }
    const K = [C[0].map(c => [c[1], -1])];
    for (let i = 1; i < n; i++) { const g = T[i] - T[i - 1], two = g < 45, r = []; for (const [h, e] of C[i]) { let b = 1e9, bj = 0; for (let j = 0; j < C[i - 1].length; j++) { const h0 = C[i - 1][j][0]; let v = K[i - 1][j][0]; if (h !== null && h0 !== null) { const d = h - h0; if ((d <= 0 && !two) || (two && (d > 60 || d < 0))) continue; if (!(two && d === 0)) v += .5 * ((g - d) / TUNE.gap) ** 2 * (g < 700 ? 1 : .2); } if (v < b) { b = v; bj = j; } } r.push([b + e, bj]); } K.push(r); }
    let j = 0; K[n - 1].forEach((x, i) => { if (x[0] < K[n - 1][j][0]) j = i; }); A = Array(n); for (let i = n - 1; i >= 0; i--) { A[i] = C[i][j][0]; j = K[i][j][1]; }
    const nl = lag.slice(); let a = 0, z = 0; for (let i = 0; i < n; i++) { while (T[a] < T[i] - TUNE.lsd) a++; while (z < n && T[z] < T[i] + TUNE.lsd) z++; const r = []; for (let q = a; q < z; q++) if (A[q] !== null) r.push(T[q] - A[q]); if (r.length > 6) nl[i] = mid2(r); } lag.set(nl);
  }
  return { A, lag };
}

// Beats, allowing the tempo to move: they show which notes are the strong ones, and pull a doubtful tap toward the hit that is in time.
// The sound alone often can't tell 100 from 133 BPM, but the taps can: at the right tempo they all sit on the same fine grid.
function beatsOf(J, dur, notes) {
  const H = 10, n = Math.floor(J.length / H), e = new Float32Array(n); for (let i = 0; i < n; i++) { let m = 0; for (let k = 0; k < H; k++) m = Math.max(m, J[i * H + k]); e[i] = Math.min(1.1, m); } const mean = e.reduce((a, b) => a + b, 0) / n; for (let i = 0; i < n; i++) e[i] -= mean;
  const P = []; for (let p = 33; p <= 74; p *= 1.0015) P.push(p);
  const sound = (a, z) => P.map(p => { let v = 0; for (const [m, w] of [[1, 1], [2, .7], [4, .6]]) { const L = p * m, f = Math.floor(L), r = L - f; let t = 0, c = 0; for (let i = a + f + 1; i < z; i += 2) { t += e[i] * (e[i - f] * (1 - r) + e[i - f - 1] * r); c++; } v += w * t / Math.max(1, c); } return v; });
  const fitNotes = (a, z) => { const g = notes.filter(o => o[0] >= a && o[0] < z), W = g.reduce((s, o) => s + o[1], 0) || 1; return P.map(p => { let v = 0; for (const [d, w] of [[4, 1], [2, .6], [1, .35]]) { const k = 2 * Math.PI * d / (p * H); let c = 0, q = 0; for (const [t, u] of g) { c += u * Math.cos(k * t); q += u * Math.sin(k * t); } v += w * Math.hypot(c, q) / W; } return v; }); };
  const norm = v => { const m = Math.max(...v) || 1; return v.map(x => Math.max(0, x) / m); }, pri = P.map(p => Math.exp(-.5 * (Math.log2(6000 / p / 145) / .6) ** 2)), W = 600, rows = [];
  for (let a = 0; a < n; a += W / 2) { const x = Math.max(0, a - W / 2), y = Math.min(n, a + W), A = norm(sound(x, y)), B = fitNotes(x * H, y * H); rows.push(P.map((_, i) => (A[i] + TUNE.fit * B[i]) * pri[i])); }
  // The tempo of each stretch: changes are allowed, but only when the music insists.
  const K = [rows[0].slice()], back = []; for (let r = 1; r < rows.length; r++) { const q = K[r - 1]; let gi = 0; q.forEach((v, i) => { if (v > q[gi]) gi = i; }); const o = [], bk = []; for (let i = 0; i < P.length; i++) { let v = q[gi] - TUNE.change, j = gi; for (let d = -3; d <= 3; d++) { const w = q[i + d]; if (w !== undefined && w - .03 * Math.abs(d) > v) { v = w - .03 * Math.abs(d); j = i + d; } } o.push(v + rows[r][i]); bk.push(j); } K.push(o); back.push(bk); }
  let bi = 0; K[K.length - 1].forEach((v, i) => { if (v > K[K.length - 1][bi]) bi = i; }); const per = Array(rows.length); for (let r = rows.length - 1; r >= 0; r--) { per[r] = P[bi]; if (r) bi = back[r - 1][bi]; }
  const u = e.slice(); for (const [t, w] of notes) { const i = Math.round(t / H); if (i < n) u[i] += .35 * w; }
  const sc = new Float32Array(n), from = new Int32Array(n).fill(-1); for (let t = 0; t < n; t++) { const p = per[Math.min(per.length - 1, Math.round(t / (W / 2)))]; let b = 0, j = -1; for (let d = Math.round(p * .8); d <= p * 1.25; d++) if (t - d >= 0) { const v = sc[t - d] - TUNE.tight * Math.log(d / p) ** 2; if (v > b) { b = v; j = t - d; } } sc[t] = u[t] + b; from[t] = j; }
  let t = n - 1; for (let i = Math.max(0, n - 75); i < n; i++) if (sc[i] > sc[t]) t = i; const o = []; while (t >= 0) { o.unshift(t * H / 1000); t = from[t]; }
  // A straight line through the beats around each one takes out the 10 ms steps.
  const R = 8, bt = o.map((v, i) => { const a = Math.max(0, i - R), z = Math.min(o.length - 1, i + R), s = []; for (let k = a; k <= z; k++) s.push([k - i, o[k]]); let g = s; for (let r = 0; r < 2; r++) { const N = g.length, mx = g.reduce((q, c) => q + c[0], 0) / N, my = g.reduce((q, c) => q + c[1], 0) / N, k = g.reduce((q, c) => q + (c[0] - mx) * (c[1] - my), 0) / (g.reduce((q, c) => q + (c[0] - mx) ** 2, 0) || 1), at = x => my + k * (x - mx); if (r) return at(0); g = s.filter(c => Math.abs(c[1] - at(c[0])) < .025); if (g.length < 5) return v; } });
  while (bt.length > 1 && bt[0] > bt[1] - bt[0]) bt.unshift(2 * bt[0] - bt[1]); while (bt.length > 1 && bt[bt.length - 1] < dur) bt.push(2 * bt[bt.length - 1] - bt[bt.length - 2]);
  return { beats: bt.map(v => +v.toFixed(4)), bpm: +(6000 / mid2(per)).toFixed(1) };
}
// 3 on a beat, 2 on a half beat, 1 on a quarter of one, less in between.
function strongness(beats) { let k = 0; return t => { while (k > 0 && beats[k] > t) k--; while (k < beats.length - 2 && beats[k + 1] <= t) k++; const q = (t - beats[k]) / (beats[k + 1] - beats[k]) * 4, r = Math.round(q), b = r % 4 === 0 ? 3 : r % 2 === 0 ? 2 : 1; return b * (Math.abs(q - r) < .3 ? 1 : .5); }; }

// 0 on a sixteenth, up to 1 halfway between two.
const offGrid = beats => t => { t /= 1000; let a = 0, z = beats.length - 2; while (a < z) { const m = (a + z + 1) >> 1; beats[m] <= t ? a = m : z = m - 1; } const q = (t - beats[a]) / (beats[a + 1] - beats[a]) * 4, d = Math.min(1, Math.abs(q - Math.round(q)) * 2); return d * d * (3 - 2 * d); };
// The nearest sixteenth in ms, and how long one is.
const sixteenth = (beats, t) => { t /= 1000; let a = 0, z = beats.length - 2; while (a < z) { const m = (a + z + 1) >> 1; beats[m] <= t ? a = m : z = m - 1; } const s = (beats[a + 1] - beats[a]) / 4; return [(beats[a] + Math.round((t - beats[a]) / s) * s) * 1000, s * 1000]; };

function makeLevels({ pcm, sr, down, up, x }, progress = () => {}) {
  const dur = pcm.length / sr; let [y, r] = halve(pcm, sr); pcm = null; progress(.03); const M = jumps(y, r, p => progress(.03 + .82 * p)); y = null; const { J, B, NB, n } = M, pk = peaks(J);
  // Taps added by hand while watching back were placed on purpose, so they are not part of the delay.
  const taps = down.map((d, i) => ({ a: d, b: Math.max(d, up[i]), x: x ? x[i] : 50 })).sort((p, q) => p.a - q.a), T = taps.filter(t => t.x !== -1), hand = taps.filter(t => t.x === -1);
  if (taps.length < 8) throw new Error('few taps'); let lag = [], A = []; if (T.length > 7) ({ A, lag } = align(J, pk, T.map(t => t.a))); progress(.88);
  // Once more, now knowing where the beat is.
  let grid = null; if (T.length > 7) { const at = T.map((t, i) => [A[i] === null ? t.a - lag[i] : A[i], A[i] === null ? .2 : .4 + Math.min(1, J[A[i]])]).filter(o => o[0] >= 0); grid = beatsOf(J, dur, at); ({ A, lag } = align(J, pk, T.map(t => t.a), offGrid(grid.beats), mid2(lag))); } progress(.95);
  const near = (t, w) => { let b = null; for (const p of pk) { if (p > t + w) break; if (Math.abs(p - t) < w && (b === null || Math.abs(p - t) < Math.abs(b - t))) b = p; } return b; };
  let N = T.map((t, i) => ({ t: A[i] === null ? t.a - lag[i] : A[i], hit: A[i] !== null, d: t.b - t.a })); for (const t of hand) { const h = near(t.a, 60); N.push({ t: h === null ? t.a : h, hit: h !== null, d: t.b - t.a, keep: true }); } N.sort((p, q) => p.t - q.t); const given = N.length;
  // Taps with no hit: even them out when they sit inside a run, and leave out those where the song is silent.
  const quiet = pct(M.lev, .5) * .002; for (let i = 0; i < N.length; i++) { const c = N[i]; if (c.hit || c.keep) continue; const p = N[i - 1], q = N[i + 1]; if (p && q && p.hit && q.hit && q.t - p.t < 1200) { const m = (p.t + q.t) / 2; if (Math.abs(m - c.t) < 35) c.t = m; } else if (grid) { const g = sixteenth(grid.beats, c.t); if (Math.abs(g[0] - c.t) < TUNE.snap * g[1]) c.t = g[0]; } let e = 0; for (let k = Math.max(0, Math.round(c.t) - 40); k < Math.min(n, c.t + 120); k++) e = Math.max(e, M.lev[k]); if (e < quiet || (p && c.t - p.t < 50) || (q && q.hit && q.t - c.t < 50)) c.gone = true; } N = N.filter(c => !c.gone && c.t >= 0 && c.t < dur * 1000);
  // Two fingers on one hit.
  const O = []; for (const c of N) { const l = O[O.length - 1]; if (l && c.t - l.t < 55) { l.two = true; l.d = Math.max(l.d, c.d); if (c.hit && !l.hit) { l.t = c.t; l.hit = true; } continue; } O.push(c); }
  for (let r = 0; r < 20; r++) { let c = 0; for (let i = 1; i < O.length; i++) { const g = O[i].t - O[i - 1].t; if (g < 71) { const m = (71.5 - g) / 2; O[i].t += m; O[i - 1].t -= m; c++; } } if (!c) break; }
  const { beats, bpm } = grid || beatsOf(J, dur, []), st = strongness(beats); progress(.96);
  // What each hit sounds like, as a place from deep (0) to bright (2), compared with the sounds around it.
  for (const c of O) { const f = Math.round(c.t) >> 3, v = new Float32Array(NB); for (let k = f - 2; k <= f + 2; k++) if (k >= 0 && k < n >> 3) for (let b = 0; b < NB; b++) v[b] = Math.max(v[b], B[k * NB + b]); let s = 0, m = 0, l = 0; v.forEach((q, b) => { s += q; m += q * b; if (b < 4) l += q; }); c.s = Math.min(1, c.hit ? J[Math.min(n - 1, Math.max(0, Math.round(c.t)))] : 0); c.br = s > .02 ? m / s : null; c.low = s > .02 ? l / s : 0; c.w = st(c.t / 1000) + 1.5 * c.s; }
  let a = 0, z = 0; for (let i = 0; i < O.length; i++) { while (O[a].t < O[i].t - 4000) a++; while (z < O.length && O[z].t < O[i].t + 4000) z++; const g = O.slice(a, z).filter(c => c.br !== null).map(c => c.br).sort((p, q) => p - q); O[i].want = O[i].br === null || g.length < 4 ? 1 : 2 * g.filter(v => v < O[i].br).length / (g.length - 1); }
  for (const c of O) { c.t = c.t / 1000; c.d = c.d > 270 ? c.d / 1000 : 0; }
  for (let i = 0; i < O.length; i++) O[i].w += (O[i].d ? 3 : 0) + (O[i].two ? 1 : 0);
  swipes(O); lanes(O); const charts = thin(O); progress(1);
  return { map: { v: 1, by: 'taps', bpm, steady: false, sub: 4, dur, beats, down: 0, charts }, stats: { taps: given, onHit: N.filter(c => c.hit).length, lag: mid2(lag) } };
}
// A few swipes, on clear hits that stand alone at the end of a phrase.
const arrow = (l, want) => l === 0 ? ['l', 2] : l === 2 ? ['r', 0] : want > 1 ? ['u', 2] : ['d', 0];
function swipes(O) {
  const c = []; let busy = -9; for (let i = 0; i < O.length; i++) { const o = O[i], p = O[i - 1], q = O[i + 1]; if (!o.d && !o.two && o.s > .25 && p && o.t - p.t >= .2 && q && q.t - o.t >= .2 && o.t - busy > .4) c.push([o.s + Math.min(1.2, 1.5 * (q.t - o.t) + .7 * (o.t - p.t)) + (o.w > 3 ? .3 : 0), o]); if (o.d) busy = Math.max(busy, o.t + o.d); }
  c.sort((p, q) => q[0] - p[0]); const done = [], max = Math.max(3, Math.round(O[O.length - 1].t / 32)); for (const [, o] of c) { if (done.length >= max) break; if (done.every(t => Math.abs(t - o.t) > 11)) { o.sw = true; done.push(o.t); } }
}
// Lanes: each sound wants a side, deep on the left and bright on the right, but one finger never has to hit the same lane twice in a hurry.
function lanes(O) {
  const P = [[0, 2], [0, 1], [1, 2]]; let beam = [{ c: 0, free: [-9, -9, -9], last: [-9, -9, -9], held: [], h: null, p1: -1, p2: -1, i: -1 }];
  O.forEach((o, i) => {
    const gap = i ? o.t - O[i - 1].t : 9, nx = O[i + 1] ? O[i + 1].t - o.t : 9, out = []; // chords need room
    for (const s of beam) {
      const held = s.held.filter(t => t > o.t + .02), fits = l => o.t >= s.free[l], opts = [];
      if (held.length < 2) for (let l = 0; l < 3; l++) if (fits(l) && (!o.sw || fits(arrow(l, o.want)[1]))) { let c = .75 * Math.abs(l - o.want) * (gap < .2 ? .6 : 1) + (o.low > .45 && l ? .5 : 0); const g = o.t - s.last[l]; if (l === s.p1) c += gap < .3 ? 1.6 : gap < .5 ? .45 : .1; else if (g < .3 && l === s.p2) c += .12; if (gap < .25 && s.p1 >= 0 && Math.abs(l - s.p1) === 2) c += .1; if (o.sw && l !== 1) c += .3; opts.push([c, [l]]); }
      if (o.two && !held.length && gap > .17 && nx > .17) for (const [k, p] of P.entries()) if (p.every(fits)) opts.push([-1.2 + (k ? .25 : 0), p]);
      if (!opts.length) opts.push([6, []]);
      for (const [c, ls] of opts) { const free = s.free.slice(), last = s.last.slice(); for (const l of ls) { free[l] = o.d ? o.t + o.d + .09 : o.t + REUSE; last[l] = o.t; if (o.sw) { const a = arrow(l, o.want)[1]; free[a] = o.t + REUSE; last[a] = o.t; } } out.push({ c: s.c + c, free, last, held: o.d ? held.concat(ls.map(() => o.t + o.d)) : held, h: { ls, up: s.h }, p1: ls.length === 1 ? ls[0] : ls.length ? -1 : s.p1, p2: s.p1 }); }
    }
    out.sort((p, q) => p.c - q.c); const seen = new Set(); beam = []; for (const s of out) { const k = s.p1 + ',' + s.p2 + ',' + s.free.map(v => v > o.t ? Math.round((v - o.t) * 200) : 0).join(); if (seen.has(k)) continue; seen.add(k); beam.push(s); if (beam.length >= 50) break; }
  });
  let h = beam[0].h; for (let i = O.length - 1; i >= 0; i--) { O[i].ls = h.ls; h = h.up; }
}
function thin(O) {
  const live = O.filter(o => o.ls.length), cut = (list, gap, rate, room) => {
    const sw = list.filter(o => o.sw); let a = list.filter(o => o.sw || !sw.some(s => Math.abs(s.t - o.t) < room + .001)); for (let i = 1; i < a.length;) { if (a[i].t - a[i - 1].t < gap + .0004) { a.splice(a[i - 1].w + (a[i - 1].sw ? 4 : 0) < a[i].w + (a[i].sw ? 4 : 0) ? i - 1 : i, 1); i = Math.max(1, i - 1); } else i++; }
    // In the busiest stretches the weakest notes go first, until the pace fits the level.
    for (let go = true; go;) { go = false; let z = 0; for (let i = 0; i < a.length; i++) { z = Math.max(z, i); while (z < a.length && a[z].t < a[i].t + 2) z++; if (z - i > rate * 2) { let b = -1, bw = 1e9; for (let k = i + 1; k < z - 1; k++) { const g = Math.min(a[k].t - a[k - 1].t, a[k + 1].t - a[k].t); if (a[k].d || a[k].sw) continue; const w = a[k].w + 6 * Math.max(0, g - .1); if (w < bw) { bw = w; b = k; } } if (b > 0) { a.splice(b, 1); z = Math.min(z - 1, a.length); go = true; } } } } return a; };
  const E = cut(live, LV.extreme, TUNE.rate, .22), H = cut(E, LV.hard, 5.6, .28), f = v => +v.toFixed(4);
  const put = L => L.flatMap(o => { if (o.sw) { const l = o.ls[0], [x, a] = arrow(l, o.want); return [{ t: f(o.t), l, k: 2, x, a }]; } return o.ls.map(l => o.d ? { t: f(o.t), l, k: 1, d: f(o.d) } : { t: f(o.t), l, k: 0 }); });
  return { hard: put(H), extreme: put(E), nightmare: put(live) };
}
if (typeof module !== 'undefined') module.exports = { makeLevels, TUNE };
else if (typeof WorkerGlobalScope !== 'undefined') onmessage = e => { try { postMessage({ done: makeLevels(e.data, p => postMessage({ p })) }); } catch (err) { postMessage({ error: String(err && err.message || err) }); } };
