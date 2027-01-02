// Backup: one file with the scores, taps, levels and settings, and the songs too if wanted. 'RTBK', the size of a list, the list, then the covers and MP3s in order.
'use strict';
const Backup = (() => {
  const el = id => document.getElementById(id), KEEP = /^(best|take|prac)\./; let file = null;
  const local = () => { const o = {}; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith('redeye.')) { const n = k.slice(7); if (KEEP.test(n) || ['settings', 'sort', 'previews'].includes(n)) o[n] = Store.get(n, null); } } } catch (e) {} return o; };
  // Songs that a small backup knows about, but whose MP3 isn't on this phone yet. They wait here until it is added.
  const metas = () => Store.list();
  async function make(withSongs, progress) {
    const list = (await metas()).filter(s => !s.file || s.map), head = [], parts = []; let i = 0;
    for (const s of list) { const { art, artUrl, ...m } = s, e = { ...m, hand: m.hand || undefined, artType: art && art.data ? art.type : undefined, artSize: 0, size: 0 }; if (art && art.data) { const b = new Blob([art.data]); e.artSize = b.size; parts.push(b); } if (withSongs && !s.missing && !s.file) { const d = await Store.audio(s.id); if (d) { const b = new Blob([d]); e.size = b.size; parts.push(b); } } head.push(e); progress(++i / list.length); }
    const j = new TextEncoder().encode(JSON.stringify({ v: 1, made: Date.now(), local: local(), songs: head })), h = new ArrayBuffer(8), v = new DataView(h); 'RTBK'.split('').forEach((c, k) => v.setUint8(k, c.charCodeAt(0))); v.setUint32(4, j.length, true);
    const d = new Date(), name = `Rhythm Tap backup ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.bin`; return new File([h, j, ...parts], name, { type: 'application/octet-stream' });
  }
  async function restore(f) {
    const n = new DataView(await f.slice(4, 8).arrayBuffer()).getUint32(0, true); if (8 + n > f.size) throw new Error('short'); const b = JSON.parse(await f.slice(8, 8 + n).text()); if (b.v !== 1) throw new Error('version'); if (f.size !== 8 + n + b.songs.reduce((q, e) => q + e.artSize + e.size, 0)) throw new Error('short');
    const have = await metas(), ids = {}; let at = 8 + n, i = 0, added = 0, levels = 0, waiting = 0;
    for (const e of b.songs) {
      busy('Restoring your backup', e.title, ++i / b.songs.length); const { artType, artSize, size, missing, ...m } = e, art = artSize ? { type: artType, data: await f.slice(at, at + artSize).arrayBuffer() } : undefined; at += artSize; const data = size ? await f.slice(at, at + size).arrayBuffer() : null; at += size; if (art) m.art = art;
      const old = have.find(s => s.sha && s.sha === m.sha) || songs.find(s => s.sha && s.sha === m.sha);
      if (old) { ids[m.id] = old.id; const mine = old.map && old.map.by === 'taps', theirs = m.map && m.map.by === 'taps', up = {}; if (theirs && !mine) { up.map = m.map; levels++; } if (m.hand && !(old.hand && old.hand.rev >= m.hand.rev)) { up.hand = m.hand; if (!mine && !up.map) up.map = undefined; } if (old.missing && data) { up.missing = undefined; added++; } if (Object.keys(up).length) await Store.save(plain({ ...old, ...up }), old.missing && data ? data : undefined); if (old.missing && !data) waiting++; }
      else if (m.file) { if (m.map) { await Store.save(m); levels++; } } else if (data) { await Store.save(m, data); added++; if (m.map && m.map.by === 'taps') levels++; } else { await Store.save({ ...m, missing: true }); waiting++; }
    }
    let scores = 0; for (const [k, v] of Object.entries(b.local || {})) { const q = k.match(/^(best|take|prac)\.(.+?)(\.(?:hard|extreme|nightmare))?$/); if (!q) { if (Store.get(k, null) === null) Store.set(k, v); continue; } const id = ids[q[2]] || q[2], key = q[1] + '.' + id + (q[3] || ''), now = Store.get(key, null); if (q[1] === 'best') { if (!v) continue; if (!now || v.score > now.score) { Store.set(key, v); scores++; } } else if (!now) Store.set(key, v); }
    Object.assign(set, Store.get('settings', {})); await reload(); return { added, levels, scores, waiting };
  }
  const size = n => n < 1e6 ? Math.max(1, Math.round(n / 1e3)) + ' KB' : Math.round(n / 1e6) + ' MB';
  function labels() { const t = Store.get('backupAt', 0); el('kLast').textContent = t ? `Last backup ${new Date(t).toLocaleDateString()}` : 'No backup yet'; el('kSave').hidden = !file; if (file) el('kSave').textContent = `Save the file (${size(file.size)})`; el('kMake').hidden = !!file; }
  function bind() {
    el('kSongs').onchange = () => { file = null; labels(); };
    el('kMake').onclick = async () => { const all = el('kSongs').checked; try { busy('Making your backup', 'Keep the game open', 0); file = await make(all, p => busy('Making your backup', 'Keep the game open', p)); show('settings'); settings(); el('kSave').scrollIntoView({ block: 'center' }); } catch (e) { console.error(e); file = null; show('settings'); settings(); toast(all ? 'The backup couldn\u2019t be made. Turn off Include the songs and try again.' : 'The backup couldn\u2019t be made. Try again.'); } };
    // Saving needs its own tap, or phones refuse to open the share sheet.
    el('kSave').onclick = async () => { const f = file, done = () => { file = null; Store.set('backupAt', Date.now()); labels(); }; if (navigator.canShare && navigator.canShare({ files: [f] })) { try { await navigator.share({ files: [f] }); done(); toast('Backup saved.'); } catch (e) { if (e.name !== 'AbortError') down(f, done); } } else down(f, done); };
    const down = (f, done) => { const a = document.createElement('a'), u = URL.createObjectURL(f); a.href = u; a.download = f.name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); done(); };
    el('kBack').onclick = () => { Sound.wake(); el('file').click(); };
  }
  return { bind, labels, make, restore };
})();
