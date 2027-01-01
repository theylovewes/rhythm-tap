// Turns a tap-along take into three levels. Runs in a Web Worker on the phone, and in Node for tests.
// The taps decide which sounds get notes. Measurements move each tap onto the hit it was aimed at, and pick lanes, holds, chords, swipes and what the easier levels leave out.
'use strict';
const TUNE = { fit: 1.2, change: .8, tight: 260, grid: .5, rate: 5.6, share: .55, sd: 32, str: 2.2, none: 1.6, gap: 45, snap: .3, fill: true, room: 90, like: .5, strong: .6, sure: .7, lsd: 4000 };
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
  const dur = pcm.length / sr; let [y, r] = halve(pcm, sr); pcm = null; progress(.03); const M = jumps(y, r, p => progress(.03 + .82 * p)); const { J, B, NB, n } = M, pk = peaks(J);
  // Taps added by hand while watching back were placed on purpose, so they are not part of the delay.
  const taps = down.map((d, i) => ({ a: d, b: Math.max(d, up[i]), x: x ? x[i] : 50 })).sort((p, q) => p.a - q.a), T = taps.filter(t => t.x !== -1), hand = taps.filter(t => t.x === -1);
  if (taps.length < 8) throw new Error('few taps'); let lag = [], A = []; if (T.length > 7) ({ A, lag } = align(J, pk, T.map(t => t.a))); progress(.88);
  // Once more, now knowing where the beat is.
  let grid = null; if (T.length > 7) { const at = T.map((t, i) => [A[i] === null ? t.a - lag[i] : A[i], A[i] === null ? .2 : .4 + Math.min(1, J[A[i]])]).filter(o => o[0] >= 0); grid = beatsOf(J, dur, at); ({ A, lag } = align(J, pk, T.map(t => t.a), offGrid(grid.beats), mid2(lag))); } progress(.95);
  const near = (t, w) => { let b = null; for (const p of pk) { if (p > t + w) break; if (Math.abs(p - t) < w && (b === null || Math.abs(p - t) < Math.abs(b - t))) b = p; } return b; };
  let N = T.map((t, i) => ({ t: A[i] === null ? t.a - lag[i] : A[i], hit: A[i] !== null, d: t.b - t.a })); for (const t of hand) { const h = near(t.a, 60); N.push({ t: h === null ? t.a : h, hit: h !== null, d: t.b - t.a, keep: true }); } N.sort((p, q) => p.t - q.t); const given = N.length; let filled = 0;
  // Taps with no hit: even them out when they sit inside a run, and leave out those where the song is silent.
  const quiet = pct(M.lev, .5) * .002; for (let i = 0; i < N.length; i++) { const c = N[i]; if (c.hit || c.keep) continue; const p = N[i - 1], q = N[i + 1]; if (p && q && p.hit && q.hit && q.t - p.t < 1200) { const m = (p.t + q.t) / 2; if (Math.abs(m - c.t) < 35) c.t = m; } else if (grid) { const g = sixteenth(grid.beats, c.t); if (Math.abs(g[0] - c.t) < TUNE.snap * g[1]) c.t = g[0]; } let e = 0; for (let k = Math.max(0, Math.round(c.t) - 40); k < Math.min(n, c.t + 120); k++) e = Math.max(e, M.lev[k]); if (e < quiet || (p && c.t - p.t < 50) || (q && q.hit && q.t - c.t < 50)) c.gone = true; } N = N.filter(c => !c.gone && c.t >= 0 && c.t < dur * 1000);
  // Two fingers on one hit.
  const O = []; for (const c of N) { const l = O[O.length - 1]; if (l && c.t - l.t < 55) { l.two = true; l.d = Math.max(l.d, c.d); if (c.hit && !l.hit) { l.t = c.t; l.hit = true; } continue; } O.push(c); }
  for (let r = 0; r < 20; r++) { let c = 0; for (let i = 1; i < O.length; i++) { const g = O[i].t - O[i - 1].t; if (g < 71) { const m = (71.5 - g) / 2; O[i].t += m; O[i - 1].t -= m; c++; } } if (!c) break; }
  const { beats, bpm } = grid || beatsOf(J, dur, []), st = strongness(beats); progress(.96);
  // Obvious hits that were missed: as strong as the ones tapped around them, in time, in a gap that can hold them, and only where nearly every hit that strong was tapped. Where such hits were left alone, that was on purpose.
  if (TUNE.fill && O.length > 20) { const loud = pk.filter(p => J[p] >= TUNE.strong), hasTap = t => { let a = 0, z = O.length; while (a < z) { const m = (a + z) >> 1; O[m].t < t - 45 ? a = m + 1 : z = m; } return a < O.length && O[a].t < t + 45; }, got = loud.map(hasTap), off = offGrid(beats), add = [];
    loud.forEach((p, i) => { if (got[i] || off(p) > .2) return; let a = 0, z = O.length; while (a < z) { const m = (a + z) >> 1; O[m].t < p ? a = m + 1 : z = m; } const l = O[a - 1], r = O[a]; if (!l || !r || r.t - l.t > 1300 || l.t + l.d > p - 120 && l.d > 270) return;
      const g = []; for (let k = Math.max(1, a - 8); k < Math.min(O.length, a + 8); k++) if (k !== a) g.push(O[k].t - O[k - 1].t); const pace = Math.max(TUNE.room, .8 * mid2(g)); if (p - l.t < pace || r.t - p < pace) return;
      const s = []; for (let k = Math.max(0, a - 12); k < Math.min(O.length, a + 12); k++) if (O[k].hit) s.push(J[Math.round(O[k].t)] || 0); if (J[p] < pct(s, TUNE.like)) return;
      let all = 0, yes = 0; for (let k = i - 1; k >= 0 && p - loud[k] < 6000; k--) { all++; yes += got[k]; } for (let k = i + 1; k < loud.length && loud[k] - p < 6000; k++) { all++; yes += got[k]; } if (all < 6 || yes < TUNE.sure * all) return; add.push({ t: p, hit: true, d: 0, filled: true }); });
    O.push(...add); O.sort((p, q) => p.t - q.t); filled = add.length; }
  // What each hit sounds like, as a place from deep (0) to bright (2), compared with the sounds around it.
  for (const c of O) { const f = Math.round(c.t) >> 3, v = new Float32Array(NB); for (let k = f - 2; k <= f + 2; k++) if (k >= 0 && k < n >> 3) for (let b = 0; b < NB; b++) v[b] = Math.max(v[b], B[k * NB + b]); let s = 0, m = 0, l = 0; v.forEach((q, b) => { s += q; m += q * b; if (b < 4) l += q; }); c.s = Math.min(1, c.hit ? J[Math.min(n - 1, Math.max(0, Math.round(c.t)))] : 0); c.br = s > .02 ? m / s : null; c.low = s > .02 ? l / s : 0; c.w = st(c.t / 1000) + 1.5 * c.s; }
  let a = 0, z = 0; for (let i = 0; i < O.length; i++) { while (O[a].t < O[i].t - 4000) a++; while (z < O.length && O[z].t < O[i].t + 4000) z++; const g = O.slice(a, z).filter(c => c.br !== null).map(c => c.br).sort((p, q) => p - q); O[i].want = O[i].br === null || g.length < 4 ? 1 : 2 * g.filter(v => v < O[i].br).length / (g.length - 1); }
  for (const c of O) { c.t = c.t / 1000; c.d = c.d > 270 ? c.d / 1000 : 0; }
  for (let i = 0; i < O.length; i++) O[i].w += (O[i].d ? 3 : 0) + (O[i].two ? 1 : 0);
  lanes(O); const charts = thin(O, beats); progress(.96); arrows(charts, beats, mover(y, r)); for (const k in charts) for (const n of charts[k]) delete n.s; y = null; progress(1);
  return { map: { v: 1, by: 'taps', bpm, steady: false, sub: 4, dur, beats, down: 0, charts }, stats: { taps: given, onHit: N.filter(c => c.hit).length, lag: mid2(lag), filled, where: O.filter(c => c.filled).map(c => +c.t.toFixed(3)) } };
}
// Arrows. A tap becomes one where a sound clearly moves or a phrase ends, with room around it, and it points the way the sound goes: falling is down, rising is up, and a sound that stands still goes sideways toward the next note.
const ROOM = { hard: .195, extreme: .172, nightmare: .172 }, ARROW = { clear: .06, every: 1.5, least: 1.6, f0: 300, bins: 130, white: 0, pow: .5, smooth: 9 };
function fft(re, im) {
  const n = re.length; for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let L = 2; L <= n; L <<= 1) { const a = -2 * Math.PI / L, h = L >> 1; for (let k = 0; k < h; k++) { const c = Math.cos(a * k), s = Math.sin(a * k); for (let i = k; i < n; i += L) { const j = i + h, x = re[j] * c - im[j] * s, y = re[j] * s + im[j] * c; re[j] = re[i] - x; im[j] = im[i] - y; re[i] += x; im[i] += y; } } }
}
// Which way the pitch goes: two spectra on a scale of thirds of a semitone are slid over each other, and the best fit is the movement.
function mover(y, sr) {
  const step = Math.max(1, Math.round(sr / 11025)), R = sr / step, NF = 1024, NZ = 2048, G = ARROW.bins, idx = Array.from({ length: G }, (_, i) => ARROW.f0 * 2 ** (i / 36) * NZ / R), win = Float32Array.from({ length: NF }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / NF)), D = 36;
  const spec = (a, b) => { const o = new Float32Array(G), m = Math.max(1, Math.round((b - a) / .02)); for (let q = 0; q < m; q++) { const c = Math.round((a + (q + .5) * (b - a) / m) * R) - NF / 2, re = new Float32Array(NZ), im = new Float32Array(NZ); for (let i = 0; i < NF; i++) { let v = 0; for (let k = 0; k < step; k++) v += y[(c + i) * step + k] || 0; re[i] = v * win[i]; } fft(re, im); for (let i = 0; i < G; i++) { const k = Math.floor(idx[i]), r = idx[i] - k; o[i] += Math.hypot(re[k], im[k]) * (1 - r) + Math.hypot(re[k + 1], im[k + 1]) * r; } }
    const s = o.map(v => v ** ARROW.pow), z = new Float32Array(G), w = ARROW.smooth; for (let i = 0; i < G; i++) { let t = 0; for (let k = -w; k <= w; k++) t += s[i + k] || 0; t /= 2 * w + 1; z[i] = Math.max(0, s[i] - t) / (t ** ARROW.white + 1e-6); } return z; };
  const shift = (a, b) => { let A = 0, B = 0; for (let i = 0; i < G; i++) { A += a[i] * a[i]; B += b[i] * b[i]; } if (A < 1e-9 || B < 1e-9) return [0, 0]; const c = []; for (let d = -D; d <= D; d++) { let v = 0; for (let i = Math.max(0, -d); i < Math.min(G, G - d); i++) v += a[i] * b[i + d]; c.push(v / Math.sqrt(A * B) * (1 - .002 * Math.abs(d))); } let k = 0; c.forEach((v, i) => { if (v > c[k]) k = i; }); return [(k - D) / 3, c[k] - Math.max(c[D - 1], c[D], c[D + 1])]; };
  return (t, next) => { const e = Math.min(next, t + .4); if (e - t > .16) { const g = shift(spec(t + .03, t + .07), spec(e - .06, e - .02)); if (Math.abs(g[0]) >= 1 && Math.abs(g[0]) <= 9 && g[1] > ARROW.clear) return g; } if (next - t < .9) { const g = shift(spec(t + .04, t + .1), spec(next + .04, next + .1)); if (Math.abs(g[0]) >= .9 && Math.abs(g[0]) <= 11 && g[1] > ARROW.clear) return g; } return [0, 0]; };
}
function arrows(charts, beats, move) {
  const N = charts.nightmare, T = [...new Set(N.map(n => n.t))], at = {}; for (const k in charts) { at[k] = new Map(); charts[k].forEach((n, i) => at[k].set(n.t, at[k].has(n.t) ? -1 : i)); }
  const beatNo = t => { let a = 0, z = beats.length - 2; while (a < z) { const m = (a + z + 1) >> 1; beats[m] <= t + .03 ? a = m : z = m - 1; } return [a, (t - beats[a]) / (beats[a + 1] - beats[a])]; };
  // The lanes an arrow could also use when swipes are turned into taps, or none if it has no room on this level.
  const fit = (k, t) => { const i = at[k].get(t), c = charts[k]; if (i === undefined || i < 0 || c[i].k) return []; const n = c[i], near = []; for (let j = i - 1; j >= 0 && t - c[j].t < 40; j--) near.push(c[j]); for (let j = i + 1; j < c.length && c[j].t - t < .5; j++) near.push(c[j]);
    for (const o of near) { const g = o.t - t; if (Math.abs(g) < ROOM[k] || (o.k === 2 && Math.abs(g) < 1) || (o.k === 1 && g < 0 && o.t + o.d + .18 > t)) return []; } return [0, 1, 2].filter(a => a !== n.l && (k === 'hard' || near.every(o => !(o.l === a || (o.k === 2 && o.a === a)) || (o.t > t ? o.t - t >= .19 : t - o.t - (o.d || 0) >= (o.k === 1 ? .1 : .19))))); };
  const C = []; for (const n of N) { if (n.k || n.s < .25) continue; const t = n.t, L = Object.keys(charts).filter(k => fit(k, t).length); if (L.length < 2) continue; const i = T.indexOf(t), p = i ? T[i - 1] : t - 2, q = i + 1 < T.length ? T[i + 1] : t + 2, [b, f] = beatNo(t), g = move(t, q), nl = N.filter(o => o.t === q).map(o => o.l), d = (nl.length === 1 ? nl[0] : n.l) - n.l;
    C.push({ t, l: n.l, d, g, b, f, s: n.s + .6 * Math.min(1, Math.max(0, (q - t) / (t - p + .001) - 1)) + .35 * Math.min(1, (q - t) / .6) + (n.br > .6 ? .2 : 0) + .2 * L.length + (g[0] ? .3 + Math.min(.5, 2 * g[1]) : d ? 0 : -.25) }); }
  const S = []; for (;;) { let b = null, bv = ARROW.least; for (const c of C) { if (S.some(o => Math.abs(o.t - c.t) < ARROW.every)) continue; const v = c.s + (S.some(o => o.b !== c.b && Math.abs(o.b - c.b) <= 8 && (c.b - o.b) % 4 === 0 && Math.abs(o.f - c.f) < .09) ? .35 : 0); if (v > bv) { bv = v; b = c; } } if (!b) break; S.push(b); C.splice(C.indexOf(b), 1); }
  let side = 1; for (const c of S.sort((p, q) => p.t - q.t)) { let x; if (c.g[0]) x = c.g[0] > 0 ? 'u' : 'd'; else { const e = c.d || (c.l === 0 ? 1 : c.l === 2 ? -1 : side); side = -side; x = e > 0 ? 'r' : 'l'; }
    for (const k in charts) { const f = fit(k, c.t); if (!f.length) continue; const n = charts[k][at[k].get(c.t)], want = { l: 0, r: 2, u: 2, d: 0 }[x]; n.k = 2; n.x = x; n.a = f.reduce((p, q) => Math.abs(q - want) < Math.abs(p - want) ? q : p); } }
}
// Lanes: each sound wants a side, deep on the left and bright on the right, but one finger never has to hit the same lane twice in a hurry.
function lanes(O) {
  const P = [[0, 2], [0, 1], [1, 2]]; let beam = [{ c: 0, free: [-9, -9, -9], last: [-9, -9, -9], held: [], h: null, p1: -1, p2: -1, i: -1 }];
  O.forEach((o, i) => {
    const gap = i ? o.t - O[i - 1].t : 9, nx = O[i + 1] ? O[i + 1].t - o.t : 9, out = []; // chords need room
    for (const s of beam) {
      const held = s.held.filter(t => t > o.t + .02), fits = l => o.t >= s.free[l], opts = [];
      if (held.length < 2) for (let l = 0; l < 3; l++) if (fits(l)) { let c = .75 * Math.abs(l - o.want) * (gap < .2 ? .6 : 1) + (o.low > .45 && l ? .5 : 0); const g = o.t - s.last[l]; if (l === s.p1) c += gap < .3 ? 1.6 : gap < .5 ? .45 : .1; else if (g < .3 && l === s.p2) c += .12; if (gap < .25 && s.p1 >= 0 && Math.abs(l - s.p1) === 2) c += .1; opts.push([c, [l]]); }
      if (o.two && !held.length && gap > .17 && nx > .17) for (const [k, p] of P.entries()) if (p.every(fits)) opts.push([-1.2 + (k ? .25 : 0), p]);
      if (!opts.length) opts.push([6, []]);
      for (const [c, ls] of opts) { const free = s.free.slice(), last = s.last.slice(); for (const l of ls) { free[l] = o.d ? o.t + o.d + .09 : o.t + REUSE; last[l] = o.t; } out.push({ c: s.c + c, free, last, held: o.d ? held.concat(ls.map(() => o.t + o.d)) : held, h: { ls, up: s.h }, p1: ls.length === 1 ? ls[0] : ls.length ? -1 : s.p1, p2: s.p1 }); }
    }
    out.sort((p, q) => p.c - q.c); const seen = new Set(); beam = []; for (const s of out) { const k = s.p1 + ',' + s.p2 + ',' + s.free.map(v => v > o.t ? Math.round((v - o.t) * 200) : 0).join(); if (seen.has(k)) continue; seen.add(k); beam.push(s); if (beam.length >= 50) break; }
  });
  let h = beam[0].h; for (let i = O.length - 1; i >= 0; i--) { O[i].ls = h.ls; h = h.up; }
}
// Nightmare is every tap. Hard leaves out the weakest notes of the fast parts. Extreme gets about half of those back, a whole beat at a time, so its runs stay real runs but stop for breath.
function thin(O, beats) {
  const N = O.filter(o => o.ls.length), H = N.slice(), gap = LV.hard + .0004;
  for (let i = 1; i < H.length;) { if (H[i].t - H[i - 1].t < gap) { H.splice(H[i - 1].w < H[i].w ? i - 1 : i, 1); i = Math.max(1, i - 1); } else i++; }
  for (let go = true; go;) { go = false; let z = 0; for (let i = 0; i < H.length; i++) { z = Math.max(z, i); while (z < H.length && H[z].t < H[i].t + 2) z++; if (z - i <= TUNE.rate * 2) continue; let b = -1, bw = 1e9; for (let k = i + 1; k < z - 1; k++) { if (H[k].d) continue; const w = H[k].w + 6 * Math.max(0, Math.min(H[k].t - H[k - 1].t, H[k + 1].t - H[k].t) - .1); if (w < bw) { bw = w; b = k; } } if (b > 0) { H.splice(b, 1); z = Math.min(z - 1, H.length); go = true; } } }
  const inH = new Set(H), X = new Map(); let k = 0; for (const o of N) { while (k < beats.length - 2 && beats[k + 1] <= o.t + .02) k++; if (!inH.has(o)) X.has(k) ? X.get(k).push(o) : X.set(k, [o]); }
  const E = H.slice(), full = new Set(), has = j => full.has(j); for (let w = 0; w < beats.length; w += 16) { const c = []; for (let b = w; b < w + 16; b++) if (X.has(b)) c.push(b); let left = TUNE.share * c.reduce((q, b) => q + X.get(b).length, 0);
    while (c.length && left > .4) { let b = c[0], bv = -1; for (const j of c) { const g = X.get(j), v = g.reduce((q, o) => q + o.s, 0) / g.length + .25 * has(j - 4) + .1 * has(j - 8); if (v > bv) { bv = v; b = j; } } c.splice(c.indexOf(b), 1); if ((has(b - 1) && has(b - 2)) || (has(b + 1) && has(b + 2)) || (has(b - 1) && has(b + 1))) continue;
      let any = 0; for (const o of X.get(b)) if (E.every(q => Math.abs(q.t - o.t) >= LV.extreme + .0005)) { E.push(o); any++; } if (any) { full.add(b); left -= any; } } }
  E.sort((p, q) => p.t - q.t); const f = v => +v.toFixed(4), put = L => L.flatMap(o => o.ls.map(l => o.d ? { t: f(o.t), l, k: 1, d: f(o.d), s: o.s } : { t: f(o.t), l, k: 0, s: o.s })); return { hard: put(H), extreme: put(E), nightmare: put(N) };
}
if (typeof module !== 'undefined') module.exports = { jumps, makeLevels, mover, halve, ARROW, TUNE };
else if (typeof WorkerGlobalScope !== 'undefined') onmessage = e => { try { postMessage({ done: makeLevels(e.data, p => postMessage({ p })) }); } catch (err) { postMessage({ error: String(err && err.message || err) }); } };
