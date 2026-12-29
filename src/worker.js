// خادم «متابعة المبالغ»: يحفظ التذكيرات والصور في مخزن واحد خلف كلمة مرور واحدة، ويرسل التنبيه اليومي.
import { DurableObject } from 'cloudflare:workers';
import { parse, money, plural } from '../public/parse.js';
import { FIRST } from './first.js';

const PATH = /^items\/[\w-]{1,80}$/;
const COOKIE = '__Host-visa', YEAR = 365 * 864e5;
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const DAY = 864e5, KSA = 3 * 36e5, IMAGE = /^image\/(jpeg|png|webp)$/, MAX = 1.9e6;
// خدمات التنبيه المعروفة فقط: Google وApple وMozilla وMicrosoft
const PUSH = /^(fcm\.googleapis\.com|([\w-]+\.)*push\.apple\.com|([\w-]+\.)*push\.services\.mozilla\.com|([\w-]+\.)*notify\.windows\.com)$/;
const random = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const hash = async s => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const json = (body, status = 200, headers = {}) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

export default {
  fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return new Response('Not found', { status: 404 });
    // الطلبات التي تغيّر شيئًا أو تفتح اتصالًا حيًا تُقبل من الصفحة نفسها فقط
    if (req.method !== 'GET' || req.headers.get('Upgrade')) {
      let from = ''; try { from = new URL(req.headers.get('Origin')).host; } catch {}
      if (from !== url.host) return json({ error: 'origin' }, 403);
    }
    return env.STORE.get(env.STORE.idFromName('main')).fetch(req);
  },
};

export class Store extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v);
      CREATE TABLE IF NOT EXISTS docs(path TEXT PRIMARY KEY, body TEXT NOT NULL, rev INTEGER NOT NULL, gone INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS docs_rev ON docs(rev);
      CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, seen INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS tries(ip TEXT, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS blobs(id TEXT PRIMARY KEY, type TEXT NOT NULL, data BLOB NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS subs(url TEXT PRIMARY KEY, sid TEXT NOT NULL);`);
    // كلمة المرور الأولى جاهزة من البداية، فلا يستطيع أحد أن يسبق صاحب الموقع إلى اختيارها
    if (!this.meta('pass')) for (const k of ['salt', 'pepper', 'pass']) this.put(k, FIRST[k]);
    ctx.blockConcurrencyWhile(async () => { if (await ctx.storage.getAlarm() === null) await ctx.storage.setAlarm(this.next()); });
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }
  meta(k) { return this.sql.exec('SELECT v FROM meta WHERE k=?', k).toArray()[0]?.v; }
  put(k, v) { this.sql.exec('INSERT INTO meta VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, v); }

  async fetch(req) {
    const route = req.method + ' ' + new URL(req.url).pathname.slice(5);
    const cookie = (req.headers.get('Cookie') || '').split(/;\s*/).find(c => c.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
    const sid = cookie && await hash(cookie);
    const seen = sid && this.sql.exec('SELECT seen FROM sessions WHERE id=?', sid).toArray()[0]?.seen;
    const auth = !!seen && Date.now() - seen < YEAR;

    if (route === 'GET state') return json({ auth, setup: !this.meta('pass') || await this.resetOpen(), code: await this.resetOpen(), salt: this.meta('salt') || '' });

    const blob = route.match(/^(GET|POST) blob\/([0-9a-f]{32})$/);
    if (blob) return auth ? this.blob(req, blob[1], blob[2]) : json({ error: 'auth' }, 401);

    let body = {};
    if (req.method === 'POST') {
      const text = await req.text();
      if (text.length > 4e6) return json({ error: 'large' }, 413);
      try { body = JSON.parse(text || '{}'); } catch {}
      if (!isObject(body)) return json({ error: 'body' }, 400);
    }
    if (route === 'POST setup') return this.setup(req, body);
    if (route === 'POST login') return this.login(req, body);
    if (!auth) return json({ error: 'auth' }, 401);

    if (route === 'GET live') {
      if (req.headers.get('Upgrade') !== 'websocket') return json({ error: 'upgrade' }, 426);
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server, [sid]);
      return new Response(null, { status: 101, webSocket: client });
    }
    if (route === 'POST sync') return this.sync(body, sid);
    if (route === 'GET due') return json(this.due());
    if (route === 'GET push') return json({ key: (await this.vapid()).pub, hour: this.hour() });
    if (route === 'POST push') {
      let u; try { u = new URL(body.url); } catch {}
      if (u?.protocol !== 'https:' || !PUSH.test(u.hostname) || u.port || body.url.length > 1000) return json({ error: 'url' }, 400);
      this.put('site', new URL(req.url).origin);
      this.sql.exec('INSERT INTO subs VALUES(?,?) ON CONFLICT(url) DO UPDATE SET sid=excluded.sid', body.url, sid);
      return json({ ok: true, sent: body.test ? await this.push(body.url) : null });
    }
    if (route === 'POST hour') {
      if (!Number.isInteger(body.hour) || body.hour < 0 || body.hour > 23) return json({ error: 'hour' }, 400);
      this.put('hour', body.hour); await this.ctx.storage.setAlarm(this.next()); return json({ ok: true });
    }
    if (route === 'POST logout') { this.end('id=?', sid); return json({ ok: true }, 200, { 'Set-Cookie': `${COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0` }); }
    if (route === 'POST password') {
      if (this.blocked(req)) return json({ error: 'wait' }, 429);
      if (!await this.matches(body.old)) { this.failed(req); return json({ error: 'wrong' }, 403); }
      if (!await this.setPass(body)) return json({ error: 'key' }, 400);
      this.end('id<>?', sid); return json({ ok: true });
    }
    return json({ error: 'route' }, 404);
  }

  /* ---- الدخول: المتصفح يشتق المفتاح من كلمة المرور (PBKDF2) ولا يرسل الكلمة نفسها ---- */
  async resetOpen() { return !!this.env.RESET_CODE && this.meta('reset') !== await hash(this.env.RESET_CODE); }
  async matches(key) { return typeof key === 'string' && !!this.meta('pass') && await hash(this.meta('pepper') + key) === this.meta('pass'); }
  async setPass({ key, salt }) {
    if (!/^[0-9a-f]{64}$/.test(key) || !/^[0-9a-f]{32}$/.test(salt)) return false;
    const pepper = random(16), pass = await hash(pepper + key);
    this.ctx.storage.transactionSync(() => { this.put('pepper', pepper); this.put('salt', salt); this.put('pass', pass); });
    return true;
  }
  async setup(req, body) {
    const reset = await this.resetOpen();
    if (this.blocked(req)) return json({ error: 'wait' }, 429);
    if (reset ? body.code !== this.env.RESET_CODE : !!this.meta('pass')) { this.failed(req); return json({ error: reset ? 'code' : 'done' }, 403); }
    if (!await this.setPass(body)) return json({ error: 'key' }, 400);
    if (reset) { this.put('reset', await hash(this.env.RESET_CODE)); this.end('1=1'); }
    return this.open();
  }
  async login(req, body) {
    if (this.blocked(req)) return json({ error: 'wait' }, 429);
    if (!await this.matches(body.key)) { this.failed(req); return json({ error: 'wrong' }, 403); }
    return this.open();
  }
  async open() {
    const token = random(32), id = await hash(token), now = Date.now();
    this.sql.exec('DELETE FROM sessions WHERE seen<?', now - YEAR);
    this.sql.exec('INSERT INTO sessions VALUES(?,?)', id, now);
    return json({ ok: true }, 200, { 'Set-Cookie': `${COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=34560000` });
  }
  end(where, ...args) {
    for (const { id } of this.sql.exec('SELECT id FROM sessions WHERE ' + where, ...args).toArray()) {
      for (const ws of this.ctx.getWebSockets(id)) try { ws.close(4001, 'auth'); } catch {}
      this.sql.exec('DELETE FROM sessions WHERE id=?', id); this.sql.exec('DELETE FROM subs WHERE sid=?', id);
    }
  }
  ip(req) { return req.headers.get('CF-Connecting-IP') || ''; }
  blocked(req) {
    this.sql.exec('DELETE FROM tries WHERE at<?', Date.now() - 9e5);
    const n = this.sql.exec('SELECT count(*) a, sum(ip=?) b FROM tries', this.ip(req)).one();
    return n.a >= 100 || n.b >= 8;
  }
  failed(req) { this.sql.exec('INSERT INTO tries VALUES(?,?)', this.ip(req), Date.now()); }

  /* ---- المزامنة: ترسل الصفحة ما لديها وتستلم كل ما تغيّر بعد آخر رقم وصلها ---- */
  sync({ since, ops }, sid) {
    ops = Array.isArray(ops) ? ops : []; since = Number.isInteger(since) ? since : 0;
    const bad = []; let rev = this.meta('rev') || 0; const before = rev;
    this.ctx.storage.transactionSync(() => {
      ops.forEach((o, i) => {
        const data = isObject(o?.data) ? JSON.stringify(o.data) : null;
        if (!PATH.test(o?.path) || !['set', 'merge', 'delete'].includes(o.op) || (o.op !== 'delete' && (!data || data.length > 1e5))) return bad.push(i);
        rev++;
        if (o.op === 'set') this.sql.exec('INSERT INTO docs VALUES(?,?,?,0) ON CONFLICT(path) DO UPDATE SET body=excluded.body, rev=excluded.rev, gone=0', o.path, data, rev);
        if (o.op === 'merge') this.sql.exec('UPDATE docs SET body=json_patch(body,?), rev=? WHERE path=? AND gone=0', data, rev, o.path);
        if (o.op === 'delete') this.sql.exec("UPDATE docs SET body='{}', rev=?, gone=1 WHERE path=? AND gone=0", rev, o.path);
      });
      if (rev !== before) this.put('rev', rev);
      this.sql.exec('UPDATE sessions SET seen=? WHERE id=? AND seen<?', Date.now(), sid, Date.now() - 864e5);
    });
    if (rev !== before) for (const ws of this.ctx.getWebSockets()) try { ws.send(String(rev)); } catch {}
    const full = !since || since > before;
    const docs = this.sql.exec(full ? 'SELECT path, body, gone FROM docs WHERE gone=0 AND rev>?' : 'SELECT path, body, gone FROM docs WHERE rev>?', full ? 0 : since).toArray().map(d => [d.path, d.gone ? null : JSON.parse(d.body)]);
    return json({ rev, full, docs, bad });
  }

  /* ---- الصور ---- */
  async blob(req, method, id) {
    if (method === 'GET') {
      const b = this.sql.exec('SELECT type, data FROM blobs WHERE id=?', id).toArray()[0];
      return b ? new Response(b.data, { headers: { 'Content-Type': b.type, 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" } }) : json({ error: 'missing' }, 404);
    }
    const type = req.headers.get('Content-Type') || '';
    if (!IMAGE.test(type)) return json({ error: 'type' }, 415);
    if (Number(req.headers.get('Content-Length')) > MAX) return json({ error: 'large' }, 413);
    const data = await req.arrayBuffer();
    if (!data.byteLength || data.byteLength > MAX) return json({ error: 'large' }, 413);
    this.sql.exec('INSERT INTO blobs VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING', id, type, data, Date.now());
    return json({ ok: true });
  }

  /* ---- التنبيه: كل يوم بما حان موعده ولم يُسدد، والخامسة عصرًا إن بقي ما لم يُرسل. لا تمر أي بيانات عبر خدمة التنبيه، بل يسأل الجهاز الخادم عنها ---- */
  hour() { return this.meta('hour') ?? 11; }
  next(now = Date.now()) {
    const day = Math.floor((now + KSA) / DAY) * DAY - KSA, at = [];
    for (const d of [0, DAY]) for (const h of [this.hour(), 17]) at.push(day + d + h * 36e5);
    return Math.min(...at.filter(t => t > now + 1000));
  }
  due() {
    const l = this.sql.exec("SELECT body FROM docs WHERE gone=0 AND path LIKE 'items/%'").toArray().map(d => JSON.parse(d.body)).filter(d => !d.paidAt && !d.deletedAt)
      .map(d => ({ ...d, late: Math.floor((Date.now() + KSA) / DAY) - Math.floor(((d.dueAt || d.createdAt || Date.now()) + KSA) / DAY) })).filter(d => d.late >= 0 || d.sentAt);
    const sum = l.reduce((s, d) => s + (parse(String(d.text || '')).amount || 0), 0), unsent = l.filter(d => !d.sentAt).length;
    const old = Math.max(0, ...l.map(d => d.late));
    return { count: l.length, unsent,
      title: l.length ? `${plural(l.length, 'مبلغ واحد حان سداده', 'مبلغان حان سدادهما', 'مبالغ حان سدادها', 'مبلغًا حان سدادها', 'مبلغ حان سدادها')}: ${money(sum)} ريال` : 'لا توجد مبالغ حان موعدها',
      body: [unsent && `${unsent} لم تُرسل بعد`, old > 0 && 'أقدمها متأخر ' + plural(old, 'يومًا', 'يومين', 'أيام', 'يومًا', 'يوم')].filter(Boolean).join('، ') };
  }
  async vapid() {
    let k = this.meta('vapid');
    if (!k) {
      const p = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      k = JSON.stringify({ jwk: await crypto.subtle.exportKey('jwk', p.privateKey), pub: b64(await crypto.subtle.exportKey('raw', p.publicKey)) });
      if (this.meta('vapid')) k = this.meta('vapid'); else this.put('vapid', k);
    }
    return JSON.parse(k);
  }
  async push(url) {
    const { jwk, pub } = await this.vapid(), enc = o => b64(new TextEncoder().encode(JSON.stringify(o)));
    const head = enc({ typ: 'JWT', alg: 'ES256' }) + '.' + enc({ aud: new URL(url).origin, exp: Math.floor(Date.now() / 1000) + 43200, sub: this.meta('site') });
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    const jwt = head + '.' + b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(head)));
    for (let i = 0; i < 3; i++) {
      let status = 0;
      try { status = (await fetch(url, { method: 'POST', headers: { Authorization: `vapid t=${jwt}, k=${pub}`, TTL: '43200', Urgency: 'high', 'Content-Length': '0' }, signal: AbortSignal.timeout(10000) })).status; } catch {}
      if (status >= 200 && status < 300) return true;
      if (status === 404 || status === 410) { this.sql.exec('DELETE FROM subs WHERE url=?', url); return false; }
      if (status >= 400 && status < 500 && status !== 429) { console.error('push', status); return false; }
      await new Promise(r => setTimeout(r, 2000 * (i + 1)));
    }
    return false;
  }
  async alarm() {
    await this.ctx.storage.setAlarm(this.next());
    const { count, unsent } = this.due(), morning = Math.floor(((Date.now() + KSA) % DAY) / 36e5) !== 17 || this.hour() === 17;
    if (morning ? count : unsent) await Promise.all(this.sql.exec('SELECT url FROM subs').toArray().map(s => this.push(s.url)));
    // الصور التي لم يعد أي تذكير يستعملها منذ شهر
    this.sql.exec("DELETE FROM blobs WHERE at<? AND NOT EXISTS (SELECT 1 FROM docs WHERE gone=0 AND instr(docs.body, blobs.id)>0)", Date.now() - 30 * DAY);
  }
  webSocketMessage() {}
  webSocketClose(ws, code) { try { ws.close(code === 1005 || code === 1006 ? 1000 : code); } catch {} }
  webSocketError() {}
}
