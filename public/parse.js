// قراءة المبلغ واسم المحادثة من نص التذكير. تستعملها الصفحة، ويستعملها الخادم لنص التنبيه اليومي
export const lat = s => s.replace(/[٠-٩]/g, d => d.charCodeAt(0) - 1632).replace(/[۰-۹]/g, d => d.charCodeAt(0) - 1776).replace(/٫/g, '.').replace(/(\d)[٬،](?=\d{3})/g, '$1,');
const N = '(\\d[\\d,]*(?:\\.\\d+)?)', R1 = new RegExp('مبلغ[^\\d\\n]{0,15}' + N), R2 = new RegExp(N + '\\s*(?:ريال|ر\\.?\\s?س|SAR)', 'i'), R3 = /(?<![\d,.])(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d{1,6}(?:\.\d+)?)(?![\d,])/;
export function parse(text) {
  const t = lat(text), m = t.match(R1) || t.match(R2) || t.match(R3), amount = m ? parseFloat(m[1].replace(/,/g, '')) : null;
  const c = t.match(/محادث[ةه]\s*:?\s*([^\n]+)/), chat = c ? c[1].trim() : '';
  const kind = t.split(/مبلغ|محادث[ةه]|\d|\n/)[0].replace(/[\s:\-–،]+$/, '').trim();
  return { amount, chat, kind: kind || 'أخرى' };
}
export const money = n => n.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });
export const plural = (n, one, two, few, many, hund) => n === 1 ? one : n === 2 ? two : n % 100 >= 3 && n % 100 <= 10 ? n + ' ' + few : n % 100 >= 11 ? n + ' ' + many : n + ' ' + hund;

/* الموعد في آخر النص: 2027-01-16، أو 1/16/27 كما يكتبه الهاتف (شهر/يوم)، أو 16/1/2027 (يوم/شهر). يعيد النص دون الموعد */
export function takeDate(line) {
  const m = lat(line).match(/^([\s\S]*?)[\s،,(\-–]*(?:موعد[هة]?\s*:?\s*)?(?<![\d/])(\d{1,4})[/\-](\d{1,2})[/\-](\d{4}|\d{2})(?:[,،]?\s*\d{1,2}:\d{2}\s*(?:AM|PM|ص|م)?)?\)?\s*$/i);
  if (!m) return { text: line, due: null };
  let [y, mo, d] = m[2].length === 4 ? [+m[2], +m[3], +m[4]] : m[4].length === 2 ? [2000 + +m[4], +m[2], +m[3]] : [+m[4], +m[3], +m[2]];
  if (mo > 12 && d <= 12) [mo, d] = [d, mo];
  const t = new Date(y, mo - 1, d, 12);
  if (y < 2020 || y > 2100 || t.getMonth() !== mo - 1 || t.getDate() !== d) return { text: line, due: null };
  return { text: line.slice(0, m[1].length).trim(), due: t.getTime() };
}

/* النص كما يُرسل للآخرين: «محادثة فلان» تذكير لصاحب التطبيق وحده، فلا تخرج في رسالة ولا صورة ولا تقرير ولا اسم ملف */
export function outgoing(text) {
  const cut = end => text.replace(new RegExp('[\\s،,(\\-–]*(?:(?:في|من|على)\\s+)?[وب]?(?:ال|لل)?محادث[ةه](?![ء-ي])[^\\n]*?(?=' + end + ')', 'g'), ' ').split('\n').map(l => l.replace(/\s{2,}/g, ' ').trim()).filter(Boolean).join('\n');
  const { amount } = parse(text); let t = cut('مبلغ|\\n|$');
  if (parse(t).amount !== amount) t = cut('مبلغ|[\\d٠-٩۰-۹]|\\n|$'); // المبلغ مكتوب بعد الاسم دون كلمة «مبلغ»
  return t || (amount != null ? `مبلغ ${money(amount)} ريال` : 'مبلغ مرتجع');
}
