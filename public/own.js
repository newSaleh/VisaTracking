// دخول بكلمة مرور، ومزامنة بين الأجهزة، وعمل كامل دون إنترنت. كل تعديل يُحفظ في الجهاز فورًا ثم يُرسل إلى الخادم
const DOCS = 'vt-docs', OUT = 'vt-o-', IN = 'vt-in';
const copy = v => v === undefined ? v : JSON.parse(JSON.stringify(v));
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const patch = (a, b) => { a = isObject(a) ? a : {}; for (const k in b) { if (b[k] === null) delete a[k]; else a[k] = isObject(b[k]) ? patch(a[k], b[k]) : b[k]; } return a; };
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');

export async function call(route, body) {
  const r = await fetch('/api/' + route, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw { code: d.error || 'server', status: r.status };
  return d;
}
async function derive(password, salt) {
  const raw = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt: Uint8Array.from(salt.match(/../g), x => parseInt(x, 16)) }, raw, 256));
}
const newSalt = () => hex(crypto.getRandomValues(new Uint8Array(16)));

export const account = {
  state: () => call('state'),
  async setup(password, code) { const salt = newSalt(); await call('setup', { salt, key: await derive(password, salt), code }); },
  async login(password) { const { salt } = await call('state'); await call('login', { key: await derive(password, salt || newSalt()) }); },
  async change(old, password) { const { salt } = await call('state'), next = newSalt(); await call('password', { old: await derive(old, salt), salt: next, key: await derive(password, next) }); },
  async logout() { await call('logout', {}); await forget(); location.reload(); },
};
const waiting = () => Object.keys(localStorage).filter(k => k.startsWith(OUT)).sort();
export const pending = () => waiting().length;
async function forget() {
  for (const k of [...waiting(), DOCS, IN, 'draft']) localStorage.removeItem(k);
  await Promise.allSettled([caches.delete('visa-img'), idb('readwrite', o => o.clear())]);
}
/* مخزن الجهاز للصور: ما لم يُرفع بعد (b-…) وصور المسودة */
export const idb = (mode, fn) => new Promise((ok, no) => {
  // ذاكرة المتصفح قد لا ترد أبدًا في بعض الأجهزة، فلا ننتظر فتحها أكثر من 4 ثوانٍ
  let late = false; const timer = setTimeout(() => { late = true; no(new Error('idb')); }, 4000);
  const o = indexedDB.open('visa', 1); o.onupgradeneeded = () => o.result.createObjectStore('d'); o.onerror = () => { clearTimeout(timer); no(o.error); };
  o.onsuccess = () => { clearTimeout(timer); if (late) return o.result.close(); const t = o.result.transaction('d', mode), q = fn(t.objectStore('d')); t.oncomplete = () => { ok(q?.result); o.result.close(); }; t.onerror = t.onabort = () => { no(t.error); o.result.close(); }; };
});
const local = new Map(); // صور هذه الجلسة: id -> { url, blob }
export const pic = id => local.get(id)?.url || '/api/blob/' + encodeURIComponent(id);
export async function blobOf(id) { if (local.has(id)) return local.get(id).blob; const r = await fetch(pic(id)); if (!r.ok) throw new Error('image ' + r.status); return r.blob(); }
export async function keep(blob) {
  const id = newSalt(); await idb('readwrite', o => o.put({ type: blob.type, data: blob }, 'b-' + id)); // قبل أي تأكيد للمستخدم
  local.set(id, { url: URL.createObjectURL(blob), blob }); return id;
}
async function upload() {
  let left = 0;
  for (const k of (await idb('readonly', o => o.getAllKeys()).catch(() => []))) {
    if (!String(k).startsWith('b-')) continue;
    const b = await idb('readonly', o => o.get(k)); if (!b) continue;
    const r = await fetch('/api/blob/' + k.slice(2), { method: 'POST', headers: { 'Content-Type': b.type }, body: b.data, signal: AbortSignal.timeout(60000) });
    if (r.status === 401) throw { code: 'auth', status: 401 };
    if (r.ok) await idb('readwrite', o => o.delete(k)); else left++;
  }
  return left;
}

/* gate(): يُظهر شاشة الدخول وينتهي عند النجاح. status(state, n): حالة المزامنة. lost(): رفض الخادم تعديلًا */
export async function connect({ gate, status, lost }) {
  let docs = {}, rev = 0, fresh = false, view = {}, seq = 0;
  const listeners = new Set();
  try { const c = JSON.parse(localStorage.getItem(DOCS)); if (c?.rev) ({ docs, rev } = c); } catch {}

  const read = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  const apply = (all, o) => { if (o.op === 'set') all[o.path] = copy(o.data); else if (o.op === 'delete') delete all[o.path]; else if (all[o.path]) all[o.path] = patch(copy(all[o.path]), o.data); };
  function refresh() {
    view = { ...docs }; for (const k of waiting()) { const o = read(k); if (o) apply(view, o); }
    listeners.forEach(f => f());
  }
  function queue(o) {
    localStorage.setItem(OUT + String(Date.now()).padStart(15, '0') + '-' + String(seq++).padStart(6, '0') + '-' + Math.random().toString(36).slice(2, 7), JSON.stringify(o));
    refresh(); sync();
  }

  let running = false, again = false, retry, wait = 2000;
  // صفحة أخرى مجمّدة في الخلفية قد تحجز المزامنة، فلا ننتظرها أكثر من 4 ثوانٍ
  async function lock(f) {
    if (!navigator.locks) return f();
    let began = false; const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 4000);
    try { return await navigator.locks.request('vt-sync', { signal: stop.signal }, () => { began = true; clearTimeout(timer); return f(); }); }
    catch (e) { if (began) throw e; return f(); } finally { clearTimeout(timer); }
  }
  let left = 0;
  async function round() {
    // أول مرة: التذكيرات قبل أي شيء آخر، ثم تُرفع الصور والتعديلات في الجولة التالية
    const first = !fresh; if (first) again = true;
    let down; if (!first) try { left = await upload(); } catch (e) { if (e?.status === 401) throw e; down = e; } // تعثّر صورة لا يوقف حفظ التذكيرات
    const keys = first ? [] : waiting().slice(0, 100), ops = keys.map(read);
    const r = await call('sync', { since: rev, ops });
    if (r.full) docs = {};
    for (const [p, b] of r.docs) if (b) docs[p] = b; else delete docs[p];
    rev = r.rev; keys.forEach(k => localStorage.removeItem(k)); fresh = true;
    try { localStorage.setItem(DOCS, JSON.stringify({ rev, docs })); } catch { localStorage.removeItem(DOCS); }
    if (r.bad.length) lost(r.bad.length);
    if (r.docs.length || r.full || keys.length) refresh();
    if (down) throw down;
  }
  async function sync() {
    if (running) { again = true; return; }
    running = true; clearTimeout(retry); if (pending()) status('busy', pending());
    try { do { again = false; await lock(round); } while (again || pending()); wait = 2000; status(left ? 'off' : 'ok', left); live(); }
    catch (e) {
      if (e?.status === 401) { localStorage.removeItem(IN); socket?.close(); await gate(); localStorage.setItem(IN, '1'); running = false; return await sync(); }
      status('off', pending()); retry = setTimeout(sync, wait); wait = Math.min(wait * 2, 60000);
    } finally { running = false; }
  }
  let socket, reopen = 3000;
  function live() {
    if (document.hidden || (socket && socket.readyState < 2)) return;
    let s; try { s = socket = new WebSocket(location.origin.replace(/^http/, 'ws') + '/api/live'); } catch { return; }
    s.onopen = () => reopen = 3000;
    s.onmessage = e => { if (e.data !== 'pong' && Number(e.data) !== rev) sync(); };
    s.onclose = () => { if (socket !== s) return; socket = null; setTimeout(() => { if (!document.hidden) sync(); }, reopen); reopen = Math.min(reopen * 2, 60000); };
  }
  addEventListener('online', () => sync());
  addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
  addEventListener('storage', e => { if (e.key?.startsWith(OUT)) { refresh(); if (e.newValue) sync(); } });
  setInterval(() => { if (!document.hidden) { try { socket?.readyState === 1 && socket.send('ping'); } catch {} sync(); } }, 60000);

  if (localStorage.getItem(IN) !== '1') { await gate(); localStorage.setItem(IN, '1'); }
  refresh(); sync(); navigator.storage?.persist?.();
  (async () => {
    let n = 0;
    for (const k of await idb('readonly', o => o.getAllKeys())) if (String(k).startsWith('b-') && !local.has(k.slice(2))) { const b = await idb('readonly', o => o.get(k)); if (b) { local.set(k.slice(2), { url: URL.createObjectURL(b.data), blob: b.data }); n++; } }
    if (n) refresh();
  })().catch(() => {});

  const snap = p => ({ id: p.split('/')[1], exists: p in view, data: () => copy(view[p]), metadata: { fromCache: !(fresh || rev) } });
  const listen = f => { listeners.add(f); queueMicrotask(f); return () => listeners.delete(f); };
  return {
    doc: path => ({
      set: async data => queue({ op: 'set', path, data }), update: async data => queue({ op: 'merge', path, data }), delete: async () => queue({ op: 'delete', path }),
      onSnapshot: f => listen(() => f(snap(path))),
    }),
    collection: name => ({ onSnapshot: f => listen(() => { const d = Object.keys(view).filter(p => p.startsWith(name + '/')).map(snap); f({ docs: d, size: d.length, metadata: { fromCache: !(fresh || rev) } }); }) }),
  };
}
