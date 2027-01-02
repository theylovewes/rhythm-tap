// Practice: loops one part of a song, as slow as needed, without changing its pitch. Nothing here counts toward the best scores.
'use strict';
// Plays from..to at a lower speed by overlapping short pieces. Near a note the piece is taken from its exact place, so the notes stay on the beat.
async function slowPart(buf, from, to, rate, exact, progress) {
  const sr = buf.sampleRate, a = Math.max(0, Math.floor(from * sr)), n = Math.min(buf.length, Math.ceil(to * sr)) - a, out = Math.ceil(n / rate), mono = out / sr > 150, C = mono ? 1 : Math.min(2, buf.numberOfChannels), x = [];
  for (let c = 0; c < C; c++) x.push(buf.getChannelData(c).subarray(a, a + n)); if (mono && buf.numberOfChannels > 1) { const r = buf.getChannelData(1), m = new Float32Array(n); for (let i = 0; i < n; i++) m[i] = (x[0][i] + r[a + i]) / 2; x[0] = m; }
  const res = Sound.ctx.createBuffer(C, out, sr), y = x.map((_, c) => res.getChannelData(c)); if (rate === 1) { y.forEach((o, c) => o.set(x[c].subarray(0, out))); return res; }
  const H = Math.round(sr * .0174), W = 2 * H, S = Math.round(sr * .0087), win = Float32Array.from({ length: W }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / W)), mix = C > 1 ? (i => x[0][i] + x[1][i]) : (i => x[0][i]), near = exact.map(t => (t - a / sr) * sr).sort((p, q) => p - q);
  let prev = 0, e = 0, pause = performance.now(); for (let k = 0; k * H < out; k++) {
    const ideal = Math.round(k * H * rate); let pos = ideal; while (e < near.length && near[e] < ideal - H * .2) e++;
    if (k && !(near[e] < ideal + W * .8)) { const want = prev + H; let best = -1e9; const fit = (d, st) => { const p = ideal + d; if (p < 0 || p + H >= n || want + H >= n) return; let s = 0, q = 1e-9; for (let i = 0; i < H; i += st) { const u = mix(p + i); s += u * mix(want + i); q += u * u; } s /= Math.sqrt(q); if (s > best) { best = s; pos = p; } }; for (let d = -S; d <= S; d += 8) fit(d, 8); const c = pos - ideal; for (let d = c - 7; d <= c + 7; d++) fit(d, 4); }
    const o = k * H; for (let c = 0; c < C; c++) { const X = x[c], Y = y[c]; for (let i = k ? 0 : H; i < W; i++) { if (o + i - H >= out || o + i - H < 0) continue; Y[o + i - H] += (X[pos + i - H] || 0) * win[i]; } } prev = pos;
    if (performance.now() - pause > 40) { progress(k * H / out); await new Promise(r => setTimeout(r)); pause = performance.now(); }
  }
  return res;
}
const Practice = (() => {
  const el = id => document.getElementById(id), SPEED = [.5, .65, .8, 1]; let s, buf, map, dur = 0, a = 0, b = 20, rate = .65, drag = null, ready = null, pass = 0, top = 0, on = false, token = 0;
  const clock = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`, key = () => 'prac.' + s.id, notes = () => map.charts[set.diff].filter(n => n.t >= a - .001 && n.t < b);
  const limit = () => { a = Math.max(0, Math.min(dur - 4, a)); b = Math.max(a + 4, Math.min(dur, b)); };
  async function open(song, at) {
    s = song; Preview.stop(); const waking = Sound.wake(); try { await waking; buf = await loadSong(s); map = s.map; } catch (e) { console.error(e); home(s); return toast('That song couldn\u2019t be loaded.'); }
    dur = buf.duration; const old = Store.get(key(), null), first = map.charts[set.diff][0]; if (at !== undefined) { a = at - 10; b = at + 10; } else if (old) { a = old.a; b = old.b; } else { a = first ? first.t - .5 : 0; b = a + 20; } rate = old && SPEED.includes(old.rate) ? old.rate : .65; limit(); show('prac'); labels();
  }
  function labels() {
    el('pTitle').textContent = s.title; for (const q of el('pDiff').children) { q.classList.toggle('on', q.dataset.v === set.diff); q.setAttribute('aria-pressed', q.dataset.v === set.diff); } for (const q of el('pSpeed').children) { q.classList.toggle('on', +q.dataset.v === rate); q.setAttribute('aria-pressed', +q.dataset.v === rate); }
    const n = notes().length; el('pA').textContent = clock(a); el('pB').textContent = clock(b); el('pLen').textContent = `${Math.round(b - a)} seconds, ${n} ${n === 1 ? 'note' : 'notes'}`; el('pGo').disabled = !n; draw();
  }
  function draw() {
    const cv = el('pMap'), d = Math.min(3, devicePixelRatio || 1), w = cv.clientWidth, h = cv.clientHeight; if (!w) return; cv.width = w * d; cv.height = h * d; const g = cv.getContext('2d'); g.scale(d, d); const n = Math.floor((w - 24) / 4), c = new Uint16Array(n + 1), X = t => 12 + t / dur * (w - 24); for (const q of map.charts[set.diff]) c[Math.min(n, Math.floor(q.t / dur * n))]++; const top = Math.max(1, ...c);
    g.fillStyle = '#ffffff2e'; g.beginPath(); g.roundRect(X(a), 0, X(b) - X(a), h, 6); g.fill(); c.forEach((v, i) => { const t = (i + .5) / n * dur, y = 3 + v / top * (h - 26); g.fillStyle = t >= a && t <= b ? '#fff' : '#ffffff59'; g.fillRect(12 + i * 4, (h - y) / 2, 2.5, y); });
    for (const t of [a, b]) { g.fillStyle = '#ffc52e'; g.fillRect(X(t) - 2, 0, 4, h); g.beginPath(); g.arc(X(t), t === a ? 9 : h - 9, 9, 0, 7); g.fill(); }
  }
  const release = () => { if (lock) { lock.release().catch(() => {}); lock = null; } };
  async function go() {
    const me = ++token; Store.set(key(), { a, b, rate }); const waking = Sound.wake(); try { navigator.wakeLock && navigator.wakeLock.request('screen').then(l => { lock = l; }, () => {}); } catch (e) {}
    try {
      await waking; const s0 = Math.max(0, a - 1.6), s1 = Math.min(dur, b + .8), N = notes(), T = t => (t - s0) / rate, slow = rate < 1; if (slow) busy(s.title, 'Slowing it down', 0);
      const part = await slowPart(buf, s0, s1, rate, N.map(n => n.t), p => busy(s.title, 'Slowing it down', p)); if (me !== token) return; const g = part.getChannelData(0), f = Math.min(g.length, Math.round(part.sampleRate * .5)); for (let c = 0; c < part.numberOfChannels; c++) { const x = part.getChannelData(c); for (let i = 0; i < f; i++) x[x.length - 1 - i] *= i / f; }
      // A hold that runs past the end of the part is cut there.
      const cut = N.map(n => { const o = { ...n, t: T(n.t) }; if (n.k === 1) { const d = Math.min(n.d, b - n.t); if (d < .2) { o.k = 0; delete o.d; } else o.d = d / rate; } return o; });
      ready = { buffer: part, map: { ...map, beats: map.beats.filter(t => t > s0 - 1 && t < s1 + 1).map(T), charts: { [set.diff]: cut } } }; ready.map.down = ((map.down || 0) - map.beats.findIndex(t => t > s0 - 1)) % 4; await Sound.wake(); if (me !== token) return; if (Sound.ctx.state !== 'running') { release(); show('prac'); labels(); return toast('Sound is blocked. Tap Start again.'); }
      pass = 0; top = 0; on = true; show('hud'); el('dArt').hidden = true; el('pause').hidden = false; el('back').hidden = true; el('ticks').hidden = !fingerTicks(); el('pInfo').hidden = false; el('pInfo').textContent = `${clock(a)} to ${clock(b)}${slow ? `, ${Math.round(rate * 100)}% speed` : ''}`; const c = pal(s); el('disc').style.setProperty('--a', c[1]); el('disc').style.setProperty('--b', c[0]); el('disc').classList.remove('hot'); Stage.theme(c); Stage.size(); loop();
    } catch (e) { console.error(e); release(); on = false; show('prac'); labels(); toast('That part couldn\u2019t be prepared. Try a shorter one.'); }
  }
  function loop() {
    pass++; el('stageNo').textContent = `Loop ${pass}`; let lv = -1;
    Game.start({ buffer: ready.buffer, map: ready.map, diff: set.diff, tapOnly: set.tapOnly, offset: set[set.out], speed: set.speed, practice: true, rate, buzz: set.vibe ? buzz : null, onTick: null, onPause: () => { el('toPrac').textContent = 'Change the part'; el('paused').hidden = false; },
      onHud: g => { const done = g.errs.length + g.counts.miss; el('score').textContent = done ? pct(g.total()) : '0%'; const n = Stage.level(g.combo), L = Stage.LEVEL, x = L[n][0], z = n < 4 ? L[n + 1][0] : 0; if (n !== lv) { lv = n; el('mult').textContent = n + 1; el('disc').style.setProperty('--m', L[n][1]); el('disc').classList.toggle('hot', n > 2); } el('arc').style.strokeDashoffset = 100 - 100 * (z ? (g.combo - x) / (z - x) : 1); },
      onEnd: r => { if (!on) return; top = Math.max(top, r.score); el('pInfo').textContent = `Last time ${pct(r.score)}, ${r.counts.miss} missed. Best here ${pct(top)}`; loop(); } });
  }
  // Leaves the loop: back to choosing the part, or out of the song.
  function stop(edit) { token++; on = false; ready = null; el('pInfo').hidden = true; Game.quit(); release(); if (edit) { show('prac'); labels(); } }
  function bind() {
    el('pDiff').onclick = e => { const v = e.target.dataset.v; if (v) { set.diff = v; keep(); labels(); } }; el('pSpeed').onclick = e => { const v = +e.target.dataset.v; if (v) { rate = v; labels(); } }; el('pBack').onclick = () => home(s); el('pGo').onclick = go;
    for (const [id, f] of [['pA0', () => { a -= 1; }], ['pA1', () => { a = Math.min(a + 1, b - 4); }], ['pB0', () => { b = Math.max(b - 1, a + 4); }], ['pB1', () => { b += 1; }]]) el(id).onclick = () => { f(); limit(); labels(); };
    const m = el('pMap'), at = e => { const r = m.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left - 12) / (r.width - 24))) * dur; }; m.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
    // The nearer end follows the finger. Between the two ends, the middle third moves the whole part.
    m.addEventListener('pointerdown', e => { m.setPointerCapture(e.pointerId); const t = at(e), q = (t - a) / (b - a), wide = (b - a) / dur * m.clientWidth > 90; drag = { k: wide && q > .33 && q < .67 ? 'both' : Math.abs(t - a) < Math.abs(t - b) ? 'a' : 'b', t, a, b }; move(e); });
    const move = e => { if (!drag) return; const t = at(e); if (drag.k === 'a') a = Math.min(t, b - 4); else if (drag.k === 'b') b = Math.max(t, a + 4); else { const d = Math.max(-drag.a, Math.min(dur - drag.b, t - drag.t)); a = drag.a + d; b = drag.b + d; } limit(); labels(); };
    m.addEventListener('pointermove', move); for (const n of ['pointerup', 'pointercancel']) m.addEventListener(n, () => { drag = null; }); addEventListener('resize', () => { if (!el('prac').hidden) draw(); });
  }
  return { open, bind, stop, again: () => { Game.quit(); pass--; loop(); }, get on() { return on; }, get state() { return { a, b, rate, pass, top, ready, dur }; } };
})();
