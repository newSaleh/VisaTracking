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
