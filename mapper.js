// Turns decoded audio into note charts. Runs in a Web Worker on the phone and in Node for tests.
'use strict';
const MAPPER_VERSION = 2;
const SR = 22050, WIN = 1024, HOP = 220, FT = HOP / SR, NB = 24;
// Measured with clicks (test/mapper.test.js): flux peaks this long before the true onset, relative to frame start.
const FRAME_SHIFT = 0.0305;

const DIFFS = {
  hard:      { nps: 3.1, gap: 0.200, thr: 0.34, sub: 0.62, dbl: 0.03, hold: 0.12, holdOver: false, swipe: 0.10, swGap: 0.42, swEvery: 1.7, swMax: 0.42 },
  extreme:   { nps: 4.7, gap: 0.125, thr: 0.27, sub: 0.85, dbl: 0.09, hold: 0.11, holdOver: true,  swipe: 0.11, swGap: 0.28, swEvery: 1.1, swMax: 0.28 },
  nightmare: { nps: 7.0, gap: 0.085, thr: 0.17, sub: 0.97, dbl: 0.17, hold: 0.10, holdOver: true,  swipe: 0.12, swGap: 0.21, swEvery: 0.8, swMax: 0.21 },
};

function makeFFT(n) {
  const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2), rev = new Uint32Array(n);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = Math.sin(2 * Math.PI * i / n); }
  const bits = Math.log2(n);
  for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b); rev[i] = r; }
  return (re, im) => {
    for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let size = 2; size <= n; size *= 2) {
      const h = size / 2, step = n / size;
      for (let i = 0; i < n; i += size) for (let k = 0; k < h; k++) {
        const a = i + k, b = a + h, c = cos[k * step], s = -sin[k * step];
        const xr = re[b] * c - im[b] * s, xi = re[b] * s + im[b] * c;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
    }
  };
}
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const median = a => { const s = Array.from(a).sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };

// x is the centre of the stereo mix (L+R)/2 and side is (L-R)/2. Lead vocals usually sit in the centre.
function spectra(x, side, progress) {
  const n = Math.max(1, Math.floor((x.length - WIN) / HOP)), bins = 200; // keep bins up to ~4.3 kHz for pitch
  const fft = makeFFT(WIN), re = new Float64Array(WIN), im = new Float64Array(WIN), w = new Float64Array(WIN), pw = new Float64Array(WIN);
  for (let i = 0; i < WIN; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / WIN);
  const edges = []; for (let b = 0; b <= NB; b++) edges.push(Math.max(1, Math.round(40 * Math.pow(10000 / 40, b / NB) / (SR / WIN))));
  for (let b = 1; b <= NB; b++) if (edges[b] <= edges[b - 1]) edges[b] = edges[b - 1] + 1;
  let peak = 1e-6; for (let i = 0; i < x.length; i += 7) peak = Math.max(peak, Math.abs(x[i]));
  const mag = new Float32Array(n * bins), mid = new Float32Array(n * bins), band = new Float32Array(n * NB), rms = new Float32Array(n);
  for (let t = 0; t < n; t++) {
    let e = 0;
    for (let i = 0; i < WIN; i++) { const v = x[t * HOP + i] / peak; re[i] = v * w[i]; im[i] = side ? side[t * HOP + i] / peak * w[i] : 0; e += v * v; }
    rms[t] = Math.sqrt(e / WIN);
    fft(re, im);
    // One FFT carries both signals: split it back into centre and side magnitudes.
    for (let k = 1; k < WIN / 2; k++) {
      const j = WIN - k, m = Math.hypot(re[k] + re[j], im[k] - im[j]) / 2, d = Math.hypot(im[k] + im[j], re[k] - re[j]) / 2;
      pw[k] = m * m + d * d;
      if (k < bins) { mag[t * bins + k] = Math.sqrt(pw[k]); mid[t * bins + k] = Math.max(0, m - d); }
    }
    for (let b = 0; b < NB; b++) {
      let s = 0; for (let k = edges[b]; k < edges[b + 1]; k++) s += pw[k];
      band[t * NB + b] = Math.log1p(4 * Math.sqrt(s));
    }
    if (progress && t % 2000 === 0) progress(0.6 * t / n);
  }
  return { n, bins, mag, mid, band, rms };
}

function onsetEnvelopes({ n, band }) {
  const flux = new Float32Array(n * NB), env = new Float32Array(n), low = new Float32Array(n);
  for (let t = 2; t < n; t++) {
    let s = 0, l = 0;
    for (let b = 0; b < NB; b++) {
      const d = Math.max(0, band[t * NB + b] - band[(t - 2) * NB + b]);
      flux[t * NB + b] = d; s += d; if (b < 6) l += d;
    }
    env[t] = s / NB; low[t] = l / 6;
  }
  // Remove the slow-moving floor so steady noise doesn't look like hits.
  const out = new Float32Array(n), W = 40; let run = 0;
  for (let t = 0; t < n + W; t++) {
    if (t < n) run += env[t];
    if (t - 2 * W - 1 >= 0) run -= env[t - 2 * W - 1];
    const c = t - W; if (c >= 0 && c < n) out[c] = Math.max(0, env[c] - 0.9 * run / (2 * W + 1));
  }
  return { flux, env: out, low };
}

const at = (a, i) => { if (i < 0 || i >= a.length - 1) return 0; const k = Math.floor(i), f = i - k; return a[k] * (1 - f) + a[k + 1] * f; };
const peakNear = (a, i, r) => { let m = 0; for (let k = Math.max(0, Math.round(i) - r); k <= Math.min(a.length - 1, Math.round(i) + r); k++) if (a[k] > m) m = a[k]; return m; };

// Splits the centre of the mix into ringing sound (voice, lead) and hits (drums), then finds where syllables start.
function vocalLine({ n, bins, mid }) {
  const K0 = 9, K1 = 165, T = 8, med = new Float32Array(17), env = new Float32Array(n), level = new Float32Array(n), hits = new Float32Array(n);
  const mid9 = (len) => { const a = med.subarray(0, len); a.sort(); return a[len >> 1]; };
  const harm = new Float32Array(n * bins);
  for (let t = 0; t < n; t++) for (let k = K0; k < K1; k++) {
    const v = mid[t * bins + k]; if (v < 0.02) continue;
    let c = 0; for (let j = -T; j <= T; j += 2) if (t + j >= 0 && t + j < n) med[c++] = mid[(t + j) * bins + k];
    const h = mid9(c); c = 0;
    for (let j = -8; j <= 8; j += 2) if (k + j > 0 && k + j < bins) med[c++] = mid[t * bins + k + j];
    const p = mid9(c), g = h * h / (h * h + p * p + 1e-9);
    harm[t * bins + k] = v * g; level[t] += v * g; hits[t] += v * (1 - g);
  }
  for (let t = 4; t < n; t++) {
    let s = 0;
    for (let k = K0; k < K1; k++) {
      const a = harm[t * bins + k]; if (!a) continue;
      // Compare with neighbours too, so vibrato and slides don't count as new syllables.
      const o = (t - 4) * bins + k, d = Math.log1p(a) - Math.log1p(Math.max(harm[o - 1], harm[o], harm[o + 1])); if (d > 0) s += d;
    }
    env[t] = s;
  }
  return { env, level, hits };
}

// Size of a real hit near frame i, or 0 if the sound there is only a continuation of something else.
function realHit(a, i, r) {
  let m = 0, p = 0; for (let k = Math.max(0, Math.round(i) - r); k <= Math.min(a.length - 1, Math.round(i) + r); k++) if (a[k] > m) { m = a[k]; p = k; }
  if (!m) return 0; let l = m, h = m; for (let k = 3; k <= 7; k++) { l = Math.min(l, a[p - k] ?? 0); h = Math.min(h, a[p + k] ?? 0); }
  return Math.max(l, h) < 0.7 * m ? m : 0;
}

function findTempo(env) {
  const n = env.length, mean = env.reduce((a, b) => a + b, 0) / n;
  const maxLag = Math.min(n - 1, Math.round(4.2 / FT)), acf = new Float64Array(maxLag + 2);
  for (let L = 1; L <= maxLag; L++) { let s = 0; for (let t = L; t < n; t++) s += (env[t] - mean) * (env[t - L] - mean); acf[L] = s / (n - L); }
  let best = -Infinity, bpm = 120;
  for (let b = 70; b <= 190; b += 0.25) {
    const L = 60 / b / FT;
    const s = (at(acf, L) + 0.6 * at(acf, 2 * L) + 0.5 * at(acf, 4 * L) + 0.35 * at(acf, L / 2)) * Math.exp(-0.5 * Math.pow(Math.log2(b / 128) / 0.75, 2));
    if (s > best) { best = s; bpm = b; }
  }
  // Sharpen: a steady song has a narrow spectral line at the beat rate and its multiples.
  const line = (b, from = 0, to = n) => {
    let tot = 0;
    for (const h of [1, 2, 4]) {
      const wv = 2 * Math.PI * h * b / 60 * FT; let c = 0, s = 0;
      for (let t = from; t < to; t++) if (env[t] > 0) { c += env[t] * Math.cos(wv * t); s += env[t] * Math.sin(wv * t); }
      tot += Math.hypot(c, s);
    }
    return tot;
  };
  const refine = (c, r, st) => { let bb = c, bs = -1; for (let b = c - r; b <= c + r; b += st) { const s = line(b); if (s > bs) { bs = s; bb = b; } } return bb; };
  bpm = refine(bpm, bpm * 0.02, 0.1); bpm = refine(bpm, 0.12, 0.01);
  if (Math.abs(bpm - Math.round(bpm)) < 0.035) bpm = Math.round(bpm);
  return bpm;
}

function trackBeats(env, bpm) {
  const n = env.length, P = 60 / bpm / FT, sd = Math.sqrt(env.reduce((a, b) => a + b * b, 0) / n) || 1;
  const score = new Float64Array(n), from = new Int32Array(n).fill(-1);
  for (let t = 0; t < n; t++) {
    let best = 0, bi = -1;
    for (let p = Math.round(t - 1.6 * P); p <= t - 0.6 * P; p++) if (p >= 0) {
      const v = score[p] - 90 * Math.pow(Math.log((t - p) / P), 2); if (v > best) { best = v; bi = p; }
    }
    score[t] = env[t] / sd + best; from[t] = bi;
  }
  let e = n - 1; for (let t = Math.max(0, Math.floor(n - 1.5 * P)); t < n; t++) if (score[t] > score[e]) e = t;
  const beats = []; for (let t = e; t >= 0; t = from[t]) beats.push(t);
  return beats.reverse();
}

function beatGrid(env, low, dur) {
  const bpm = findTempo(env), n = env.length, P = 60 / bpm / FT;
  let bestPh = 0, bs = -1;
  for (let ph = 0; ph < P; ph += 0.5) { let s = 0; for (let t = ph; t < n; t += P) s += at(env, t) + 0.8 * at(low, t); if (s > bs) { bs = s; bestPh = ph; } }
  const tracked = trackBeats(env, bpm);
  // How far do freely tracked beats wander from a fixed grid (half-beat ambiguity ignored)?
  const dev = tracked.map(t => { const r = ((t - bestPh) / (P / 2)) % 1; return Math.abs(r - Math.round(r)) * P / 2 * FT; });
  const steady = tracked.length < 8 || dev.filter(d => d < 0.035).length / dev.length > 0.72;
  let beats = [];
  if (steady) for (let t = bestPh; t < n; t += P) beats.push(t);
  else {
    beats = tracked.slice();
    while (beats[0] > P) beats.unshift(beats[0] - P);
    while (beats[beats.length - 1] < n - P) beats.push(beats[beats.length - 1] + P);
  }
  const sum = [0, 0, 0, 0]; beats.forEach((t, i) => { sum[i % 4] += peakNear(low, t, 3) + 0.4 * peakNear(env, t, 3); });
  let down = sum.indexOf(Math.max(...sum));
  // Kick on 1 and 3 is common, so prefer the earlier of two near-equal choices.
  if (down >= 2 && sum[down - 2] > 0.96 * sum[down]) down -= 2;
  return { bpm, steady, beats, down };
}

// Slides the whole grid onto the exact start of the drum hits, read from the raw wave in 1 ms steps.
function attackShift(x, beats) {
  const ms = SR / 1000, R = [], d = new Float32Array(120);
  for (const f of beats) {
    const o = Math.round(f * HOP + (FRAME_SHIFT - 0.06) * SR); if (o < 1 || o + 121 * ms > x.length) continue;
    for (let i = 0; i < 120; i++) { let m = 0; for (let k = Math.floor(i * ms); k < (i + 1) * ms; k++) m = Math.max(m, Math.abs(x[o + k] - x[o + k - 1])); d[i] = m; }
    let bi = 0, bv = 0; for (let i = 12; i < 117; i++) { let a = 0; for (let k = 2; k < 12; k++) a += d[i - k] / 10; const v = d[i] / (a + 0.02); if (v > bv) { bv = v; bi = i; } }
    if (bv > 3.2) R.push(bi - 60);
  }
  if (R.length < 16) return 0; R.sort((a, b) => a - b);
  return R[Math.floor(R.length * 0.75)] - R[R.length >> 2] <= 8 ? R[R.length >> 1] / 1000 : 0;
}

function subdivision(env, beats) {
  const acc = f => { let s = 0; for (let i = 0; i + 1 < beats.length; i++) s += peakNear(env, beats[i] + f * (beats[i + 1] - beats[i]), 1); return s; };
  const thirds = (acc(1 / 3) + acc(2 / 3)) / 2, quarters = (acc(1 / 4) + acc(3 / 4)) / 2, half = acc(1 / 2);
  return thirds > 1.25 * quarters && acc(2 / 3) > 1.1 * half ? 3 : 4;
}

// For each bar: 0 = the beat leads, 1 = the vocals or melody lead. Smoothed so it switches by phrase, not by note.
function whoLeads(sp, vox, on, bars) {
  const raw = bars.map(b => {
    const f0 = Math.round(b.slots[0].f), f1 = Math.min(sp.n - 1, Math.round(b.slots[b.slots.length - 1].f)); let v = 0, h = 0, l = 0, w = 0;
    for (let t = f0; t <= f1; t++) { v += vox.level[t]; h += vox.hits[t]; l += on.env[t]; w++; }
    return { ring: v / (v + 1.6 * h + 1e-6), v: v / w, punch: l / w };
  });
  const mv = median(raw.map(r => r.v)) || 1, mp = median(raw.map(r => r.punch)) || 1;
  const x = raw.map(r => 2.2 * (r.ring - 0.5) + 0.55 * Math.log((r.v + 0.05 * mv) / mv) - 0.55 * Math.log((r.punch + 0.05 * mp) / mp));
  return x.map((_, i) => { let s = 0, w = 0; for (let j = -2; j <= 2; j++) if (x[i + j] !== undefined) { const g = [1, 0.7, 0.3][Math.abs(j)]; s += x[i + j] * g; w += g; } return clamp(0.5 + s / w, 0, 1); });
}

function buildSlots(sp, on, vox, grid, sub) {
  const { env, low, flux } = on, { beats, down, steady } = grid, slots = [];
  const cs = new Float64Array(sp.n + 1); for (let t = 0; t < sp.n; t++) cs[t + 1] = cs[t] + env[t];
  const raw = [];
  for (let b = 0; b + 1 < beats.length; b++) for (let k = 0; k < sub; k++) {
    const f = beats[b] + (beats[b + 1] - beats[b]) * k / sub;
    let s = 0, pk = f; for (let i = Math.max(0, Math.round(f) - 3); i <= Math.min(sp.n - 1, Math.round(f) + 3); i++) if (env[i] > s) { s = env[i]; pk = i; }
    s = realHit(env, f, 3); raw.push(s);
    slots.push({ f: steady ? f : pk, raw: s, beat: b, k, bar: Math.floor((b - down + 4) / 4), pos: ((b - down + 4) % 4) * sub + k, low: peakNear(low, f, 3) });
  }
  const vraw = slots.map(s => realHit(vox.env, s.f + 1, 4)), vref = vraw.slice().sort((a, b) => a - b)[Math.floor(vraw.length * 0.9)] || 1;
  const ref = raw.slice().sort((a, b) => a - b)[Math.floor(raw.length * 0.9)] || 1;
  const lowRef = slots.map(s => s.low).sort((a, b) => a - b)[Math.floor(slots.length * 0.9)] || 1;
  slots.forEach((s, i) => {
    let m = 0; for (let j = Math.max(0, i - 24); j < Math.min(slots.length, i + 24); j++) m = Math.max(m, slots[j].raw);
    s.s = s.raw < 0.1 * ref ? 0 : s.raw / (0.4 * m + 0.6 * ref + 1e-6); s.low /= lowRef;
    let vm = 0; for (let j = Math.max(0, i - 24); j < Math.min(slots.length, i + 24); j++) vm = Math.max(vm, vraw[j]);
    s.v = vraw[i] < 0.1 * vref ? 0 : vraw[i] / (0.4 * vm + 0.6 * vref + 1e-6);
    s.t = (s.f * HOP) / SR + FRAME_SHIFT;
    const f = Math.round(s.f), B = sp.bins;
    // Pitch: the partial that grew most at this hit.
    let best = 0, bin = 0;
    for (let k = 7; k < 95; k++) {
      let a = 0, p = 0;
      for (let j = 3; j < 8; j++) if (f + j < sp.n) a += sp.mag[(f + j) * B + k];
      for (let j = 3; j < 6; j++) if (f - j >= 0) p += sp.mag[(f - j) * B + k];
      const v = (a / 5 - 0.6 * p / 3) * Math.pow(k, 0.35); if (v > best) { best = v; bin = k; }
    }
    s.bin = bin; s.pitch = bin ? Math.log2(bin) : 0;
    // Sustain: how long that partial keeps ringing.
    let L = 0;
    if (bin) {
      const v = t => Math.max(sp.mag[t * B + bin - 1], sp.mag[t * B + bin], sp.mag[t * B + bin + 1]);
      let r = 0; for (let j = 3; j < 12 && f + j < sp.n; j++) r = Math.max(r, v(f + j));
      let low = 0, j = 6; for (; f + j < sp.n && j * FT < 4; j++) { if (v(f + j) < 0.42 * r) { if (++low > 5) break; } else low = 0; }
      L = r > 1.2 ? (j - low) * FT : 0;
    }
    s.sus = L;
    const fv = new Float32Array(6); for (let b = 0; b < NB; b++) for (let j = -2; j <= 2; j++) if (f + j >= 0 && f + j < sp.n) fv[b >> 2] = Math.max(fv[b >> 2], flux[(f + j) * NB + b]);
    s.fv = fv;
  });
  return slots;
}

// For every bar, the earliest earlier bar that sounds the same (or itself), so repeats get the same notes.
function matchBars(bars) {
  const vec = bars.map(b => { const v = new Float32Array(16 * 6); for (const s of b.slots) for (let i = 0; i < 6; i++) v[s.pos * 6 + i] = s.fv[i];
    for (let i = 0; i < 6; i++) { let m = 0; for (let p = 0; p < 16; p++) m += v[p * 6 + i]; m /= 16; for (let p = 0; p < 16; p++) v[p * 6 + i] -= m; }
    return v; });
  const pit = bars.map(b => b.slots.filter(s => s.s > 0.45).map(s => [s.pos, s.pitch]));
  const cos = (a, b) => { let x = 0, y = 0, z = 0; for (let i = 0; i < a.length; i++) { x += a[i] * b[i]; y += a[i] * a[i]; z += b[i] * b[i]; } return x / (Math.sqrt(y * z) || 1); };
  return bars.map((b, i) => {
    for (let j = 0; j < i; j++) {
      if (bars[j].slots.length !== b.slots.length || cos(vec[i], vec[j]) < 0.88) continue;
      const m = new Map(pit[j]); let same = 0, all = 0; for (const [p, v] of pit[i]) if (m.has(p)) { all++; if (Math.abs(m.get(p) - v) < 0.12) same++; }
      if (all && same / all > 0.65) return j;
    }
    return i;
  });
}

function assignLanes(notes) {
  // Lanes follow the melody: low notes left, high notes right, and fast runs move between lanes so two thumbs can play them.
  const want = notes.map((n, i) => {
    const near = []; for (let j = Math.max(0, i - 14); j < Math.min(notes.length, i + 15); j++) near.push(notes[j].pitch);
    near.sort((a, b) => a - b); const lo = near[Math.floor(near.length * 0.1)], hi = near[Math.floor(near.length * 0.9)];
    return hi - lo < 0.08 ? 1 : clamp((n.pitch - lo) / (hi - lo), 0, 1) * 2;
  });
  let cost = new Float64Array(9).fill(0); const back = [];
  notes.forEach((n, i) => {
    const next = new Float64Array(9).fill(1e9), bk = new Int8Array(9);
    const gap = i ? n.t - notes[i - 1].t : 9, gap2 = i > 1 ? n.t - notes[i - 2].t : 9, dp = i ? n.pitch - notes[i - 1].pitch : 0;
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) for (let l = 0; l < 3; l++) {
      let c = 0.9 * Math.abs(want[i] - l);
      if (i) {
        if (Math.abs(dp) > 0.06) { if (Math.sign(l - b) === -Math.sign(dp)) c += 1.4; else if (l === b) c += 0.7; } else if (l !== b && gap > 0.26) c += 0.5;
        if (l === b) c += gap < 0.19 ? 6 : gap < 0.27 ? 1.6 : 0;
        if (l === b && a === b && gap2 < 0.9) c += 1.1;
        if (l === a && l !== b && gap2 < 0.16) c += 1.2;
      }
      const v = cost[a * 3 + b] + c, k = b * 3 + l; if (v < next[k]) { next[k] = v; bk[k] = a; }
    }
    cost = next; back.push(bk);
  });
  let k = 0; for (let j = 1; j < 9; j++) if (cost[j] < cost[k]) k = j;
  for (let i = notes.length - 1; i >= 0; i--) { notes[i].l = k % 3; k = back[i][k] * 3 + Math.floor(k / 3); }
}

function makeChart(slots, bars, same, cfg, sub, beatLen, energy) {
  const picked = new Set(), perBar = [];
  bars.forEach((bar, bi) => {
    let mine;
    if (same[bi] !== bi && Math.abs(energy[bi] - energy[same[bi]]) < 0.25) {
      const pos = new Set(perBar[same[bi]].map(s => s.pos)); mine = bar.slots.filter(s => pos.has(s.pos) && s.s > cfg.thr * 0.6);
    } else {
      mine = []; const len = bar.slots.length / sub * beatLen, budget = Math.round(cfg.nps * len * energy[bi]);
      const w = s => s.s * (s.k === 0 ? 1.25 : (sub === 4 && s.k === 2) ? (cfg.sub + 1.05) / 2 : cfg.sub);
      for (const s of bar.slots.slice().sort((a, b) => w(b) - w(a))) {
        if (mine.length >= budget) break;
        if (w(s) < cfg.thr) continue;
        if (mine.every(o => Math.abs(o.t - s.t) >= cfg.gap - 0.004)) mine.push(s);
      }
      mine.sort((a, b) => a.t - b.t);
    }
    perBar[bi] = mine;
    for (const s of mine) picked.add(s);
  });
  let notes = []; for (const s of slots) if (picked.has(s) && (!notes.length || s.t - notes[notes.length - 1].t >= cfg.gap - 0.004)) notes.push({ t: s.t, pitch: s.pitch, s: s.s, low: s.low, sus: s.sus, pos: s.pos, bar: s.bar, k: 0, slot: s });
  if (!notes.length) return [];
  assignLanes(notes);
  // Repeated bars reuse the first bar's lanes.
  const laneAt = new Map(), barIx = new Map(bars.map((b, i) => [b.id, i]));
  notes.forEach((n, i) => {
    const bi = barIx.get(n.bar), src = same[bi], key = src + ':' + n.pos;
    if (src === bi) { laneAt.set(key, n.l); return; }
    const l = laneAt.get(key), prev = notes[i - 1]; if (l !== undefined && !(prev && prev.l === l && n.t - prev.t < 0.19)) n.l = l;
    else if (prev && prev.l === n.l && n.t - prev.t < 0.19) n.l = (n.l + 1) % 3;
  });
  notes.forEach((n, i) => { const p = notes[i - 1]; if (p && p.l === n.l && n.t - p.t < 0.19) { const nx = notes[i + 1]; n.l = [0, 1, 2].find(l => l !== p.l && (!nx || l !== nx.l)) ?? (p.l + 1) % 3; } });

  // Holds, where a sound really rings on.
  const half = beatLen / 2, count = notes.length; let holds = 0, busyUntil = -1;
  for (const [i, n] of notes.entries()) {
    if (holds >= cfg.hold * count || n.t < busyUntil + 0.2 || n.drop) continue;
    const next = notes[i + 1], room = next ? next.t - n.t : 2;
    const snap = x => Math.floor(x / half + 0.15) * half;
    let d = 0; const over = cfg.holdOver && n.sus > 1.4 * beatLen && n.s > 0.5;
    if (over) d = snap(Math.min(n.sus, 4 * beatLen)); else if (n.sus > 0.45) d = Math.min(snap(n.sus), room - 0.18);
    if (d < 0.42) continue;
    n.k = 1; n.d = d; holds++; busyUntil = n.t + d;
    let last = n.t;
    for (let j = i + 1; j < notes.length && notes[j].t < busyUntil + 0.12; j++) {
      const o = notes[j];
      // Only one thumb is free under a hold, so thin fast runs there.
      if (o.t - last < 0.23) { o.drop = 1; continue; }
      if (o.l === n.l) o.l = n.l === 1 ? (o.pitch > n.pitch ? 2 : 0) : 1;
      o.under = 1; last = o.t;
    }
  }
  notes = notes.filter(n => !n.drop);
  // Final playability pass: no lane is reused while held or faster than one thumb can repeat.
  const ok = []; for (const [i, n] of notes.entries()) {
    const fits = l => { for (let j = ok.length - 1; j >= 0 && ok[j].t > n.t - 5; j--) if (ok[j].l === l && n.t - (ok[j].t + (ok[j].d || 0)) < (ok[j].k === 1 ? 0.12 : 0.19)) return false; return true; };
    if (!fits(n.l)) { const nx = notes[i + 1], c = [0, 1, 2].filter(fits); if (!c.length) continue; n.l = c.find(l => !nx || l !== nx.l) ?? c[0]; }
    ok.push(n);
  }
  notes = ok;

  // Swipes: only where there is time to read one before it and to reset after it.
  // In non-stop runs, a few big accents get that space by clearing weaker notes around them.
  const crowd = i => { const n = notes[i], c = [];
    for (let j = i - 1; j >= 0 && n.t - notes[j].t < 5; j--) if (!notes[j].gone && n.t - (notes[j].t + (notes[j].d || 0)) < cfg.swMax * 0.98) c.push(notes[j]);
    for (let j = i + 1; j < notes.length && notes[j].t - n.t < cfg.swGap * 0.98; j++) if (!notes[j].gone) c.push(notes[j]);
    return c; };
  let left = Math.round(cfg.swipe * notes.length), clear = Math.round(left * 0.6); const sw = [], order = notes.map((_, i) => i).sort((a, b) => notes[b].s - notes[a].s);
  for (const pass of [0, 1]) for (const i of order) {
    const n = notes[i]; if (left <= 0) break;
    if (n.k || n.under || n.gone || sw.some(t => Math.abs(t - n.t) < cfg.swEvery * (1 + pass))) continue;
    const c = crowd(i); if (c.length && (!pass || clear <= 0 || c.length > 4 || c.some(o => o.k || o.under || o.s > n.s))) continue;
    if (c.length) { c.forEach(o => { o.gone = 1; }); clear--; }
    const p = notes[i - 1], up = !p || n.pitch >= p.pitch;
    n.k = 2; n.x = n.l === 1 ? (up ? 'u' : 'd') : n.l === 0 ? 'l' : 'r'; n.a = n.l === 1 ? (up ? 2 : 0) : 1; sw.push(n.t); left--;
  }
  notes = notes.filter(n => !n.gone);
  // Doubles on the biggest hits.
  const dgap = Math.max(cfg.gap * 1.6, 0.2); let dl = Math.round(cfg.dbl * notes.length); const add = [];
  for (const i of notes.map((_, i) => i).sort((a, b) => (notes[b].s + notes[b].low + (notes[b].pos === 0 ? 0.4 : 0)) - (notes[a].s + notes[a].low + (notes[a].pos === 0 ? 0.4 : 0)))) {
    if (dl <= 0) break; const n = notes[i], a = notes[i - 1], b = notes[i + 1];
    if (n.k || n.under || (a && n.t - (a.t + (a.d || 0)) < dgap) || (b && b.t - n.t < dgap)) continue;
    add.push({ t: n.t, l: n.l === 1 ? (i % 2 ? 0 : 2) : 2 - n.l, k: 0, s: n.s }); n.dbl = 1; dl--;
  }
  return notes.concat(add).sort((a, b) => a.t - b.t || a.l - b.l).map(n => {
    const o = { t: Math.round(n.t * 1e4) / 1e4, l: n.l, k: n.k }; if (n.k === 1) o.d = Math.round(n.d * 1e3) / 1e3; if (n.k === 2) { o.x = n.x; o.a = n.a; } return o;
  });
}

function mapSong(mono, side, progress) {
  const sp = spectra(mono, side, progress), on = onsetEnvelopes(sp), vox = vocalLine(sp);
  progress && progress(0.8);
  const grid = beatGrid(on.env, on.low, mono.length / SR); progress && progress(0.88);
  const sub = subdivision(on.env, grid.beats), slots = buildSlots(sp, on, vox, grid, sub);
  const byBar = new Map(); for (const s of slots) { if (!byBar.has(s.bar)) byBar.set(s.bar, { id: s.bar, slots: [] }); byBar.get(s.bar).slots.push(s); }
  const bars = [...byBar.values()], beatLen = 60 / grid.bpm, lead = whoLeads(sp, vox, on, bars);
  // The strength of each spot is the drum hit or the syllable, whichever is leading in that phrase.
  bars.forEach((b, i) => { for (const s of b.slots) { s.lead = lead[i]; s.s = (1 - lead[i]) * s.s + lead[i] * s.v; } });
  const same = matchBars(bars);
  // Loud, busy sections get more notes than quiet ones.
  const e = bars.map(b => { const f0 = Math.round(b.slots[0].f), f1 = Math.round(b.slots[b.slots.length - 1].f); let s = 0; for (let t = f0; t <= f1 && t < sp.n; t++) s += sp.rms[t]; const hits = b.slots.reduce((a, x) => a + Math.min(1, x.s), 0) / b.slots.length; return { r: s / (f1 - f0 + 1), hits }; });
  const mr = median(e.map(x => x.r)) || 1, mh = median(e.map(x => x.hits)) || 1;
  const energy = e.map(x => x.r < 0.004 ? 0 : clamp(0.55 * x.r / mr + 0.45 * x.hits / mh, 0.3, 1.3));
  const late = grid.steady ? attackShift(mono, grid.beats) : 0; for (const s of slots) s.t += late;
  const charts = {}; for (const d in DIFFS) charts[d] = makeChart(slots, bars, same, DIFFS[d], sub, beatLen, energy);
  progress && progress(1);
  return { v: MAPPER_VERSION, bpm: Math.round(grid.bpm * 100) / 100, steady: grid.steady, sub, dur: mono.length / SR,
    beats: grid.beats.map(f => Math.round((f * FT + FRAME_SHIFT + late) * 1e4) / 1e4), down: grid.down, lead: lead.map(x => Math.round(x * 100) / 100), repeats: same.filter((s, i) => s !== i).length / same.length, charts };
}

if (typeof module !== 'undefined') module.exports = { mapSong, SR, DIFFS };
else if (typeof WorkerGlobalScope !== 'undefined') onmessage = e => {
  try { postMessage({ done: mapSong(e.data.mid, e.data.side, p => postMessage({ p })) }); } catch (err) { postMessage({ error: String(err && err.message || err) }); }
};
