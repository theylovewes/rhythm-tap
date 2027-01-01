// Draws the playfield: three silver lanes leaning away toward the circle, black tiles riding down them, and the light show around them.
'use strict';
const Stage = (() => {
  const cv = document.getElementById('stage'), discEl = document.getElementById('disc'), g = cv.getContext('2d', { alpha: false }), calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
  // Streak levels: the multiplier look, its color, and the streak that reaches it.
  const LEVEL = [[0, '#ffffff'], [10, '#5fc92e'], [25, '#e8a400'], [50, '#9b3dff'], [100, '#d13dff']];
  let W, H, D, x0, lw, F, hy, nh, top, disc, SIZES, tiles = {}, backs = {}, accent = ['#e0201c', '#ff5a3c'], word = null, streak = null, rise = -1e9, hot = 0, last = 0, intro = 0;
  const bursts = [], bad = [], rings = [], sweeps = [], stars = [], DIR = { u: [0, -1], d: [0, 1], l: [-1, 0], r: [1, 0] }, flash = [0, 0, 0], clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const path = (k, x, y, w, h, r) => { k.beginPath(); k.roundRect ? k.roundRect(x, y, w, h, r) : k.rect(x, y, w, h); };
  // The lanes lean back: everything has a scale, 1 on the line and smaller toward the circle. Time runs evenly along the leaning surface.
  const Z = .29, sAt = y => 1 - (hy - y) / K, yAt = u => hy - (1 - 1 / (1 + Z * Math.max(-.6, u))) * K, X = (f, y) => W / 2 + (f - 1.5) * lw * sAt(y); let K = 1;
  // A slab of lane between two heights; f0 and f1 are lane numbers, 0 = left edge, 3 = right edge.
  function slab(k, f0, f1, y0, y1, r = 0) { const p = [[X(f0, y0), y0], [X(f1, y0), y0], [X(f1, y1), y1], [X(f0, y1), y1]]; k.beginPath(); if (!r) p.forEach((q, i) => i ? k.lineTo(...q) : k.moveTo(...q)); else { k.moveTo((p[0][0] + p[1][0]) / 2, y0); for (let i = 1; i < 5; i++) k.arcTo(...p[i % 4], ...p[(i + 1) % 4], r); } k.closePath(); }
  // Stamps a tile picture onto the leaning lane, slanted along it.
  function stamp(img, l, y, h) { const s = sAt(y), a = y - h * s * s / 2, H2 = (h + 8) * s * s, xa = X(l + GAP, a), xb = X(l + GAP, a + H2); g.save(); g.transform(1, 0, (xb - xa) / H2, 1, xa, a); g.drawImage(img, 0, 0, (1 - 2 * GAP) * lw * sAt(a + H2 / 2), H2); g.restore(); }
  const GAP = .022, font = px => `400 ${Math.round(px)}px "Lexend Exa",Rubik`;
  function arrow(k, x, y, s, dir) { k.save(); k.translate(x, y); k.rotate({ u: 0, r: Math.PI / 2, d: Math.PI, l: -Math.PI / 2 }[dir]); k.lineWidth = s * .36; k.lineJoin = 'miter'; k.beginPath(); k.moveTo(0, s); k.lineTo(0, -s * .7); k.moveTo(-s * .82, -s * .06); k.lineTo(0, -s * .8); k.lineTo(s * .82, -s * .06); k.stroke(); k.restore(); }
  // Tiles are painted once and stamped, because glows are slow to draw every frame on a phone.
  function tile(kind, nh) {
    const c = document.createElement('canvas'), k = c.getContext('2d'), r = Math.min(11, nh * .1), lip = Math.max(5, nh * .055), star = kind === 'star'; c.width = Math.ceil(lw * D); c.height = Math.ceil((nh + 8) * D); k.scale(D, D);
    k.fillStyle = '#0000003d'; path(k, 1, 5, lw - 2, nh, r); k.fill(); k.fillStyle = star ? accent[0] : '#020305'; path(k, 0, 0, lw, nh, r); k.fill();
    const edge = k.createLinearGradient(0, 0, 0, nh); edge.addColorStop(0, '#3a4149'); edge.addColorStop(.12, '#15191f'); edge.addColorStop(.86, '#15191f'); edge.addColorStop(1, '#5b6570'); k.fillStyle = star ? accent[1] : edge; path(k, 1, 1, lw - 2, nh - lip, r); k.fill();
    k.fillStyle = '#11151b'; path(k, star ? 6 : 3.5, star ? 6 : 3, lw - (star ? 12 : 7), nh - lip - (star ? 12 : 6), r - 2); k.fill();
    // Glints on the bottom corners
    k.fillStyle = '#fff'; k.shadowColor = '#fff'; k.shadowBlur = 5 * D; for (const x of [r * .75, lw - r * .75]) { k.beginPath(); k.arc(x, nh - lip - r * .35, 1.6, 0, 7); k.fill(); }
    const cy = (nh - lip) / 2 + 1; k.fillStyle = k.strokeStyle = '#fff'; k.shadowColor = kind === 'hold' ? '#35dcff' : accent[1]; k.shadowBlur = 7 * D;
    if (star) { k.beginPath(); k.arc(lw / 2, cy, Math.min(lw * .33, nh * .36), 0, 7); k.fill(); k.shadowBlur = 0; k.fillStyle = '#11151b'; k.textAlign = 'center'; k.font = `800 ${Math.min(lw * .15, nh * .17)}px Rubik`; k.fillText('RHYTHM', lw / 2, cy - 1); k.fillText('TAP', lw / 2, cy + Math.min(lw * .14, nh * .16)); }
    else if ('lrud'.includes(kind)) { k.shadowBlur = 0; arrow(k, lw / 2, cy, Math.min(nh * .27, lw * .29), kind); } else k.fillRect(lw * .19, cy - 4, lw * .62, 8);
    return c;
  }
  function size() {
    D = Math.min(devicePixelRatio || 1, 2.5); W = innerWidth; H = innerHeight; cv.width = W * D; cv.height = H * D;
    F = Math.min(W * .885, H * .5); x0 = (W - F) / 2; lw = F / 3; hy = H * .775; nh = Math.min(H * .186, lw * 1.36);
    discEl.style.transform = ''; const b = discEl.getBoundingClientRect(); disc = b.width ? { x: b.left + b.width / 2, y: b.top + b.height / 2, r: b.width / 2 } : { x: W / 2, y: H * .125, r: H * .1 }; top = disc.y + disc.r * .95; K = (hy - top) / (1 - 1 / (1 + Z)); build();
  }
  function build() { SIZES = [1, .8, .62, .48, .38, .3].map(v => nh * v); tiles = {}; for (const k of ['tap', 'hold', 'star', 'l', 'r', 'u', 'd']) tiles[k] = SIZES.map(h => tile(k, h)); backs = { cool: back(false), hot: back(true) }; }
  // Two backdrops: silver, and the song's own color once the streak is burning.
  function back(on) {
    const c = document.createElement('canvas'), k = c.getContext('2d'); c.width = cv.width; c.height = cv.height; k.scale(D, D);
    const v = k.createLinearGradient(0, 0, 0, H); if (on) { v.addColorStop(0, accent[1]); v.addColorStop(.3, accent[0]); v.addColorStop(1, '#2a0a12'); } else { v.addColorStop(0, '#a3a8b2'); v.addColorStop(.35, '#8b909b'); v.addColorStop(1, '#3f434d'); } k.fillStyle = v; k.fillRect(0, 0, W, H);
    // Faint cloudy facets in the sky
    for (const [a, b, c, d, w] of [[-.1, .02, .5, .3, .2], [.3, -.05, 1.1, .2, .16], [.62, .02, 1.15, .5, .22], [-.15, .28, .25, .6, .2], [.05, -.1, .9, .42, .1]]) { const f = k.createLinearGradient(a * W, b * H, (a + w) * W, (b + w) * H); f.addColorStop(0, '#ffffff00'); f.addColorStop(.5, on ? '#ffd0b822' : '#ffffff1f'); f.addColorStop(1, '#ffffff00'); k.fillStyle = f; k.beginPath(); k.moveTo(a * W, b * H); k.lineTo(c * W, d * H); k.lineTo((c - w) * W, (d + w) * H); k.lineTo((a - w) * W, (b + w) * H); k.fill(); }
    // Soft light behind the lanes
    const y1 = disc.y + disc.r * .92, sh = H * .09; const m = k.createLinearGradient(0, y1, 0, H); m.addColorStop(0, '#d9dbe200'); m.addColorStop(.06, '#d6d8e0d0'); m.addColorStop(.12, '#d9dae3'); m.addColorStop(.55, '#c9cad5'); m.addColorStop(.8, '#8d8f9b'); m.addColorStop(1, '#5d606b');
    // The lanes, with rounded shoulders where they come out from under the circle.
    const lanes = () => { k.beginPath(); k.moveTo(X(0, H), H); k.lineTo(X(0, y1 + sh), y1 + sh); k.quadraticCurveTo(X(0, y1 + sh * .25), y1 + sh * .25, X(.13, y1), y1); k.lineTo(X(2.87, y1), y1); k.quadraticCurveTo(X(3, y1 + sh * .25), y1 + sh * .25, X(3, y1 + sh), y1 + sh); k.lineTo(X(3, H), H); k.closePath(); };
    k.save(); k.shadowColor = '#00000070'; k.shadowBlur = 16 * D; k.fillStyle = m; lanes(); k.fill(); k.restore(); k.save(); lanes(); k.clip();
    for (const l of [0, 1, 2]) { for (const [f, w, c] of [[l + .012, .05, '#ffffff'], [l + .93, .06, '#30333d']]) { k.fillStyle = c; k.globalAlpha = .16; slab(k, f, f + w, y1 + sh * .4, H); k.fill(); } } k.globalAlpha = 1;
    for (const l of [1, 2]) { const s = k.createLinearGradient(0, y1, 0, y1 + sh); s.addColorStop(0, '#1b1d2400'); s.addColorStop(1, '#1b1d24'); k.fillStyle = s; slab(k, l - .011, l + .011, y1, H); k.fill(); } k.restore();
    // The landing zone: a clear frame the size of a tile around a bright bar.
    k.fillStyle = '#3f424d2b'; slab(k, -.03, 3.03, hy - nh * .53, hy + nh * .56, 9); k.fill(); k.strokeStyle = '#3f424d99'; k.lineWidth = 1.6; k.stroke();
    const z = k.createLinearGradient(0, hy - nh * .36, 0, hy + nh * .34); z.addColorStop(0, on ? accent[0] : '#faf9ff'); z.addColorStop(1, on ? accent[0] : '#dddaf2'); k.globalAlpha = on ? .88 : 1; k.fillStyle = z; slab(k, .02, 2.98, hy - nh * .36, hy + nh * .34, 4); k.fill(); k.globalAlpha = 1;
    k.fillStyle = on ? '#ffffff66' : '#8d8fa588'; k.textAlign = 'center'; k.font = font(H * .014); if ('letterSpacing' in k) k.letterSpacing = '5px'; k.fillText('PERFECT', W / 2, hy + H * .005); k.fillRect(W / 2 - lw * .62, hy - H * .014, lw * 1.24, 1); k.fillRect(W / 2 - lw * .62, hy + H * .013, lw * 1.24, 1); return c;
  }
  // Everything outside the lanes, so big shapes can pass behind them.
  function behind() { const y1 = disc.y + disc.r * .92, sh = H * .09; g.beginPath(); g.rect(0, 0, W, H); g.moveTo(X(0, H), H); g.lineTo(X(0, y1 + sh), y1 + sh); g.quadraticCurveTo(X(0, y1 + sh * .25), y1 + sh * .25, X(.13, y1), y1); g.lineTo(X(2.87, y1), y1); g.quadraticCurveTo(X(3, y1 + sh * .25), y1 + sh * .25, X(3, y1 + sh), y1 + sh); g.lineTo(X(3, H), H); g.closePath(); g.clip('evenodd'); }
  // A swipe sends three huge arrowheads across the whole screen in its own direction.
  function sweep(now) {
    if (!sweeps.length) return; g.save(); behind(); g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#fff'; g.lineWidth = W * .11;
    for (let k = sweeps.length - 1; k >= 0; k--) { const s = sweeps[k], p = (now - s.at) / 400; if (p >= 1) { sweeps.splice(k, 1); continue; } const [dx, dy] = DIR[s.x], side = !!dx, L = side ? W : H, far = W * .5, c0 = side ? H * .3 : W / 2;
      [[.2, .32], [0, .95], [-.24, .4]].forEach(([lead, a]) => { const at = (.02 + 1.4 * p + lead) * L, tip = dx + dy > 0 ? at : L - at, back = tip - (dx + dy) * far; g.globalAlpha = a * Math.min(1, 2.2 * (1 - p)); g.beginPath(); if (side) { g.moveTo(back, c0 - far); g.lineTo(tip, c0); g.lineTo(back, c0 + far); } else { g.moveTo(c0 - far, back); g.lineTo(c0, tip); g.lineTo(c0 + far, back); } g.stroke(); }); }
    g.restore();
  }
  // A star hit: a dark ring closes in on the circle, the sky flashes white, and a bubble opens where the tile was.
  function starFx(now) {
    for (let k = stars.length - 1; k >= 0; k--) { const s = stars[k], q = now - s.at; if (q > 800) { stars.splice(k, 1); continue; } g.save(); behind();
      if (q < 300) { const p = q / 300; g.globalAlpha = .85; g.strokeStyle = '#14060a'; g.lineWidth = 3; g.beginPath(); g.arc(disc.x, disc.y, disc.r * (1.1 + 2.6 * (1 - p) ** 1.6), 0, 7); g.stroke(); } else { const p = (q - 300) / 500; g.globalAlpha = .92 * (1 - p) * Math.min(1, p * 8); const f = g.createLinearGradient(0, 0, 0, H); f.addColorStop(0, '#fff'); f.addColorStop(.55, '#fff'); f.addColorStop(1, '#ffffff00'); g.fillStyle = f; g.fillRect(0, 0, W, H); } g.restore(); }
  }
  function bubbles(now) {
    for (const s of stars) { const p = (now - s.at - 60) / 640; if (p <= 0 || p >= 1) continue; const x = X(s.l + .5, hy), r = lw * (.2 + 1.35 * (1 - (1 - p) ** 2)), f = g.createRadialGradient(x, hy, r * .62, x, hy, r); f.addColorStop(0, '#ffffff14'); f.addColorStop(.3, '#ffffff66'); f.addColorStop(.85, '#ffffffd0'); f.addColorStop(1, '#ffffff'); g.globalAlpha = Math.min(1, 1.9 * (1 - p)); g.fillStyle = f; g.beginPath(); g.arc(x, hy, r, 0, 7); g.arc(x, hy, r * .74, 0, 7, true); g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 1.4; g.beginPath(); g.arc(x, hy, r * .66, 0, 7); g.stroke(); g.fillStyle = '#ffd9a0'; g.beginPath(); g.arc(x, hy, 2.5, 0, 7); g.fill(); g.globalAlpha = 1; }
  }
  const level = n => { let i = 0; while (i < 4 && n >= LEVEL[i + 1][0]) i++; return i; };
  // The wave line beside the circle: a bump runs in from the edges on every beat.
  function wave(loud, since, color) {
    g.fillStyle = color; const span = W / 2 - disc.r, p = since / .28;
    for (let x = 4; x < span; x += 3.2) { const d = (x / span) - (1 - p), h = 1.5 + loud * (5 + 30 * Math.exp(-d * d * 26) * Math.max(0, 1.25 - p * .5)); g.fillRect(disc.x + disc.r + x, disc.y - h / 2, 1.8, h); g.fillRect(disc.x - disc.r - x, disc.y - h / 2, 1.8, h); }
  }
  function ringOut(r, a, w, color) { g.globalAlpha = a; g.strokeStyle = color; g.lineWidth = w; g.beginPath(); g.arc(disc.x, disc.y, r, 0, 7); g.stroke(); g.globalAlpha = 1; }
  function draw(st) {
    const { t, look, notes, first, beats, down, down3 } = st, now = performance.now(), Y = s => yAt((s - t) / look), lv = level(st.combo), dt = Math.min(.05, (now - last) / 1000); last = now;
    hot = clamp(hot + (lv >= 3 ? dt * 3.5 : -dt * 5), 0, 1);
    let bt = -9, bi = 0; for (let i = Math.max(0, st.firstBeat - 1); i < beats.length && beats[i] <= t; i++) { bt = beats[i]; bi = i; } const since = t - bt;
    let loud = 0; if (st.wave) for (let i = 0; i < st.wave.length; i += 8) loud = Math.max(loud, Math.abs(st.wave[i] - 128) / 100); loud = Math.min(1, loud);
    g.setTransform(1, 0, 0, 1, 0, 0); if (hot < 1) g.drawImage(backs.cool, 0, 0); if (hot > 0) { g.globalAlpha = hot; g.drawImage(backs.hot, 0, 0); g.globalAlpha = 1; } g.setTransform(D, 0, 0, D, 0, 0);
    if (!calm) { sweep(now); starFx(now); }
    const line = hot > .5 ? '#ffffffdd' : accent[0];
    if (lv === 2 || (lv > 2 && !calm)) { const a = (lv === 2 ? .45 : .3) * Math.exp(-since * 3) * loud, r = g.createRadialGradient(disc.x, disc.y, disc.r * .8, disc.x, disc.y, disc.r * 2.4); r.addColorStop(0, lv === 2 ? accent[1] : '#ffffff'); r.addColorStop(1, '#ffffff00'); g.globalAlpha = a; g.fillStyle = r; g.fillRect(0, 0, W, disc.y + disc.r * 1.1); g.globalAlpha = 1; }
    wave(loud, since, line);
    if (!calm) { if (lv >= 3 && draw.beat !== bi && since < .1) rings.push(now); draw.beat = bi; for (let k = rings.length - 1; k >= 0; k--) { const p = (now - rings[k]) / 700; if (p >= 1) rings.splice(k, 1); else ringOut(disc.r * (1 + p * 1.5), .55 * (1 - p), 2.5, '#fff'); } discEl.style.setProperty('--in', (6 * (1 - Math.exp(-since * 9) * Math.min(1, loud * 1.4))).toFixed(2) + '%'); discEl.style.transform = `translateX(-50%) scale(${(1 + .13 * loud * Math.exp(-since * 7)).toFixed(3)})`; }
    // Light strips up both sides, from the second streak level on.
    if (lv) { g.globalAlpha = lv === 1 ? .4 : 1; g.fillStyle = line; const n = st.wave ? st.wave.length : 1; for (let i = 0, y = disc.y + disc.r * 1.15; y < H; i++) { const s = sAt(y), w = 4 * s + (st.wave ? Math.min(1, Math.abs(st.wave[i * 5 % n] - 128) / 90) : 0) * lw * .1; g.fillRect(X(-.045, y) - w, y, w, 2.6 * s); g.fillRect(X(3.045, y), y, w, 2.6 * s); y += 5.6 * s * s; } g.globalAlpha = 1; }
    for (let i = st.firstBeat; i < beats.length && beats[i] < t + look; i++) if ((i - down + 4) % 4 === 0) { const y = Y(beats[i]); if (y > disc.y + disc.r) { g.fillStyle = '#20232b26'; slab(g, 0, 3, y - .75, y + .75); g.fill(); } }
    // A pressed lane greys, a hit lane goes green: solid under the line, fading upward.
    for (let l = 0; l < 3; l++) if (down3[l]) { g.fillStyle = '#ffffff30'; slab(g, l + .012, l + .988, hy - nh / 2, H); g.fill(); }
    for (let k = bad.length - 1; k >= 0; k--) { const p = (now - bad[k].at) / 300; if (p >= 1) { bad.splice(k, 1); continue; } g.globalAlpha = .45 * (1 - p); g.fillStyle = '#d3202f'; slab(g, bad[k].l + .012, bad[k].l + .988, hy - nh / 2, H); g.fill(); g.globalAlpha = 1; }
    for (let k = bursts.length - 1; k >= 0; k--) { const b = bursts[k], p = b.hold ? 0 : (now - b.at) / 460; if (p >= 1) { bursts.splice(k, 1); continue; } const q = 1 - p; slab(g, b.l + .012, b.l + .988, hy + nh * .4, H); g.globalAlpha = q * .5; g.fillStyle = '#0a0c10'; g.fill(); g.globalAlpha = q * .9; g.fillStyle = b.c; g.fill(); }
    for (const b of bursts) { const p = (now - b.at) / 460, yt = hy - nh * 2.7, u = g.createLinearGradient(0, hy - nh / 2, 0, yt); u.addColorStop(0, b.c); u.addColorStop(1, b.c + '00'); g.globalAlpha = (1 - p) * .85; g.fillStyle = u; slab(g, b.l + .012, b.l + .988, yt, hy - nh * .4); g.fill(); g.globalAlpha = Math.min(1, 1.5 * (1 - p)); g.fillStyle = '#fff'; slab(g, b.l + .02, b.l + .98, hy - nh * .5, hy + nh * .52, 9); g.fill(); g.strokeStyle = b.c; g.lineWidth = 2; g.stroke(); g.globalAlpha = 1; }
    // The arrow of a swiped tile turns dark and shoots off the way it pointed.
    for (const b of bursts) if (b.x) { const p = (now - b.at) / 190; if (p < 1) { const [dx, dy] = DIR[b.x], q = p * p * .5 + p * .5, y = hy + dy * q * nh * 1.7; g.save(); slab(g, dx ? -.05 : b.l, dx ? 3.05 : b.l + 1, disc.y + disc.r, H); g.clip(); g.globalAlpha = 1 - p * .75; g.strokeStyle = '#04150b'; arrow(g, X(b.l + .5, y) + dx * q * lw * 2.2, y, Math.min(nh * .27, lw * .29) * sAt(y), b.x); g.restore(); } }
    // A new stage is a dark band that rides down the lanes.
    st.marks.forEach((m, i) => { const y = Y(m + .06); if (y > disc.y + disc.r && y < H + 20) { const h = H * .026 * sAt(y) ** 2; g.fillStyle = '#14161c'; slab(g, -.03, 3.03, y - h / 2, y + h / 2); g.fill(); g.fillStyle = '#fff'; g.textAlign = 'center'; g.font = font(h * .62); g.fillText('STAGE ' + (i + 2), W / 2, y + h * .23); } });
    g.save(); g.beginPath(); g.rect(0, disc.y + disc.r * .94, W, H); g.clip();
    let end = first; while (end < notes.length && notes[end].t < t + look * 1.35) end++;
    for (let j = end - 1; j >= first; j--) {
      const n = notes[j]; if (n.done && !(n.k === 1 && n.on) && !n.lost) continue; const y = n.on ? hy : Y(n.t); if (y > H + nh * .8 && (n.k !== 1 || Y(n.t + n.d) > H)) continue;
      // Tiles come out of the haze under the circle.
      const a = n.lost ? .3 : clamp((y + nh * .36 - disc.y - disc.r) / (H * .06), 0, 1); if (!a) continue; g.globalAlpha = a;
      if (n.k === 1) { const y1 = Math.max(disc.y + disc.r * .95, Y(n.t + n.d)); if (y1 < y) { g.fillStyle = n.on ? '#0f3d47' : '#11151b'; slab(g, n.l + .05, n.l + .95, y1, y, 7); g.fill(); g.fillStyle = n.on ? '#7df3ff' : '#35dcff'; const m = n.on ? .06 : .025; slab(g, n.l + .5 - m, n.l + .5 + m, Math.min(y, y1 + 9), y); g.fill(); g.fillStyle = '#e8fdff'; slab(g, n.l + .28, n.l + .72, y1 + 4, y1 + 8); g.fill(); } }
      // Full-size tiles, shrinking only where the next one in the same lane is too close to fit.
      // Hits that come close together, in any lane, get small tiles that don't stand side by side, so it shows which one comes first.
      const px = Z * K / look, nr = n.near ?? 9, room = Math.min(n.gap * px - 3, nr * px * (1 + .8 * clamp((nr - .1) / .08, 0, 1))); let z = 0; while (z < SIZES.length - 1 && SIZES[z] > room) z++; const th = SIZES[z];
      stamp(tiles[n.star ? 'star' : n.k === 2 ? n.x : n.k === 1 ? 'hold' : 'tap'][z], n.l, y, th); g.globalAlpha = 1;
    }
    g.restore();
    bubbles(now);
    g.textAlign = 'center';
    if (word) { const p = (now - word.at) / 620, y = disc.y + disc.r + H * .042; if (p < 1) { const a = Math.min(1, 2.2 - 2.2 * p), fl = word.c === '#1fbf6a' ? '#3fe6cf' : word.c, px = Math.min(H * .036, W * .072);
      // Light flares shoot in from both edges on the line of the word.
      g.globalAlpha = a * .95; const f = g.createLinearGradient(0, 0, W, 0); f.addColorStop(0, '#ffffff'); f.addColorStop(.08, fl); f.addColorStop(.3, fl + '55'); f.addColorStop(.5, fl + '22'); f.addColorStop(.7, fl + '55'); f.addColorStop(.92, fl); f.addColorStop(1, '#ffffff'); g.fillStyle = f; const ly = y - px * .36; g.fillRect(0, ly - 1, W, 2); for (const s of [0, 1]) { g.save(); g.translate(s * W, ly); g.scale(1, .16); const r = g.createRadialGradient(0, 0, 0, 0, 0, W * .3); r.addColorStop(0, '#ffffff'); r.addColorStop(.25, fl + 'cc'); r.addColorStop(1, fl + '00'); g.fillStyle = r; g.fillRect(-W * .3, -W * .3, W * .6, W * .6); g.restore(); }
      const plus = word.s.endsWith('+'), s = word.s.replace('+', '').toUpperCase(); g.font = font(px); g.globalAlpha = a * .92; g.fillStyle = word.c; g.fillText(s, W / 2, y); if (plus) { const w = g.measureText(s).width / 2; g.font = font(px * .8); g.fillText('+', W / 2 + w + px * .38, y - px * .42); } g.globalAlpha = 1; } }
    if (streak) { const p = (now - streak.at) / 1200; if (p >= 1) streak = null; else { g.globalAlpha = Math.min(1, 3 - 3 * p); g.fillStyle = streak.c; g.font = font(Math.min(H * .026, W * .05)); g.fillText(streak.n + ' STREAK', W / 2, disc.y + disc.r + H * .076); g.globalAlpha = 1; } }
    if (st.count) { g.fillStyle = accent[0]; g.font = `800 ${Math.round(H * .13)}px Rubik`; g.fillText(st.count, W / 2, H * .56); }
    const u = (now - rise) / 700; if (u < 1) shade(hy - nh * .75 - u * hy * 1.2);
  }
  // Darkness over everything above y, with a soft edge.
  function shade(y) { const s = g.createLinearGradient(0, y - 30, 0, y + 30); s.addColorStop(0, '#15161dcc'); s.addColorStop(1, '#15161d00'); g.fillStyle = s; g.fillRect(0, 0, W, y + 30); }
  // The opening: the circle flies up from the middle, the white cover pulls away, light rings run down the lanes, then "tap to start".
  function open(start) {
    size(); const me = ++intro, t0 = performance.now(), y0 = H * .46 - disc.y; let ready = false, gone = false; Stage.ready = false;
    const go = e => { if (!ready || gone || me !== intro) return; if (e.type === 'keydown' && !['Enter', ' '].includes(e.key)) return; if (e.cancelable) e.preventDefault(); gone = true; off(); Stage.ready = false; rise = performance.now(); flash[0] = 0; for (const l of [0, 2]) bursts.push({ l, c: '#22c55e', glow: '#22c55e', at: rise }); start(); };
    const off = () => { cv.removeEventListener('touchend', go); cv.removeEventListener('click', go); removeEventListener('keydown', go); }; cv.addEventListener('touchend', go); cv.addEventListener('click', go); addEventListener('keydown', go);
    Stage.cancel = () => { if (me === intro) { intro++; off(); Stage.ready = false; } };
    const step = () => {
      if (me !== intro || gone) return; const t = calm ? 9 : (performance.now() - t0) / 1000, e = clamp(t / .5, 0, 1), up = e * e * (3 - 2 * e);
      g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(backs.cool, 0, 0); g.setTransform(D, 0, 0, D, 0, 0); discEl.style.transform = `translateX(-50%) translateY(${(y0 * (1 - up)).toFixed(1)}px)`;
      if (up < 1) { const y = H * 1.2 * (1 - up); g.fillStyle = '#e6e5ec'; g.beginPath(); g.moveTo(0, 0); g.lineTo(W, 0); g.lineTo(W, y - H * .07); g.quadraticCurveTo(W / 2, y + H * .05, 0, y - H * .07); g.fill(); }
      const s = (t - .5) / .75; if (s > 0) wave(.15, 1, accent[0]);
      if (s > 0 && s < 1) { const r = disc.r + s * H * 1.05, f = g.createRadialGradient(disc.x, disc.y, disc.r * .7, disc.x, disc.y, disc.r * 2.2); f.addColorStop(0, '#fff'); f.addColorStop(1, '#ffffff00'); g.globalAlpha = Math.max(0, 1 - s * 2.4); g.fillStyle = f; g.fillRect(0, 0, W, disc.y + disc.r * 2.2); ringOut(r, .85 * (1 - s), H * .11, '#fff'); ringOut(r * .62, .7 * (1 - s), 3, '#fff'); }
      const k = clamp((t - .9) / .6, 0, 1); if (k > 0) { shade(-30 + k * (hy - nh * .75 + 30)); const b = g.createLinearGradient(0, hy + nh * .6, 0, H); b.addColorStop(0, '#15161d00'); b.addColorStop(.5, '#15161dcc'); g.globalAlpha = k; g.fillStyle = b; g.fillRect(0, hy, W, H); g.globalAlpha = 1; discEl.style.filter = `brightness(${1 - .55 * k})`; }
      const c = clamp((t - 1.3) / .3, 0, 1); if (c > 0) { g.globalAlpha = c; for (const l of [0, 2]) stamp(tiles.tap[0], l, hy, nh); g.fillStyle = '#fff'; g.textAlign = 'center'; g.font = font(H * .02); g.globalAlpha = c * (.7 + .3 * Math.sin(t * 5)); g.fillText('TAP TO START', W / 2, hy + nh * .5 + (H - hy - nh * .5) * .55); g.globalAlpha = 1; if (c === 1) ready = Stage.ready = true; }
      requestAnimationFrame(step);
    }; step();
  }
  addEventListener('resize', size); size();
  return { draw, size, open, cancel() {}, ready: false, level, LEVEL, laneAt: x => clamp(Math.floor((x - x0) / lw), 0, 2), theme: a => { accent = a; build(); },
    press: l => { flash[l] = performance.now(); }, hit: (l, c, star, x) => { const at = performance.now(); bursts.push({ l, c, glow: '#0a0c10', x, at }); if (x) sweeps.push({ x, at }); if (star) stars.push({ l, at }); }, miss: l => bad.push({ l, at: performance.now() }),
    say: (s, c) => { word = { s, c, at: performance.now() }; }, streak: n => { streak = { n, c: LEVEL[level(n)][1], at: performance.now() }; }, clear: () => { bursts.length = bad.length = rings.length = sweeps.length = stars.length = 0; word = streak = null; hot = 0; discEl.style.filter = ''; } };
})();
