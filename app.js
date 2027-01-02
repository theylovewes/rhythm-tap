// Screens, song import and settings.
'use strict';
const $ = id => document.getElementById(id), DN = { hard: 'Hard', extreme: 'Extreme', nightmare: 'Nightmare' };
const set = Object.assign({ out: 'wired', wired: 0, bt: 0.16, speed: 1, vibe: false, tapOnly: false, diff: 'hard' }, Store.get('settings', {}));
const order = (a, b) => (b.added || 0) - (a.added || 0);
const keep = () => Store.set('settings', set); let songs = [], ghosts = [], cur = null, loaded = null, lock = null;
const STAR = on => `<svg class="star${on ? ' on' : ''}" viewBox="0 0 24 24"><path d="M12 1.8l3.1 6.6 7.2.9-5.3 5 1.4 7.1L12 17.9l-6.4 3.5 1.4-7.1-5.3-5 7.2-.9z"/></svg>`;
const starRow = n => [1, 2, 3, 4, 5].map(i => STAR(i <= n)).join(''), dots = n => [1, 2, 3, 4, 5].map(i => `<i class="${i <= n ? 'on' : ''}"></i>`).join('');
// Best accuracy as a percentage. Rounded down, so 100% always means a perfect run.
const pct = score => score >= 100000 ? '100%' : (Math.floor(score / 100) / 10).toFixed(1) + '%';
const best = (id, d) => Store.get(`best.${id}.${d}`, null);

const TABS = ['home', 'library', 'settings'];
function show(id) {
  for (const e of document.querySelectorAll('section,main')) e.hidden = e.id !== id; $('tabs').hidden = !TABS.includes(id); $('stage').hidden = id !== 'hud';
  for (const b of $('tabs').children) b.toggleAttribute('aria-current', b.dataset.tab === id); if (id !== 'home') Preview.stop();
}
let toastT; function toast(m) { $('toast').textContent = m; $('toast').hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { $('toast').hidden = true; }, 6000); }
const hash = t => { let h = 7; for (const c of t) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
const PAL = [['#7a2bff', '#c05cff', '#ffd83d'], ['#0a62e0', '#3aa8ff', '#ffffff'], ['#d4145a', '#ff5a8a', '#ffe9b0'], ['#e0201c', '#ff5a3c', '#ffe3c2'], ['#4b2fe0', '#7f6bff', '#ff8ad8'], ['#e86a00', '#ffa92e', '#fff3d6'], ['#b0127a', '#ff4fb8', '#ffe14d']];
const pal = s => PAL[hash(s.title) % PAL.length];
// No cover in the file: draw one from the song's own loudness, wrapped around like a record.
function paintArt(el, s) {
  el.querySelector('canvas')?.remove(); el.style.backgroundImage = '';
  if (s.art) { if (!s.artUrl) s.artUrl = URL.createObjectURL(new Blob([s.art.data], { type: s.art.type })); el.style.backgroundImage = `url(${s.artUrl})`; return; }
  const c = document.createElement('canvas'), n = 320, g = c.getContext('2d'), [a, b, d] = pal(s), h = hash(s.title); c.width = c.height = n;
  const q = g.createLinearGradient(0, 0, n, n); q.addColorStop(0, a); q.addColorStop(1, b); g.fillStyle = q; g.fillRect(0, 0, n, n);
  const pk = s.peaks || Array.from({ length: 72 }, (_, i) => .35 + .5 * Math.abs(Math.sin(i * (1.3 + h % 5) + h))); g.translate(n / 2, n / 2); g.rotate(-Math.PI / 2); g.strokeStyle = d; g.lineCap = 'round'; g.lineWidth = 7;
  pk.forEach((v, i) => { g.save(); g.rotate(i / pk.length * Math.PI * 2); g.beginPath(); g.moveTo(62, 0); g.lineTo(68 + v * 76, 0); g.stroke(); g.restore(); });
  g.fillStyle = '#0b0714'; g.beginPath(); g.arc(0, 0, 46, 0, 7); g.fill(); g.fillStyle = d; g.beginPath(); g.arc(0, 0, 12, 0, 7); g.fill(); el.prepend(c);
}
// Plays a taste of the song in view, like flicking through a jukebox.
const Preview = {
  el: $('preview'), id: null, on: Store.get('previews', true), timer: 0, ok: false,
  play(s) { clearTimeout(this.timer); if (!this.on || !this.ok || s.id === 'demo') return this.stop(); if (this.id === s.id) return; this.stop(); this.id = s.id;
    this.timer = setTimeout(async () => { try { if (isBuilt(s)) this.el.src = s.file; else { const d = await Store.audio(s.id); if (this.id !== s.id) return; this.url = URL.createObjectURL(new Blob([d], { type: s.type || 'audio/mpeg' })); this.el.src = this.url; } this.el.currentTime = s.hook || (s.dur || 60) * .35; this.el.volume = .8; await this.el.play(); } catch (e) {} }, 350); },
  stop() { clearTimeout(this.timer); this.id = null; this.el.pause(); if (this.url) { URL.revokeObjectURL(this.url); this.url = null; this.el.removeAttribute('src'); } },
  // Phones only allow sound after a touch, and then only on an element that touch has started.
  unlock() { if (this.ok) return; this.ok = true; if (navigator.audioSession) try { navigator.audioSession.type = 'playback'; } catch (e) {} if (cur && !$('home').hidden) this.play(cur); },
  icon() { $('sound').innerHTML = `<svg viewBox="0 0 24 24"><path d="M4 10v4h4l5 4V6L8 10z"/>${this.on ? '<path d="M16.5 9a4 4 0 010 6M19 6.5a8 8 0 010 11"/>' : '<path d="M17 10l4 4M21 10l-4 4"/>'}</svg>`; $('sound').setAttribute('aria-pressed', this.on); },
};
const isBuilt = s => !!s.file, bare = s => s.id !== 'demo' && !packFor(s) && !(s.map && s.map.charts); // bare: no levels yet
const madeBy = s => s.id === 'demo' ? 'Practice' : s.map && s.map.by === 'taps' ? 'Your taps' : packFor(s) ? 'Hand-made notes' : 'Auto notes';
// Audio comes from the app itself for built-in songs, and from this phone for added ones.
async function audioOf(s) { if (!isBuilt(s)) return Store.audio(s.id); const r = await fetch(s.file); if (!r.ok) throw new Error('audio ' + r.status); return r.arrayBuffer(); }
function refresh() {
  if (!cur) return; const r = best(cur.id, set.diff); $('nTitle').textContent = cur.title; $('nArtist').textContent = cur.artist === 'Unknown artist' ? '' : cur.artist; $('nStars').innerHTML = starRow(r ? r.stars : 0); const noNotes = bare(cur), tk = noNotes && Take.get(cur); $('home').classList.toggle('untapped', noNotes); $('nBest').textContent = noNotes ? 'No notes yet' : r ? 'Best ' + pct(r.score) : 'New song'; $('pracBtn').hidden = noNotes; $('play').firstChild.data = noNotes ? 'Tap along' : 'Play'; $('tapBtn').hidden = noNotes || cur.id === 'demo'; $('more').hidden = cur.id === 'demo' || isBuilt(cur) && !(cur.map && cur.map.by === 'taps' && packFor(cur));
  $('nKind').textContent = noNotes ? (tk ? tk.taps.length + ' taps so far' : 'You make the levels') : madeBy(cur); $('taps').setAttribute('aria-pressed', set.tapOnly); const c = pal(cur), gl = $('glow').style; gl.setProperty('--g1', c[0]); gl.setProperty('--g2', c[1]); $('busy').style.setProperty('--g1', c[0]); $('busy').style.setProperty('--g2', c[1]);
  $('diffs').innerHTML = Object.keys(DN).map(d => { const b = best(cur.id, d); return `<button role="radio" data-d="${d}" aria-checked="${d === set.diff}" style="--c:var(--${d})"><b>${DN[d]}</b><span class="stars">${starRow(b ? b.stars : 0)}</span><em>${b ? pct(b.score) : '\u2013'}</em></button>`; }).join('');
  $('total').innerHTML = STAR(true); $('total').append(String(songs.reduce((n, s) => n + Object.keys(DN).reduce((m, d) => m + ((best(s.id, d) || {}).stars || 0), 0), 0)) + ' / ' + songs.filter(s => !bare(s)).length * 15); $('count').textContent = songs.length;
  for (const c of $('feed').children) { const b = c.querySelector('.badge'); b.textContent = DN[set.diff]; b.style.setProperty('--c', `var(--${set.diff})`); }
  const i = songs.indexOf(cur); $('prev').disabled = i <= 0; $('next').disabled = i >= songs.length - 1;
}
function buildFeed() {
  const f = $('feed'); f.textContent = '';
  for (const s of songs) { const el = document.createElement('button'); el.className = 'card'; el.song = s; el.setAttribute('aria-label', s.title); el.innerHTML = '<span class="ring"><span class="art"></span><span class="badge"></span></span>'; paintArt(el.querySelector('.art'), s); el.onclick = () => slide(el); f.append(el); }
}
const mid = c => c.offsetLeft - $('feed').offsetLeft - ($('feed').clientWidth - c.offsetWidth) / 2;
const slide = c => c && $('feed').scrollTo({ left: mid(c), behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
const step = d => slide($('feed').children[songs.indexOf(cur) + d]);
function focusCard(el) { for (const c of $('feed').children) c.classList.toggle('on', c === el); cur = el.song; refresh(); Preview.play(cur); }
function spot() { const f = $('feed'); let b = null, bd = 1e9; for (const c of f.children) { const d = Math.abs(mid(c) - f.scrollLeft); if (d < bd) { bd = d; b = c; } } if (b && (b.song !== cur || !b.classList.contains('on'))) focusCard(b); }
function home(s) { buildFeed(); show('home'); const f = $('feed'), el = [...f.children].find(c => c.song === (s || cur)) || f.children[0]; f.scrollLeft = mid(el); Preview.id = null; focusCard(el); }
const openSong = home;
let sort = Store.get('sort', 'recent');
function library() {
  const q = $('search').value.trim().toLowerCase(), box = $('list'), st = s => Math.max(0, ...Object.keys(DN).map(d => (best(s.id, d) || {}).stars || 0)); box.textContent = ''; for (const b of $('sorts').children) { b.classList.toggle('on', b.dataset.v === sort); b.setAttribute('aria-pressed', b.dataset.v === sort); }
  const by = { recent: (a, b) => (b.added || 0) - (a.added || 0), title: (a, b) => a.title.localeCompare(b.title), artist: (a, b) => a.artist.localeCompare(b.artist) || a.title.localeCompare(b.title), stars: (a, b) => st(b) - st(a) || a.title.localeCompare(b.title) }[sort];
  const hit = songs.filter(s => (s.title + ' ' + s.artist).toLowerCase().includes(q)).sort(by);
  for (const s of hit) { const b = document.createElement('button'); b.className = 'track'; b.innerHTML = `<div class="art"></div><div><b></b><span></span></div><div class="pips">${Object.keys(DN).map(d => `<div style="--c:var(--${d})">${dots((best(s.id, d) || {}).stars || 0)}<em>${best(s.id, d) ? pct(best(s.id, d).score) : ''}</em></div>`).join('')}</div>`;
    b.querySelector('b').textContent = s.title; b.querySelector('span').textContent = [s.artist !== 'Unknown artist' && s.artist, bare(s) ? 'No notes yet, tap along' : madeBy(s)].filter(Boolean).join(', ') || s.artist; paintArt(b.querySelector('.art'), s); b.onclick = () => home(s); box.append(b); }
  const p = document.createElement('p'); p.className = 'empty'; p.textContent = !hit.length ? `Nothing matches "${$('search').value.trim()}".` : songs.length <= 2 ? 'Tap Add songs and pick your MP3, M4A or WAV files. They stay on this phone.' : ''; if (p.textContent) box.append(p); if ($('library').hidden) show('library');
}
function openEdit(s) { cur = s; $('useHand').hidden = !(s.map && s.map.by === 'taps' && packFor(s)); $('delSong').hidden = isBuilt(s); $('eTitle').value = s.title; $('eArtist').value = s.artist; $('delSong').textContent = 'Remove song'; show('edit'); }
const TIPS = ['Points come from your accuracy, and a miss never ends the song.', 'Reach a 50 streak to light up the whole stage.', 'Taps only turns every swipe into a tap.', 'If notes feel early or late, match your timing in Settings.'];
const busy = (a, b, p) => { if ($('busy').hidden) $('tip').textContent = TIPS[Math.floor(Math.random() * TIPS.length)]; $('bTitle').textContent = a; $('bText').textContent = b; $('bBar').style.width = (p * 100) + '%'; if ($('busy').hidden) show('busy'); };

const sha = async d => crypto.subtle ? [...new Uint8Array(await crypto.subtle.digest('SHA-256', d))].map(x => x.toString(16).padStart(2, '0')).join('') : '';
// Phones can decode the same MP3 a few hundredths of a second apart, so line the hand-made notes up with this phone's copy.
function align(buf, hits) {
  if (!hits || !hits.length) return 0;
  const x = buf.getChannelData(0), sr = buf.sampleRate, R = 90, sum = new Float64Array(2 * R + 20);
  for (const h of hits) { const v = []; for (let i = 0; i < sum.length; i++) { const o = Math.round((h + (i - R - 10) / 1000) * sr); let m = 0; for (let k = 0; k < sr / 1000; k++) m = Math.max(m, Math.abs((x[o + k] || 0) - (x[o + k - 1] || 0))); v.push(m); } const top = Math.max(...v) || 1; v.forEach((a, i) => { sum[i] += a / top; }); }
  let bi = R + 10, bv = -1; for (let i = 10; i < sum.length - 2; i++) { let a = 0; for (let k = 2; k <= 10; k++) a += sum[i - k] / 9; const v = sum[i] - a; if (v > bv) { bv = v; bi = i; } } return (bi - R - 10) / 1000;
}
function handMap(p, buf) { const d = align(buf, p.hits), m = JSON.parse(JSON.stringify(p.map)); m.rev = p.rev; m.shift = d; m.beats = m.beats.map(t => t + d); for (const k in m.charts) for (const n of m.charts[k]) n.t += d; return m; }
const packFor = s => s.hand || PACK.find(p => p.sha === s.sha);
const tapped = s => s.map && s.map.by === 'taps';
function peaksOf(buf) { const x = buf.getChannelData(0), n = 72, o = []; for (let i = 0; i < n; i++) { let e = 0, c = 0; for (let k = Math.floor(i * x.length / n); k < (i + 1) * x.length / n; k += 97) { e += x[k] * x[k]; c++; } o.push(Math.sqrt(e / c)); } const m = Math.max(...o) || 1; return o.map(v => v / m); }

function decode(ctx, data) { return new Promise((ok, no) => { const p = ctx.decodeAudioData(data, ok, no); if (p) p.then(ok, no); }); }
async function mapNotes(buf, progress) {
  const c = new OfflineAudioContext(2, Math.ceil(buf.duration * 22050), 22050), s = c.createBufferSource(); s.buffer = buf; s.connect(c.destination); s.start();
  const r = await c.startRendering(), L = r.getChannelData(0), R = r.getChannelData(1), mid = new Float32Array(L.length), side = new Float32Array(L.length);
  for (let i = 0; i < L.length; i++) { mid[i] = (L[i] + R[i]) / 2; side[i] = (L[i] - R[i]) / 2; }
  return new Promise((ok, no) => { const w = new Worker('mapper.js'); w.onmessage = e => { const m = e.data; if (m.p !== undefined) return progress(m.p); w.terminate(); m.done ? ok(m.done) : no(new Error(m.error)); }; w.onerror = e => { w.terminate(); no(new Error(e.message || 'worker')); }; w.postMessage({ mid, side }, [mid.buffer, side.buffer]); });
}
// Time left, from how long the work has taken so far. Early guesses jump around, so nothing is shown for the first moment.
function leftText(p, t0) { const e = (performance.now() - t0) / 1000; if (p < .06 || e < .7) return 'Working out how long this takes'; const s = Math.ceil(e * (1 - p) / p); return s <= 1 ? 'Almost done' : s < 60 ? `About ${s} seconds left` : `About ${Math.ceil(s / 60)} minutes left`; }
// Turns a take into the three levels, on this phone. Tap times are song time, so the decoding shift goes back on.
async function buildLevels(s, buf, k, shift) {
  const t0 = performance.now(), head = `Building ${s.title}`; busy(head, leftText(0, t0), .01); let p = .01; const timer = setInterval(() => busy(head, leftText(p, t0), p), 250);
  try { await new Promise(r => setTimeout(r, 30)); const n = buf.length, c = buf.numberOfChannels, pcm = new Float32Array(n); for (let i = 0; i < c; i++) { const x = buf.getChannelData(i); for (let j = 0; j < n; j++) pcm[j] += x[j] / c; } const ms = v => (v + shift) * 1000;
    const r = await new Promise((ok, no) => { const w = new Worker('levels.js'); w.onmessage = e => { const m = e.data; if (m.p !== undefined) { p = m.p; return; } w.terminate(); m.done ? ok(m.done) : no(new Error(m.error)); }; w.onerror = e => { w.terminate(); no(new Error(e.message || 'worker')); }; w.postMessage({ pcm, sr: buf.sampleRate, down: k.taps.map(t => ms(t.a)), up: k.taps.map(t => ms(t.b)), x: k.taps.map(t => t.x < 0 ? -1 : t.x) }, [pcm.buffer]); });
    s.map = r.map; if (!s.dur) s.dur = buf.duration; await Store.save(plain(s)); return r; } finally { clearInterval(timer); }
}
// One private file that holds many songs: 'RTPK', the size of a list, the list, then every MP3 in order.
async function addPack(f) {
  const n = new DataView(await f.slice(4, 8).arrayBuffer()).getUint32(0, true), list = JSON.parse(await f.slice(8, 8 + n).text()); let at = 8 + n, i = 0;
  for (const e of list) { busy('Loading your songs', `${++i} of ${list.length}: ${e.title}`, i / list.length); const was = songs.find(s => s.sha === e.sha); if (!e.size) { if (was && !isBuilt(was)) { was.hand = e.hand; if (!tapped(was)) was.map = null; await Store.save(plain(was)); } continue; } // new notes for a song that is already here
    const data = await f.slice(at, at + e.size).arrayBuffer(); at += e.size; if (data.byteLength !== e.size || (crypto.subtle && await sha(data) !== e.sha)) throw new Error('pack cut short');
    const old = songs.find(s => s.sha === e.sha) || ghosts.find(s => s.sha === e.sha), { size, ...m } = e, s = { type: 'audio/mpeg', added: Date.now() - i, ...m, ...(old && !isBuilt(old) ? { id: old.id, added: old.added, map: tapped(old) ? old.map : undefined } : {}) }; await Store.save(s, data); songs = songs.filter(o => o !== old); ghosts = ghosts.filter(o => o !== old); songs.push(s); }
  songs.sort(order); return list.length;
}
// Reads title, artist and cover from an MP3's ID3 tag.
function readTags(ab) {
  const u = new Uint8Array(ab), o = {}; if (u.length < 20 || u[0] !== 73 || u[1] !== 68 || u[2] !== 51) return o; const v = u[3]; if (v < 3) return o;
  const ss = i => u[i] << 21 | u[i + 1] << 14 | u[i + 2] << 7 | u[i + 3], n4 = i => (u[i] << 24 | u[i + 1] << 16 | u[i + 2] << 8 | u[i + 3]) >>> 0, end = Math.min(u.length, 10 + ss(6)); let i = 10; if (u[5] & 64) i += v === 4 ? ss(10) : n4(10) + 4;
  const text = (e, b) => new TextDecoder(e === 0 ? 'iso-8859-1' : e === 1 ? (b[0] === 0xfe ? 'utf-16be' : 'utf-16le') : e === 2 ? 'utf-16be' : 'utf-8').decode(b).replace(/^\uFEFF/, '').split('\0')[0].trim();
  while (i + 10 < end) { const id = String.fromCharCode(...u.subarray(i, i + 4)), n = v === 4 ? ss(i + 4) : n4(i + 4); if (!/^[A-Z0-9]{4}$/.test(id) || !n || i + 10 + n > end) break; const d = u.subarray(i + 10, i + 10 + n); i += 10 + n;
    if (id === 'TIT2') o.title = text(d[0], d.subarray(1)); if (id === 'TPE1') o.artist = text(d[0], d.subarray(1));
    if (id === 'APIC') { let k = 1; while (d[k]) k++; const type = String.fromCharCode(...d.subarray(1, k)); k += 2; if (d[0] === 1 || d[0] === 2) { while (k + 1 < d.length && (d[k] || d[k + 1])) k += 2; k += 2; } else { while (d[k]) k++; k++; } if (/^image\/(jpe?g|png|webp)$/i.test(type)) o.art = { type, data: d.slice(k).buffer }; } }
  return o;
}
async function addFiles(files) {
  let ok = 0, bad = [], first = null; const saved = []; for (const f of files) if (await f.slice(0, 4).text() === 'RTBK') saved.push(f); files = files.filter(f => !saved.includes(f));
  for (const f of saved) try { const r = await Backup.restore(f), w = (n, t) => `${n} ${t}${n === 1 ? '' : 's'}`; toast(`Backup restored: ${w(r.scores, 'score')}, ${w(r.added, 'song')}.` + (r.waiting ? ` ${w(r.waiting, 'song')} will come back when you add ${r.waiting === 1 ? 'its MP3' : 'their MP3s'} or your songs file.` : '')); } catch (e) { console.error(e); bad.push(e && e.name === 'QuotaExceededError' ? 'This phone is out of space for that backup.' : 'That backup is incomplete or damaged. Nothing already on this phone was deleted.'); }
  const packs = []; for (const f of files) if (await f.slice(0, 4).text() === 'RTPK') packs.push(f); files = files.filter(f => !packs.includes(f));
  for (const f of packs) try { const n = await addPack(f); toast(`${n} songs loaded or updated. You can delete the file from Files now.`); } catch (e) { console.error(e); bad.push(e && e.name === 'QuotaExceededError' ? 'This phone is out of space for songs.' : 'That songs file didn\u2019t load completely. Download it again and retry.'); }
  if (!files.length) { home(songs[0]); if (bad.length) toast(bad.join(' ')); return; }
  for (const [i, f] of files.entries()) {
    const name = f.name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').replace(/\s*KLICKAUD\s*$/i, '').trim(), head = files.length > 1 ? `Song ${i + 1} of ${files.length}` : 'Adding song';
    try {
      busy(head, name, .03); const data = await f.arrayBuffer(); let tags = {}; try { tags = readTags(data); } catch (e) {}
      const m = name.replace(/^\d{1,2}[.\s-]+(?=\D)/, '').match(/^(.+?)\s+[-–]\s+(.+)$/), s = { id: 's' + Date.now() + i, title: tags.title || (m ? m[2] : name), artist: tags.artist || (m ? m[1] : 'Unknown artist'), art: tags.art, type: f.type, added: Date.now() + i, sha: await sha(data) };
      if (songs.some(o => o.sha && o.sha === s.sha)) { bad.push(`${s.title} is already in your songs.`); continue; }
      const ghost = ghosts.find(o => o.sha && o.sha === s.sha); // a backup remembers this song
      let buf; try { buf = await decode(Sound.ctx, data.slice(0)); } catch (e) { bad.push(`${name} can't be read. It may be copy-protected or not an audio file.`); continue; }
      if (buf.duration < 15) { bad.push(`${name} is under 15 seconds.`); continue; }
      busy(head, s.title, .6); const pk = packFor(s); if (pk) { s.map = handMap(pk, buf); s.hook = pk.hook; if (!tags.title) { s.title = pk.title; s.artist = pk.artist; } } s.dur = buf.duration; s.peaks = peaksOf(buf);
      if (ghost) { const { missing, ...g } = ghost; Object.assign(s, g); ghosts = ghosts.filter(o => o !== ghost); }
      await Store.save(s, data); songs.unshift(s); ok++; first = s;
    } catch (e) { console.error(e); bad.push(e && e.name === 'QuotaExceededError' ? 'This phone is out of space for songs. Remove one and try again.' : `${name} couldn't be added.`); }
  }
  songs.sort(order); ok ? home(first) : library(); if (ok === 1 && files.length === 1 && bare(first)) TapUI.open(first); if (bad.length) toast(bad.join(' ')); else if (ok && !(await Store.lasting())) toast('Added, but this browser won\u2019t keep songs after you close the page.');
}
// Very long songs are decoded at half quality, or the sound alone could take more memory than a phone allows.
async function loadBuf(s) {
  if (loaded && loaded.id === s.id) return loaded.buf; loaded = null; let buf;
  if (s.id === 'demo') { busy(s.title, 'Warming up the band', .2); buf = await renderDemo(); } else { busy(s.title, 'Loading', .3); const data = await audioOf(s); if (!s.sha) s.sha = await sha(data); buf = await decode(s.dur > 400 ? new OfflineAudioContext(2, 1, 24000) : Sound.ctx, data); }
  loaded = { id: s.id, buf }; return buf;
}
async function loadSong(s) {
  const buf = await loadBuf(s), pk = s.id !== 'demo' && packFor(s);
  if (pk && !tapped(s) && (!s.map || s.map.by !== 'hand' || s.map.rev !== pk.rev)) { s.map = handMap(pk, buf); if (!isBuilt(s)) await Store.save(plain(s)); }
  if (!s.map || (s.map.by !== 'hand' && !tapped(s) && s.map.v !== 2)) { s.map = await mapNotes(buf, p => busy(s.title, 'Matching notes to the music', .3 + .7 * p)); if (s.id === 'demo') Store.set('demoMap2', s.map); else await Store.save(plain(s)); }
  return buf;
}
const plain = s => { const { artUrl, ...r } = s; return r; };
function buzz() { if (navigator.vibrate) navigator.vibrate(8); }
// iPhones don't let a page vibrate, but a switch touched by a real finger ticks. So invisible switches lie over the lanes and the fingers land on them.
const fingerTicks = () => set.vibe && !navigator.vibrate && 'switch' in HTMLInputElement.prototype;
async function play() {
  const s = cur; Preview.stop(); const waking = Sound.wake(); try { navigator.wakeLock && navigator.wakeLock.request('screen').then(l => { lock = l; }, () => {}); } catch (e) {}
  try { await waking; const buf = await loadSong(s); await Sound.wake(); if (Sound.ctx.state !== 'running') { openSong(s); return toast('Sound is blocked. Tap Play again.'); }
    show('hud'); $('ticks').hidden = true; paintArt($('dArt'), s); $('dArt').hidden = false; $('pause').hidden = true; $('back').hidden = false; const c = pal(s); $('disc').style.setProperty('--a', c[1]); $('disc').style.setProperty('--b', c[0]); $('disc').classList.remove('hot'); Stage.theme(c); let stageNo = -1, lv = -1;
    await new Promise(go => Stage.open(go)); await Sound.wake(); $('ticks').hidden = !fingerTicks(); $('dArt').hidden = true; $('pause').hidden = false; $('back').hidden = true;
    Game.start({ buffer: buf, map: s.map, diff: set.diff, tapOnly: set.tapOnly, offset: set[set.out], speed: set.speed, buzz: set.vibe ? buzz : null,
      onHud: g => { $('score').textContent = g.total().toLocaleString(); const n = Stage.level(g.combo), L = Stage.LEVEL, a = L[n][0], z = n < 4 ? L[n + 1][0] : 0; if (n !== lv) { lv = n; $('mult').textContent = n + 1; $('disc').style.setProperty('--m', L[n][1]); $('disc').classList.toggle('hot', n > 2); } $('arc').style.strokeDashoffset = 100 - 100 * (z ? (g.combo - a) / (z - a) : 1); },
      onTick: (p, t) => { const n = Game.marks.filter(m => t > m).length; if (n !== stageNo) { stageNo = n; $('stageNo').textContent = n ? `Stage ${n + 1}` : 'Intro'; } }, onPause: () => { $('toPrac').textContent = 'Practice this part'; $('paused').hidden = false; }, onEnd: r => finish(s, r) });
  } catch (e) { console.error(e); openSong(s); toast('That song couldn\u2019t be loaded. Remove it and add it again.'); }
}
function finish(s, r) {
  if (lock) { lock.release().catch(() => {}); lock = null; } const d = set.diff, old = best(s.id, d), top = !old || r.score > old.score;
  if (r.score && top) Store.set(`best.${s.id}.${d}`, { score: r.score, stars: r.stars, combo: r.combo });
  paintArt($('rArt'), s); $('rSong').textContent = s.title; $('rHead').textContent = `${DN[d]}${set.tapOnly ? ', taps only' : ''}${r.all ? '. Full combo!' : ''}`; $('rStars').innerHTML = starRow(r.stars); $('rScore').textContent = r.score.toLocaleString();
  $('rBest').textContent = (old && top ? `New best, up ${(r.score - old.score).toLocaleString()}` : old ? `Best ${old.score.toLocaleString()}` : 'First run') + `. ${pct(r.score)} accuracy, longest combo ${r.combo}.`;
  $('rCounts').innerHTML = [['Perfect+', r.counts.pp], ['Perfect', r.counts.p], ['Great', r.counts.g], ['OK', r.counts.o], ['Miss', r.counts.miss]].map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('');
  const ms = Math.round(r.late * 1000), off = Math.abs(ms) >= 12; $('rTiming').textContent = off ? `You're usually ${Math.abs(ms)} ms ${ms > 0 ? 'late' : 'early'}. That can be the phone, not you.` : ''; $('rFix').hidden = !off; $('rFix').textContent = `Shift timing by ${Math.abs(ms)} ms`;
  $('rFix').onclick = () => { set[set.out] += r.late; keep(); $('rFix').hidden = true; $('rTiming').textContent = 'Timing shifted for your next run.'; };
  show('result'); $('result').querySelector('.mid').scrollTop = 0;
}
function settings() {
  for (const b of $('output').children) b.classList.toggle('on', b.dataset.v === set.out); const ms = Math.round(set[set.out] * 1000);
  $('offText').textContent = ms === 0 ? 'No shift' : `Notes arrive ${Math.abs(ms)} ms ${ms > 0 ? 'later' : 'earlier'}`; $('spdText').textContent = set.speed.toFixed(1) + '\u00d7'; $('vibe').checked = set.vibe; Backup.labels();
}
const Cal = {
  async start() { await Sound.wake(); this.on = true; this.taps = []; this.src = []; const c = Sound.ctx, t0 = c.currentTime + .8, B = .6; this.clicks = [];
    for (let i = 0; i < 20; i++) { const o = c.createOscillator(), g = c.createGain(), t = t0 + i * B; o.frequency.value = i % 4 ? 900 : 1350; g.gain.setValueAtTime(.7, t); g.gain.exponentialRampToValueAtTime(.001, t + .06); o.connect(g).connect(c.destination); o.start(t); o.stop(t + .07); this.clicks.push(t); this.src.push(o); }
    $('calPad').textContent = 'Tap'; $('calText').textContent = 'Close your eyes and tap on every beep.'; this.tick(); },
  tick() { if (!this.on) return; Sound.sync(); if (Sound.ctx.currentTime > this.clicks[19] + .7) return this.finish(); requestAnimationFrame(() => this.tick()); },
  tap(p) { const t = Sound.at(p) - Sound.lag(); this.taps.push(t); },
  finish() { this.on = false; const m = this.match(); $('calPad').textContent = 'Try again';
    if (m === null) { $('calText').textContent = 'Those taps were too spread out to measure. Turn the sound up and try again.'; return; } this.val = m; $('calText').textContent = `Your taps land ${Math.abs(Math.round(m * 1000))} ms ${m >= 0 ? 'after' : 'before'} the beep.`; $('calSave').hidden = false; },
  // Try every plausible delay and keep the one with the tightest cluster, since Bluetooth can be a third of a second late.
  match() { const d = this.taps.map(t => { const k = Math.round((t - .12 - this.clicks[0]) / .6); return k >= 3 && k < 20 ? t - this.clicks[k] : null; }).filter(x => x !== null).sort((a, b) => a - b); if (d.length < 8) return null; const m = d[d.length >> 1], sp = d.map(x => Math.abs(x - m)).sort((a, b) => a - b)[d.length >> 1]; return sp > .05 ? null : m; },
  stop() { this.on = false; for (const o of this.src || []) try { o.stop(); } catch (e) {} },
};
function bind() {
  document.querySelectorAll('[data-to]').forEach(b => b.onclick = () => { Cal.stop(); b.dataset.to === 'home' ? home() : (settings(), show('settings')); });
  $('tabs').onclick = e => { const b = e.target.closest('button'); if (!b) return; const t = b.dataset.tab; t === 'home' ? home() : t === 'library' ? library() : (settings(), show('settings')); };
  let raf = 0; $('feed').addEventListener('scroll', () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(spot); }, { passive: true });
  $('search').oninput = library; $('search').onkeydown = e => { if (e.key === 'Enter') e.target.blur(); }; $('sorts').onclick = e => { if (e.target.dataset.v) { sort = e.target.dataset.v; Store.set('sort', sort); library(); } };
  $('menu').onclick = () => { settings(); show('settings'); }; $('songsBtn').onclick = library; $('play').onclick = () => bare(cur) ? TapUI.open(cur) : play(); $('useHand').onclick = async () => { cur.map = null; isBuilt(cur) ? await Store.remove(cur.id) : await Store.save(plain(cur)); home(cur); }; $('tapBtn').onclick = () => TapUI.open(cur); TapUI.bind(); Practice.bind(); Backup.bind(); $('pracBtn').onclick = () => Practice.open(cur); $('prev').onclick = () => step(-1); $('next').onclick = () => step(1); $('more').onclick = () => openEdit(cur);
  $('taps').onclick = () => { set.tapOnly = !set.tapOnly; keep(); refresh(); toast(set.tapOnly ? 'Swipes are now taps.' : 'Swipes are back on.'); }; $('diffs').onclick = e => { const b = e.target.closest('button'); if (b) { set.diff = b.dataset.d; keep(); refresh(); } };
  Preview.icon(); $('sound').onclick = () => { Preview.on = !Preview.on; Store.set('previews', Preview.on); Preview.icon(); Preview.on ? Preview.play(cur) : Preview.stop(); }; for (const n of ['touchend', 'click']) document.addEventListener(n, () => Preview.unlock(), { once: true });
  $('add').onclick = () => { Sound.wake(); $('file').click(); }; $('file').onchange = async e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) { await Sound.wake(); if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); addFiles(f); } };
  $('back').onclick = () => { Stage.cancel(); if (lock) { lock.release().catch(() => {}); lock = null; } home(cur); };
  $('again').onclick = play; $('done').onclick = () => home();
  $('pause').onclick = () => Game.pause(); $('resume').onclick = async () => { await Sound.wake(); if (Sound.ctx.state !== 'running') return; $('paused').hidden = true; Game.resume(); }; $('restart').onclick = () => { if (Practice.on) { $('paused').hidden = true; return Practice.again(); } Game.quit(); play(); };
  $('toPrac').onclick = () => { if (Practice.on) return Practice.stop(true); const t = Game.pos; Game.quit(); if (lock) { lock.release().catch(() => {}); lock = null; } Practice.open(cur, t); }; $('quit').onclick = () => { if (Practice.on) Practice.stop(); Game.quit(); if (lock) { lock.release().catch(() => {}); lock = null; } openSong(cur); };
  $('saveSong').onclick = async () => { cur.title = $('eTitle').value.trim() || cur.title; cur.artist = $('eArtist').value.trim() || cur.artist; await Store.save(plain(cur)); openSong(cur); };
  $('delSong').onclick = async () => { if ($('delSong').textContent === 'Remove song') { $('delSong').textContent = 'Tap again to remove it for good'; return; } await Store.remove(cur.id); songs = songs.filter(s => s !== cur); cur = null; home(); };
  $('output').onclick = e => { if (e.target.dataset.v) { set.out = e.target.dataset.v; keep(); settings(); } };
  const nudge = d => () => { set[set.out] = Math.max(-.3, Math.min(.6, set[set.out] + d)); keep(); settings(); }, spd = d => () => { set.speed = Math.max(.6, Math.min(2, Math.round((set.speed + d) * 10) / 10)); keep(); settings(); };
  $('offDown').onclick = nudge(-.005); $('offUp').onclick = nudge(.005); $('spdDown').onclick = spd(-.1); $('spdUp').onclick = spd(.1); $('vibe').onchange = e => { set.vibe = e.target.checked; keep(); };
  $('openCal').onclick = () => { $('calText').textContent = `Set for ${set.out === 'bt' ? 'Bluetooth' : 'speaker or wired'}. You'll hear 20 beeps.`; $('calPad').textContent = 'Start'; $('calSave').hidden = true; show('cal'); };
  const pad = e => { e.preventDefault(); if (Cal.on) Cal.tap(stamp(e)); }; $('calPad').addEventListener('touchstart', e => { if (Cal.on) pad(e); }, { passive: false }); $('calPad').addEventListener('mousedown', e => { if (Cal.on) pad(e); }); $('calPad').onclick = () => { if (!Cal.on) { $('calSave').hidden = true; Cal.start(); } };
  $('calSave').onclick = () => { set[set.out] = Cal.val; keep(); settings(); show('settings'); toast('Timing saved.'); };
  document.addEventListener('visibilitychange', () => { if (document.hidden) { Game.pause(); Cal.stop(); Preview.stop(); } }); document.addEventListener('gesturestart', e => e.preventDefault()); document.addEventListener('dblclick', e => e.preventDefault());
}
async function offlineState() {
  const el = $('offline'), app = navigator.standalone || matchMedia('(display-mode:standalone)').matches, phone = /iPhone|iPad|Android/.test(navigator.userAgent); let framed = true; try { framed = self !== top; } catch (e) {}
  if (framed || !('serviceWorker' in navigator)) { el.textContent = 'This is the online preview. It needs internet to open.'; return; }
  try { await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready; const ok = await caches.match('index.html') || await caches.match('./');
    el.textContent = !ok ? '' : phone && !app ? 'Before adding songs: tap Share, then Add to Home Screen, and open Rhythm Tap from there.' : 'Saved on this device. Works in airplane mode.';
  } catch (e) { el.textContent = 'Not saved for offline yet. Reload on wifi.'; }
}
async function reload() {
  songs = []; ghosts = []; try { const all = (await Store.list()).sort(order); songs = all.filter(s => !s.missing); ghosts = all.filter(s => s.missing); } catch (e) { console.error(e); }
  // Skip a built-in song if the same file was already added by hand, so its scores stay with it.
  // A built-in song is stored here only to remember levels made from taps; its audio still comes with the app.
  for (const s of songs) if (s.file) { const t = TRACKS.find(t => t.sha === s.sha), p = PACK.find(p => p.sha === s.sha); Object.assign(s, t ? { file: t.file, hits: t.hits } : p && BUILTIN[p.id] || {}); delete s.added; }
  for (const p of PACK) if (BUILTIN[p.id] && !songs.some(s => s.sha === p.sha)) songs.push({ id: 'pack-' + p.id, pid: p.id, title: p.title, artist: p.artist, sha: p.sha, dur: p.dur, hook: p.hook, ...BUILTIN[p.id] });
  for (const t of TRACKS) if (!songs.some(s => s.sha === t.sha)) songs.push({ ...t, id: 'pack-' + t.id, pid: t.id });
  songs.push({ id: 'demo', title: 'Final Approach', artist: 'Practice track', map: Store.get('demoMap2', null) });
}
(async () => {
  bind(); await reload();
  document.fonts && document.fonts.load('800 20px Rubik'); document.fonts && document.fonts.load('20px "Lexend Exa"'); home(); offlineState();
})();
