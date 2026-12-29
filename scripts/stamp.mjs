// يكتب ملفات التطبيق وبصماتها في sw.js، فيعرف الجهاز أن إصدارًا جديدًا وصل كاملًا. شغّله قبل كل commit يغيّر public/
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
const dir = new URL('../public/', import.meta.url), sha = b => createHash('sha256').update(b).digest('hex');
const files = Object.fromEntries(readdirSync(dir, { recursive: true }).map(f => f.replaceAll('\\', '/')).filter(f => /\.(html|css|js|png|webmanifest|woff2)$/.test(f) && f !== 'sw.js').sort()
  .map(f => ['/' + (f === 'index.html' ? '' : f), sha(readFileSync(new URL(f, dir))).slice(0, 16)]));
const at = new URL('sw.js', dir), list = JSON.stringify(files), sw = readFileSync(at, 'utf8').replace(/FILES = \{.*?\};/s, `FILES = ${list};`).replace(/VERSION = '[^']*'/, "VERSION = ''");
writeFileSync(at, sw.replace("VERSION = ''", `VERSION = '${sha(sw).slice(0, 10)}'`));
