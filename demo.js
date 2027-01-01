// The built-in practice track, synthesized on the phone so the game ships with no audio files.
'use strict';
async function renderDemo() {
  const rate = 44100, bpm = 132, B = 60 / bpm, bars = 36, off = 0.25, len = bars * 4 * B + 2.5;
  const c = new OfflineAudioContext(2, Math.ceil(len * rate), rate), T = b => off + b * B, hz = m => 440 * Math.pow(2, (m - 69) / 12);
  const comp = c.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4; const master = c.createGain(); master.gain.value = 0.6; comp.connect(master).connect(c.destination);
  const nb = c.createBuffer(1, rate, rate), nd = nb.getChannelData(0); let seed = 7; for (let i = 0; i < rate; i++) { seed = (seed * 16807) % 2147483647; nd[i] = seed / 1073741823.5 - 1; }
  const env = (t, a, d, v, dst) => { const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + a); g.gain.exponentialRampToValueAtTime(0.0008, t + a + d); g.connect(dst || comp); return g; };
  const osc = (type, f, t, d, dst, det = 0) => { const o = c.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = det; o.connect(dst); o.start(t); o.stop(t + d); return o; };
  const noise = (t, d, v, hp, dst) => { const s = c.createBufferSource(); s.buffer = nb; const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = hp; s.connect(f).connect(env(t, 0.001, d, v, dst)); s.start(t, 0.1); s.stop(t + d + 0.02); };
  const kick = b => { const t = T(b), o = osc('sine', 150, t, 0.32, env(t, 0.001, 0.28, 1)); o.frequency.setValueAtTime(160, t); o.frequency.exponentialRampToValueAtTime(46, t + 0.09); };
  const snare = b => { noise(T(b), 0.17, 0.55, 1500); osc('triangle', 190, T(b), 0.12, env(T(b), 0.001, 0.1, 0.4)); };
  const hat = (b, v = 0.14, d = 0.04) => noise(T(b), d, v, 7500);
  const wide = c.createStereoPanner ? [-0.7, 0.7].map(p => { const n = c.createStereoPanner(); n.pan.value = p; n.connect(comp); return n; }) : [comp, comp];
  const bass = (b, m, d) => { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(900, T(b)); f.frequency.exponentialRampToValueAtTime(180, T(b) + d * B); f.connect(env(T(b), 0.004, d * B, 0.42)); osc('sawtooth', hz(m), T(b), d * B + 0.02, f); };
  const lead = (b, m, d, v = 0.24) => { const t = T(b), g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.006); g.gain.setValueAtTime(v * 0.8, t + Math.max(0.05, d * B * 0.8)); g.gain.linearRampToValueAtTime(0, t + d * B * 0.96);
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 3400; f.connect(g).connect(comp); osc('sawtooth', hz(m), t, d * B, f, -6); osc('square', hz(m), t, d * B, f, 6); };
  const pad = (b, ms, d, v) => ms.forEach((m, i) => { const t = T(b), g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.35); g.gain.linearRampToValueAtTime(0, t + d * B); g.connect(wide[i % 2]); osc('triangle', hz(m), t, d * B, g, i * 4); });
  const pluck = (b, m, v = 0.13) => osc('triangle', hz(m), T(b), 0.22, env(T(b), 0.002, 0.18, v, wide[Math.round(b * 4) % 2]));
  const chords = [[57, 60, 64], [53, 57, 60], [48, 55, 64], [55, 59, 62]], roots = [33, 29, 36, 31];
  const hook = [[[0, 76, .5], [.75, 74, .25], [1, 72, .5], [1.5, 74, .5], [2, 76, 1.5]], [[0, 76, .5], [.75, 77, .25], [1, 76, .5], [1.5, 72, .5], [2, 69, 1], [3, 72, .5], [3.5, 74, .5]], [[0, 79, .5], [.75, 76, .25], [1, 74, .5], [1.5, 76, .5], [2, 79, 1], [3, 81, .5], [3.5, 79, .5]], [[0, 74, .5], [.5, 76, .5], [1, 74, .5], [1.5, 71, .5], [2, 74, 2]]];
  const verse = [[[0, 69, 1], [1.5, 72, .5], [2, 71, .5], [2.5, 69, 1.5]], [[0, 69, .5], [.5, 69, .5], [1.5, 72, .5], [2, 76, 2]], [[0, 74, 1], [1.5, 72, .5], [2, 71, .5], [2.5, 72, .5], [3, 67, 1]], [[0, 71, 1], [1, 74, 1], [2, 71, 2]]];
  for (let bar = 0; bar < bars; bar++) {
    const b = bar * 4, i = bar % 4, sec = bar < 4 ? 'intro' : bar < 12 ? 'verse' : bar < 14 ? 'build' : bar < 22 ? 'drop' : bar < 26 ? 'break' : bar < 34 ? 'drop2' : 'out';
    pad(b, chords[i], 4, sec.startsWith('drop') ? 0.07 : 0.1);
    if (sec !== 'break' && sec !== 'out') for (let k = 0; k < 4; k++) if (sec !== 'build' || bar === 12) kick(b + k);
    if (sec === 'verse' || sec.startsWith('drop')) { snare(b + 1); snare(b + 3); for (let k = 0; k < 8; k++) hat(b + k / 2 , k % 2 ? 0.2 : 0.09, k % 2 ? 0.07 : 0.03); }
    if (sec === 'intro') { for (let k = 0; k < 8; k++) pluck(b + k / 2, chords[i][k % 3] + 12, 0.2); if (bar > 1) for (let k = 0; k < 4; k++) hat(b + k + .5, 0.2, 0.07); }
    if (sec === 'verse') { verse[i].forEach(n => lead(b + n[0], n[1], n[2], 0.2)); [0, .75, 1.5, 2.5, 3].forEach(k => bass(b + k, roots[i], .45)); }
    if (sec === 'build') { const st = bar === 12 ? .5 : .25; for (let k = 0; k < 4; k += st) { snare(b + k); if (bar === 13) lead(b + k, 64 + Math.floor(k * 3), .2, 0.16); } }
    if (sec.startsWith('drop')) { hook[i].forEach(n => lead(b + n[0], n[1] , n[2])); for (let k = 0; k < 8; k++) bass(b + k / 2, roots[i] + (k % 2 ? 12 : 0), .42);
      if (sec === 'drop2') for (let k = 0; k < 16; k++) { pluck(b + k / 4, chords[i][k % 3] + 24, 0.1); if (k % 2) hat(b + k / 4, 0.07, 0.02); } }
    if (sec === 'break') { verse[i].forEach(n => lead(b + n[0], n[1] + 12, n[2], 0.15)); for (let k = 0; k < 8; k++) pluck(b + k / 2, chords[i][k % 3] + 12); if (bar === 25) for (let k = 2; k < 4; k += .25) snare(b + k); }
    if (sec === 'out') { if (bar === 34) { kick(b); lead(b, 69, 4, 0.18); bass(b, 33, 3); } }
  }
  return c.startRendering();
}
