// Clock, judging and scoring.
'use strict';
const Sound = {
  ctx: null, base: 0, perf: 0,
  // Must be called from a tap the first time, or phones keep it silent.
  async wake() {
    if (navigator.audioSession) try { navigator.audioSession.type = 'playback'; } catch (e) {} // play even with the mute switch on
    if (!this.ctx) this.ctx = new (window.AudioContext || webkitAudioContext)({ latencyHint: 'interactive' });
    if (this.ctx.state !== 'running') await Promise.race([this.ctx.resume(), new Promise(r => setTimeout(r, 1500))]);
    this.base = this.ctx.currentTime; this.perf = performance.now(); return this.ctx;
  },
  // Audio time at a given performance.now(), smoothed because currentTime moves in small jumps.
  at(p) { return this.base + (p - this.perf) / 1000; },
  sync() { const p = performance.now(), raw = this.ctx.currentTime, est = this.at(p), d = raw - est; this.base = Math.abs(d) > 0.06 ? raw : est + d * 0.03; this.perf = p; return this.base; },
  lag() { return (this.ctx.outputLatency > 0 && this.ctx.outputLatency < 1) ? this.ctx.outputLatency : 0; },
};
const stamp = e => { const n = performance.now(); return e.timeStamp > 0 && n - e.timeStamp >= 0 && n - e.timeStamp < 200 ? e.timeStamp : n; };

const JUDGE = [
  { id: 'pp', name: 'Perfect+', w: .032, v: 1, c: '#1fbf6a' }, { id: 'p', name: 'Perfect', w: .062, v: .9, c: '#1fbf6a' },
  { id: 'g', name: 'Great', w: .100, v: .6, c: '#0a78d6' }, { id: 'o', name: 'OK', w: .140, v: .3, c: '#c25a00' }];
const STARS = [.25, .45, .62, .78, .90], LOOK = { hard: 1.15, extreme: .95, nightmare: .58 };

const Game = {
  live: false, auto: false,
  start(o) { // {buffer, map, diff, tapOnly, offset, speed, onEnd, onPause, onHud, buzz}
    Object.assign(this, o);
    this.notes = []; for (const n of o.map.charts[o.diff]) {
      if (n.k === 2 && o.tapOnly) { this.notes.push({ t: n.t, l: n.l, k: 0 }); if (o.diff !== 'hard') this.notes.push({ t: n.t, l: n.a, k: 0 }); } else this.notes.push({ ...n });
    }
    this.notes.sort((a, b) => a.t - b.t); this.spacing();
    // Four stage changes, each on the plain tap nearest to a fifth of the way through. That tap gets the logo tile.
    this.marks = []; if (!o.practice) for (let i = 1; i < 5; i++) { const w = this.buffer.duration * i / 5; let b = null; for (const n of this.notes) if (n.k === 0 && !n.star && (!b || Math.abs(n.t - w) < Math.abs(b.t - w))) b = n; if (b) { b.star = true; this.marks.push(b.t); } } this.marks.sort((a, b) => a - b);
    this.units = this.notes.reduce((s, n) => s + (n.k === 1 ? 2 : 1), 0) || 1;
    this.pts = 0; this.combo = 0; this.best = 0; this.counts = { pp: 0, p: 0, g: 0, o: 0, miss: 0 }; this.errs = []; this.touch = new Map(); this.down3 = [0, 0, 0]; this.first = 0; this.firstBeat = 0;
    this.look = LOOK[o.diff] / o.speed / (o.practice ? o.rate : 1); this.practice = !!o.practice; this.goal = undefined; this.live = true; this.over = false; this.pos = 0; Stage.clear();
    // A long quiet intro is skipped: start a few seconds before the first note.
    const f = this.notes[0] ? this.notes[0].t : 0; if (o.practice) this.goal = f - .2; this.play(f > 5 && !o.practice ? f - 3 : Math.min(0, f - 2.2)); this.onHud(this);
  },
  // How close the nearest neighbor in the same lane is, so the tiles can be sized to fit.
  spacing() { const last = [null, null, null]; for (const n of this.notes) { n.gap = 9; const p = last[n.l]; if (p) { const d = n.t - p.t - (p.d || 0); n.gap = Math.max(.05, d); p.gap = Math.min(p.gap, n.gap); } last[n.l] = n; }
    // near: how close together the hits are here, in any lane. The two halves of a true double share one moment, so they don't count. In a fast run, first and last note included, all tiles shrink alike.
    const T = []; for (const t of this.notes.map(n => n.t).sort((a, b) => a - b)) if (!T.length || t - T[T.length - 1] > .012) T.push(t);
    const gap = T.map((t, i) => Math.min(i ? t - T[i - 1] : 9, i + 1 < T.length ? T[i + 1] - t : 9)), run = gap.map((g, i) => { for (const s of [-1, 1]) for (let j = i; Math.abs(j + s - i) <= 4 && T[j + s] !== undefined && Math.abs(T[j + s] - T[j]) < .15; j += s) g = Math.min(g, gap[j + s]); return g; });
    let k = 0; for (const n of this.notes.slice().sort((a, b) => a.t - b.t)) { while (k + 1 < T.length && T[k + 1] <= n.t + .0001) k++; n.near = run[k]; } },
  play(from) {
    this.src = Sound.ctx.createBufferSource(); this.src.buffer = this.buffer; const gain = Sound.ctx.createGain(); this.meter = Sound.ctx.createAnalyser(); this.meter.fftSize = 512; this.wave = new Uint8Array(512); this.src.connect(gain).connect(Sound.ctx.destination); gain.connect(this.meter);
    const now = Sound.sync() + 0.12; if (from > 0) { gain.gain.setValueAtTime(0, now); gain.gain.linearRampToValueAtTime(1, now + 0.4); } this.lag = Sound.lag(); this.zero = now - from;
    if (from < 0) this.src.start(now - from, 0); else this.src.start(now, from);
    this.running = true; cancelAnimationFrame(this.raf); this.frame();
  },
  // What the player is hearing at this instant, in song seconds.
  time(p) { return Sound.at(p) - this.zero - this.lag - this.offset; },
  stop() { this.running = false; cancelAnimationFrame(this.raf); try { this.src.stop(); } catch (e) {} this.src && this.src.disconnect(); },
  pause() { if (!this.live || !this.running) return; this.pos = this.time(performance.now()); this.stop(); this.touch.clear(); this.down3 = [0, 0, 0]; for (const n of this.notes) if (n.on) this.finishHold(n, false); this.onPause(); },
  resume() { this.goal = this.pos; this.play(this.pos - 1.6); },
  quit() { this.stop(); this.live = false; },
  frame() {
    if (!this.running) return; Sound.sync(); const t = this.time(performance.now());
    if (this.auto) this.robot(t);
    for (let i = this.first; i < this.notes.length && this.notes[i].t < t + .2; i++) {
      const n = this.notes[i];
      if (n.on && t >= n.t + n.d - .02) this.finishHold(n, true);
      else if (!n.done && t > n.t + (n.k === 2 && n.from ? .28 : JUDGE[3].w)) this.miss(n);
      if (this.over) return;
    }
    while (this.first < this.notes.length && this.notes[this.first].done && !this.notes[this.first].on && this.notes[this.first].t + (this.notes[this.first].d || 0) < t) this.first++;
    const beats = this.map.beats; while (this.firstBeat < beats.length && beats[this.firstBeat] < t - .5) this.firstBeat++;
    const back = this.goal !== undefined && t < this.goal ? Math.ceil((this.goal - t) / .55) : 0; if (!back) this.goal = undefined;
    this.meter.getByteTimeDomainData(this.wave); const part = Math.max(0, Math.min(1, t / this.buffer.duration));
    Stage.draw({ t, wave: this.wave, marks: this.marks, look: this.look, notes: this.notes, first: this.first, beats, firstBeat: this.firstBeat, down: this.map.down, down3: this.down3, combo: this.combo, diff: this.diff, count: back });
    this.onTick && this.onTick(part, t);
    const last = this.notes[this.notes.length - 1];
    if (t > this.buffer.duration + .3 || (last && t > last.t + (last.d || 0) + (this.practice ? .7 : 2.5)) || !last) return this.end();
    this.raf = requestAnimationFrame(() => this.frame());
  },
  press(id, x, y, p, lane) {
    if (!this.running) return; const t = this.time(p), l = lane ?? Stage.laneAt(x); this.touch.set(id, { l, x, y, p }); this.down3[l]++; Stage.press(l);
    let n = null; for (let i = this.first; i < this.notes.length && this.notes[i].t < t + JUDGE[3].w; i++) { const c = this.notes[i]; if (c.l === l && !c.done && !c.from && t - c.t < JUDGE[3].w) { n = c; break; } }
    if (!n) return; const e = t - n.t;
    if (n.k === 2) { n.from = id; n.err = e; this.touch.get(id).n = n; return; }
    this.score(n, e); if (n.k === 1 && !this.over) { n.on = true; this.touch.get(id).n = n; }
  },
  move(id, x, y) {
    const c = this.touch.get(id); if (!c || !c.n || c.n.k !== 2 || c.n.done) return; const dx = x - c.x, dy = y - c.y, n = c.n; if (Math.hypot(dx, dy) < 22) return;
    const along = { l: -dx, r: dx, u: -dy, d: dy }[n.x], across = Math.abs(n.x === 'l' || n.x === 'r' ? dy : dx);
    // Generous angle: anything within about 65 degrees of the arrow counts. Timing is taken from the touch, not the end of the swipe.
    if (along > 0 && across < along * 2.1) this.score(n, n.err); else if (Math.hypot(dx, dy) > 60) this.miss(n);
  },
  release(id) {
    const c = this.touch.get(id); if (!c) return; this.touch.delete(id); this.down3[c.l] = Math.max(0, this.down3[c.l] - 1); const n = c.n; if (!n) return;
    if (n.k === 1 && n.on) this.finishHold(n, this.time(performance.now()) > n.t + n.d - .16); else if (n.k === 2 && !n.done) this.miss(n);
  },
  score(n, e) {
    const a = Math.abs(e), j = JUDGE.find(j => a <= j.w) || JUDGE[3]; n.done = true; this.counts[j.id]++; this.pts += j.v; this.combo++; this.best = Math.max(this.best, this.combo); if ([10, 25, 50].includes(this.combo) || (this.combo && this.combo % 100 === 0)) Stage.streak(this.combo);
    this.errs.push(e); Stage.hit(n.l, j.c, n.star, n.k === 2 ? n.x : null); Stage.say(j.name, j.c); this.buzz && this.buzz(); this.onHud(this);
  },
  finishHold(n, ok) { n.on = false; const now = this.time(performance.now()); this.pts += ok ? 1 : Math.max(0, Math.min(1, (now - n.t) / n.d)) * .6; if (ok) { this.combo++; this.best = Math.max(this.best, this.combo); Stage.hit(n.l, '#0a78d6'); } else if (this.running) { this.combo = 0; Stage.say('Let go early', '#c25a00'); } this.onHud(this); },
  miss(n) { n.done = true; n.lost = true; this.counts.miss++; Stage.miss(n.l); this.combo = 0; Stage.say('Miss', '#d42a3c'); this.onHud(this); },
  end() { this.over = true; this.stop(); this.live = false; const s = this.errs.slice().sort((a, b) => a - b); this.onEnd({ score: this.total(), counts: this.counts, combo: this.best, all: this.counts.miss === 0, stars: this.stars(), late: s.length > 15 ? s[s.length >> 1] : 0 }); },
  total() { return Math.round(100000 * this.pts / this.units); },
  stars() { const f = this.pts / this.units; return STARS.filter(x => f >= x).length; },
  robot(t) { for (const n of this.notes) if (!n.done && !n.from && t >= n.t - .004) { const id = 'r' + n.t + n.l, p = performance.now(); this.press(id, 100, 100, p, n.l); if (n.k === 2) this.move(id, 100 + ({ l: -40, r: 40 }[n.x] || 0), 100 + ({ u: -40, d: 40 }[n.x] || 0)); if (n.k !== 1) this.release(id); else setTimeout(() => this.release(id), n.d * 1000 + 40); } },
};

(() => {
  const cv = document.getElementById('stage'), opt = { passive: false }, keys = { a: 0, s: 1, d: 2, j: 0, k: 1, l: 2 }, arrows = { ArrowLeft: 'l', ArrowRight: 'r', ArrowUp: 'u', ArrowDown: 'd' };
  const tk = document.getElementById('ticks'); // a switch only ticks if its own touch isn't cancelled
  const each = f => e => { if (!Game.live) return; if (e.currentTarget === cv) e.preventDefault(); const p = stamp(e); for (const c of e.changedTouches) f(c, p); };
  for (const el of [cv, tk]) el.addEventListener('touchstart', each((c, p) => Game.press(c.identifier, c.clientX, c.clientY, p)), opt);
  for (const el of [cv, tk]) el.addEventListener('touchmove', each(c => Game.move(c.identifier, c.clientX, c.clientY)), opt);
  for (const n of ['touchend', 'touchcancel']) for (const el of [cv, tk]) el.addEventListener(n, each(c => Game.release(c.identifier)), opt);
  // Mouse and keyboard, for playing on a computer.
  cv.addEventListener('mousedown', e => Game.live && Game.press('m', e.clientX, e.clientY, stamp(e))); addEventListener('mousemove', e => Game.live && e.buttons && Game.move('m', e.clientX, e.clientY)); addEventListener('mouseup', () => Game.live && Game.release('m'));
  addEventListener('keydown', e => { if (!Game.live || e.repeat) return; const l = keys[e.key.toLowerCase()]; if (l !== undefined) Game.press('k' + e.key.toLowerCase(), 0, 0, stamp(e), l);
    const a = arrows[e.key]; if (a) { e.preventDefault(); for (const [id, c] of Game.touch) if (c.n && c.n.k === 2) Game.move(id, c.x + ({ l: -40, r: 40 }[a] || 0), c.y + ({ u: -40, d: 40 }[a] || 0)); } });
  addEventListener('keyup', e => Game.live && Game.release('k' + e.key.toLowerCase()));
})();
