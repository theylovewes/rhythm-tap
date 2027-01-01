// Tap along: the song plays on an empty screen, every tap is kept, and the take can be watched back and fixed before the levels are built from it.
'use strict';
const Tape = {
  // Times are song seconds as heard, already corrected for the phone's and headphones' delay, and for how this phone decodes the file.
  play(buf, from, shift, gain) { this.stop(); const c = Sound.ctx, now = Sound.sync() + .1, at = from + shift; this.shift = shift; this.src = c.createBufferSource(); this.src.buffer = buf; this.gain = c.createGain(); this.gain.gain.setValueAtTime(0, now); this.gain.gain.linearRampToValueAtTime(gain, now + .08); this.src.connect(this.gain).connect(c.destination);
    this.zero = now - at; this.lag = Sound.lag(); this.off = set[set.out]; if (at < 0) this.src.start(now - at, 0); else this.src.start(now, at); this.on = true; },
  time(p) { return Sound.at(p) - this.zero - this.lag - this.off - this.shift; },
  // A short tick that reaches the ear together with song time t.
  tick(t) { const c = Sound.ctx, w = Math.max(c.currentTime, this.zero + this.shift + t), o = c.createOscillator(), g = c.createGain(); o.type = 'square'; o.frequency.value = 1900; g.gain.setValueAtTime(.35, w); g.gain.exponentialRampToValueAtTime(.001, w + .035); o.connect(g).connect(c.destination); o.start(w); o.stop(w + .04); },
  stop() { this.on = false; if (this.src) { try { this.src.stop(); } catch (e) {} this.src.disconnect(); this.src = null; } },
};

const Take = {
  // A take: { taps: [{ a: down, b: up, x: 0..1, or -1 if added by hand }], to: how far the song was tapped, passes, rev, sent }
  key: s => 'take.' + (s.pid || s.id), get(s) { return Store.get(this.key(s), null); },
  blank: () => ({ taps: [], to: 0, passes: [], rev: 0, sent: false }),
  save(s, k) { Store.set(this.key(s), k); },
  // Taps made between from and to replace whatever was there; the rest of the take stays.
  merge(k, fresh, from, to) { return { ...k, taps: k.taps.filter(n => n.a < from || n.a >= to).concat(fresh).sort((p, q) => p.a - q.a), to: Math.max(k.to, to), sent: false }; },
  doc(s, k, shift) { const ms = v => Math.round(v * 1000); return { song: s.pid || s.id, title: s.title, sha: s.sha || '', dur: s.dur || 0, to: k.to, n: k.taps.length, down: k.taps.map(n => ms(n.a)), up: k.taps.map(n => ms(n.b)), x: k.taps.map(n => n.x < 0 ? -1 : Math.round(n.x * 100)), passes: k.passes, rev: k.rev, out: set.out, calibrated: ms(set[set.out]), reported: ms(Sound.lag()), shift: ms(shift), speed: 1, sentAt: new Date().toISOString() }; },
  async send(doc) { const wait = (p, n) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), n))]); if (!window.claude || !claude.use) throw new Error('no connection'); const db = await wait(claude.use('db'), 20000); if (!db) throw new Error('no db'); await wait(db.doc('takes/' + doc.song).set(doc), 20000); },
};

const TapUI = (() => {
  const el = id => document.getElementById(id), PX = 170; let s, buf, k, shift, wave, mode = '', from, fresh, held, raf = 0, pos = 0, undo = [], pick = null, next = 0, rip = [], saved = 0, lock2 = null, drag = null;
  const clock = t => { t = Math.max(0, t); return Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0'); }, end = () => buf.duration - shift;
  const awake = on => { try { if (on && navigator.wakeLock) navigator.wakeLock.request('screen').then(l => { lock2 = l; }, () => {}); else if (lock2) { lock2.release().catch(() => {}); lock2 = null; } } catch (e) {} };
  const fit = cv => { const d = Math.min(3, devicePixelRatio || 1), w = cv.clientWidth, h = cv.clientHeight; if (cv.width !== Math.round(w * d) || cv.height !== Math.round(h * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); } const g = cv.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, h); return [g, w, h]; };
  // Loudest point in every hundredth of a second, for the picture of the sound.
  function shape(b) { const x = b.getChannelData(0), q = b.sampleRate / 100, o = new Float32Array(Math.ceil(x.length / q)); for (let i = 0; i < o.length; i++) { let m = 0; for (let j = Math.floor(i * q), z = Math.min(x.length, (i + 1) * q); j < z; j += 3) { const v = Math.abs(x[j]); if (v > m) m = v; } o[i] = m; } return o; }

  async function open(song) {
    s = song; Preview.stop(); const waking = Sound.wake();
    try { await waking; const same = loaded && loaded.id === s.id && wave; buf = await loadBuf(s); busy(s.title, 'Getting ready', .9); shift = align(buf, s.hits || (packFor(s) || { hits: [] }).hits); if (!same || wave.of !== buf) { wave = shape(buf); wave.of = buf; }
    } catch (e) { console.error(e); home(s); return toast('That song couldn\u2019t be loaded. Check your connection and try again.'); }
    k = Take.get(s) || Take.blank(); undo = []; pick = null; pos = 0; k.taps.length || k.to ? review(0) : ready();
  }
  function ready() { mode = 'ready'; el('tTitle').textContent = s.title; el('tGuess').hidden = !bare(s); show('tready'); }

  // --- recording ---
  async function record(at) {
    await Sound.wake(); if (Sound.ctx.state !== 'running') return toast('Sound is blocked. Tap again.');
    from = at; fresh = []; held = new Map(); rip = []; saved = performance.now(); mode = 'rec'; show('trec'); awake(true); el('tName').textContent = s.title; Tape.play(buf, at - 2, shift, 1); cancelAnimationFrame(raf); loop();
  }
  const merged = t => Take.merge(k, fresh.map(n => ({ a: n.a, b: n.b === null ? t : n.b, x: n.x })), from, t);
  function loop() {
    if (mode !== 'rec') return; Sound.sync(); const p = performance.now(), t = Tape.time(p); if (t >= end()) return finish();
    const wait = from - t; el('tHint').textContent = wait > 0 ? `Starts in ${Math.ceil(wait)}` : fresh.length ? '' : 'Tap anywhere, every time you hear something'; el('tHint').hidden = !el('tHint').textContent; el('tFill').style.width = Math.max(0, t / end() * 100) + '%';
    const [g, w, h] = fit(el('tPad')); rip = rip.filter(r => r.live || p - r.p < 420);
    for (const r of rip) { const q = r.live ? Math.min(.35, (p - r.p) / 420) : (p - r.p) / 420; g.globalAlpha = r.ok ? 1 - q : .15; g.fillStyle = '#ffffff30'; g.strokeStyle = '#fff'; g.lineWidth = 4; g.beginPath(); g.arc(r.x, r.y, 34 + 60 * q, 0, 7); g.fill(); g.stroke(); } g.globalAlpha = 1;
    if (p - saved > 4000 && t > from) { saved = p; Take.save(s, merged(t)); }
    raf = requestAnimationFrame(loop);
  }
  function down(id, x, y, p) { if (mode !== 'rec') return; const t = Tape.time(p), ok = t >= from, r = { x, y, p, live: true, ok }; rip.push(r); const n = ok ? { a: t, b: null, x: x / innerWidth } : null; if (n) fresh.push(n); held.set(id, { n, r }); if (ok && set.vibe) buzz(); }
  function up(id, p) { if (mode !== 'rec') return; const c = held.get(id); if (!c) return; held.delete(id); c.r.live = false; c.r.p = Math.max(c.r.p, p - 140); if (c.n) c.n.b = Math.max(c.n.a + .01, Tape.time(p)); }
  function finish() {
    if (mode !== 'rec') return; const t = Math.min(end(), Tape.time(performance.now())); mode = ''; cancelAnimationFrame(raf); Tape.stop(); awake(false);
    if (t > from) { keepUndo(); k = merged(t); k.rev++; k.passes = k.passes.concat({ from: +from.toFixed(3), to: +t.toFixed(3), at: new Date().toISOString() }).slice(-60); Take.save(s, k); }
    if (!k.to) return ready(); if (t >= end() - .1 && !packFor(s) && k.taps.length > 7) return build(); review(t >= end() - .1 ? 0 : Math.max(0, t));
  }

  // --- watching back ---
  const keepUndo = () => { undo.push(JSON.stringify(k)); if (undo.length > 40) undo.shift(); };
  function change(f) { keepUndo(); f(); k.taps.sort((p, q) => p.a - q.a); k.rev++; k.sent = false; Take.save(s, k); labels(); draw(); }
  function review(at) { mode = 'view'; pick = null; pos = at; show('tview'); el('vTitle').textContent = s.title; labels(); draw(); }
  function labels() {
    el('vRemove').disabled = !pick; el('vUndo').disabled = !undo.length; el('vCount').textContent = k.taps.length.toLocaleString() + (k.taps.length === 1 ? ' tap' : ' taps'); el('vPlay').setAttribute('aria-label', Tape.on ? 'Pause' : 'Play'); el('vPlay').innerHTML = Tape.on ? '<svg viewBox="0 0 24 24"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M7 4l13 8-13 8z"/></svg>';
    el('vSend').textContent = 'Build my levels'; el('vSend').disabled = k.taps.length < 8; el('vNote').textContent = k.to < end() - 3 ? `You've tapped up to ${clock(k.to)} of ${clock(end())}.` : 'Small timing slips are fine. They get lined up with the song.'; el('vTicks').setAttribute('aria-pressed', set.ticks !== false); el('vOver').textContent = 'Start over';
  }
  async function playBack() { await Sound.wake(); if (Sound.ctx.state !== 'running' || mode !== 'view') return; if (pos >= end() - .2) pos = 0; pick = null; next = k.taps.findIndex(n => n.a >= pos); if (next < 0) next = k.taps.length; Tape.play(buf, pos, shift, .75); awake(true); cancelAnimationFrame(raf); labels(); run(); }
  function halt() { if (Tape.on) { pos = Math.max(0, Math.min(end(), Tape.time(performance.now()))); Tape.stop(); awake(false); labels(); } cancelAnimationFrame(raf); draw(); }
  function run() {
    if (mode !== 'view' || !Tape.on) return; Sound.sync(); const t = Tape.time(performance.now()); if (t >= end()) { Tape.stop(); awake(false); pos = end(); labels(); return draw(); }
    pos = Math.max(pos, t); const ahead = t + Tape.lag + Tape.off + .18; while (next < k.taps.length && k.taps[next].a < ahead) { if (set.ticks !== false && k.taps[next].a >= t - .02) Tape.tick(k.taps[next].a); next++; } draw(); raf = requestAnimationFrame(run);
  }
  const wide = n => Math.max(9, n.b - n.a > .25 ? (n.b - n.a) * PX : 9);
  function draw() {
    if (mode !== 'view') return; const [g, w, h] = fit(el('vLine')), c = w / 2, X = t => c + (t - pos) * PX, a = pos - c / PX - 3, b = pos + c / PX;
    g.fillStyle = '#00000038'; const e = X(k.to), z = X(end()); if (z < w) g.fillRect(z, 0, w - z, h); if (e < Math.min(w, z)) { g.fillStyle = '#00000026'; g.fillRect(Math.max(0, e), 0, Math.min(w, z) - Math.max(0, e), h); }
    g.fillStyle = '#ffffff42'; for (let i = Math.max(0, Math.floor((pos - c / PX + shift) * 100)); i < (b + shift) * 100 && i < wave.length; i++) { const v = Math.max(2, wave[i] * h * .9); g.fillRect(X(i / 100 - shift), (h - v) / 2, 1.2, v); }
    for (const n of k.taps) { if (n.a < a && n.b < a) continue; if (n.a > b) break; const x = X(n.a), q = pos - n.a, hit = Tape.on && q >= 0 && q < .16; g.fillStyle = n === pick ? '#ffc52e' : hit ? '#ff3d8b' : '#fff'; const u = wide(n), H = h * (n === pick || hit ? .74 : .6); g.globalAlpha = u > 9 ? .8 : 1; g.beginPath(); g.roundRect(x - 4.5, (h - H) / 2, u, H, 4.5); g.fill(); g.globalAlpha = 1; }
    g.fillStyle = '#35dcff'; g.fillRect(c - 1, 0, 2, h);
    const [m, W, H] = fit(el('vMap')), cols = Math.floor(W / 3), cnt = new Uint16Array(cols + 1); for (const n of k.taps) cnt[Math.min(cols, Math.floor(n.a / end() * cols))]++; const top = Math.max(1, ...cnt); cnt.forEach((v, i) => { m.fillStyle = i / cols * end() <= pos ? '#fff' : '#ffffff70'; const y = v ? 4 + v / top * (H - 8) : 2; m.fillRect(i * 3, (H - y) / 2, 2, y); }); m.fillStyle = '#35dcff'; m.fillRect(Math.min(W - 2, pos / end() * W), 0, 2, H);
    el('vTime').textContent = `${clock(pos)} / ${clock(end())}`;
  }
  const seek = t => { const was = Tape.on; if (was) { Tape.stop(); } pos = Math.max(0, Math.min(end(), t)); pick = null; labels(); draw(); if (was) playBack(); };
  function choose(x) { const w = el('vLine').clientWidth, t = pos + (x - w / 2) / PX; let bst = null, bd = 24 / PX; for (const n of k.taps) { const far = n.b - n.a > .25 ? n.b : n.a, d = t < n.a ? n.a - t : t > far ? t - far : 0; if (d < bd) { bd = d; bst = n; } } pick = bst === pick ? null : bst; labels(); draw(); }
  function add() { const t = Tape.on ? Tape.time(performance.now()) : pos; if (t < 0 || t > end()) return; const n = { a: t, b: t + .05, x: -1 }; change(() => { k.taps.push(n); k.to = Math.max(k.to, t); }); if (Tape.on) { next = k.taps.findIndex(m => m.a > t + .2); if (next < 0) next = k.taps.length; } else { pick = n; Sound.ctx && Sound.ctx.state === 'running'; labels(); draw(); } }
  // Makes the three levels here on the phone. Inside Claude the taps are also kept in the game's own storage, so they can be worked on by hand.
  async function build() {
    halt(); Tape.stop(); mode = ''; const rev = k.rev, d = Take.doc(s, k, shift); if (window.claude && claude.use && !k.sent) Take.send(d).then(() => { if (k.rev === rev) { k.sent = true; Take.save(s, k); } }, e => console.warn('send', e && (e.code || e.message)));
    try { const r = await buildLevels(s, buf, k, shift), n = r.stats.filled; home(s); toast('Your levels are ready.' + (n ? ` ${n} obvious ${n === 1 ? 'hit' : 'hits'} you missed ${n === 1 ? 'was' : 'were'} filled in.` : '') + ' To change them, tap Tap along.'); } catch (e) { console.error(e); review(0); el('vNote').textContent = 'The levels couldn\u2019t be built. Your taps are safe on this phone. Try again.'; }
  }
  // For when there's no time to tap: the game guesses the notes by itself.
  async function guess() { try { s.map = await mapNotes(buf, p => busy(s.title, 'Guessing the notes', p)); await Store.save(plain(s)); home(s); } catch (e) { console.error(e); ready(); toast('That didn\u2019t work. Try again.'); } }
  function leave() { halt(); Tape.stop(); awake(false); mode = ''; home(s); }
  function bind() {
    const pad = el('tPad'), o = { passive: false }, each = f => e => { if (mode !== 'rec') return; e.preventDefault(); const p = stamp(e); for (const c of e.changedTouches) f(c, p); };
    pad.addEventListener('touchstart', each((c, p) => down(c.identifier, c.clientX, c.clientY, p)), o); pad.addEventListener('touchmove', e => e.preventDefault(), o); for (const n of ['touchend', 'touchcancel']) pad.addEventListener(n, each((c, p) => up(c.identifier, p)), o);
    pad.addEventListener('mousedown', e => down('m', e.clientX, e.clientY, stamp(e))); addEventListener('mouseup', e => up('m', stamp(e)));
    addEventListener('keydown', e => { if (mode === 'rec' && !e.repeat && /^[a-z ]$/i.test(e.key)) { e.preventDefault(); down('k' + e.key, innerWidth / 2, innerHeight / 2, stamp(e)); } }); addEventListener('keyup', e => up('k' + e.key, stamp(e)));
    el('tStart').onclick = () => record(0); el('tStop').onclick = finish; el('tBack').onclick = el('vBack').onclick = leave;
    el('vPlay').onclick = () => Tape.on ? halt() : playBack(); el('vRew').onclick = () => seek(pos - 5); el('vFwd').onclick = () => seek(pos + 5);
    el('vRemove').onclick = () => { if (!pick) return; const n = pick; pick = null; change(() => { k.taps = k.taps.filter(m => m !== n); }); };
    el('vAdd').addEventListener('pointerdown', e => { e.preventDefault(); add(); }); el('vAdd').addEventListener('click', e => { if (e.detail === 0) add(); });
    el('vUndo').onclick = () => { if (!undo.length) return; const r = k.rev; k = JSON.parse(undo.pop()); k.rev = r + 1; k.sent = false; pick = null; next = k.taps.findIndex(n => n.a >= pos + .2); if (next < 0) next = k.taps.length; Take.save(s, k); labels(); draw(); };
    el('vTicks').onclick = () => { set.ticks = set.ticks === false; keep(); labels(); }; el('vRetap').onclick = () => { halt(); record(pos >= end() - 1 ? 0 : pos); }; el('vSend').onclick = build; el('tGuess').onclick = guess;
    el('vOver').onclick = () => { halt(); if (el('vOver').textContent !== 'Start over') { keepUndo(); const r = k.rev; k = { ...Take.blank(), rev: r + 1 }; return record(0); } el('vOver').textContent = 'Erase it all?'; };
    const line = el('vLine'), map = el('vMap'); for (const c of [line, map]) c.addEventListener('touchstart', e => e.preventDefault(), o); line.addEventListener('pointerdown', e => { halt(); drag = { x: e.clientX, p: pos, far: false }; line.setPointerCapture(e.pointerId); });
    line.addEventListener('pointermove', e => { if (!drag) return; const d = e.clientX - drag.x; if (Math.abs(d) > 6) drag.far = true; if (drag.far) { pos = Math.max(0, Math.min(end(), drag.p - d / PX)); draw(); } });
    line.addEventListener('pointerup', e => { if (drag && !drag.far) choose(e.clientX - line.getBoundingClientRect().left); drag = null; }); line.addEventListener('pointercancel', () => { drag = null; });
    const go = e => { const r = map.getBoundingClientRect(); halt(); pos = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * end(); pick = null; labels(); draw(); }; map.addEventListener('pointerdown', e => { map.setPointerCapture(e.pointerId); go(e); }); map.addEventListener('pointermove', e => { if (e.buttons) go(e); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) { finish(); if (mode === 'view') halt(); } }); addEventListener('resize', draw);
  }
  return { open, bind, get state() { return { mode, pos, take: k, shift, pick, t: Tape.on ? Tape.time(performance.now()) : null }; } };
})();
