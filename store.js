// Songs live only on this phone, in IndexedDB. If that is blocked, they last until the page closes.
'use strict';
const Store = (() => {
  let db = null; const mem = { meta: new Map(), audio: new Map() };
  const ready = new Promise(res => {
    try { const r = indexedDB.open('redeye', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('meta', { keyPath: 'id' }); r.result.createObjectStore('audio'); };
      r.onsuccess = () => { db = r.result; res(); }; r.onerror = () => res(); r.onblocked = () => res();
    } catch (e) { res(); }
  });
  const run = async (stores, mode, fn) => { await ready; return new Promise((ok, no) => { const t = db.transaction(stores, mode), q = fn(t); t.oncomplete = () => ok(q && q.result); t.onerror = t.onabort = () => no(t.error || new Error('storage')); }); };
  return {
    lasting: async () => { await ready; return !!db; },
    list: async () => { await ready; return db ? run(['meta'], 'readonly', t => t.objectStore('meta').getAll()) : [...mem.meta.values()]; },
    audio: async id => { await ready; return db ? run(['audio'], 'readonly', t => t.objectStore('audio').get(id)) : mem.audio.get(id).slice(0); },
    save: async (meta, audio) => { await ready; if (!db) { mem.meta.set(meta.id, meta); if (audio) mem.audio.set(meta.id, audio); return; }
      return run(['meta', 'audio'], 'readwrite', t => { t.objectStore('meta').put(meta); if (audio) t.objectStore('audio').put(audio, meta.id); }); },
    remove: async id => { await ready; if (!db) { mem.meta.delete(id); mem.audio.delete(id); return; } return run(['meta', 'audio'], 'readwrite', t => { t.objectStore('meta').delete(id); t.objectStore('audio').delete(id); }); },
    get: (k, d) => { try { const v = localStorage.getItem('redeye.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: (k, v) => { try { localStorage.setItem('redeye.' + k, JSON.stringify(v)); } catch (e) {} },
  };
})();
