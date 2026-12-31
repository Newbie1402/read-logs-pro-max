'use strict';
/* So sánh 2 JSON theo cấu trúc → danh sách dòng [trái, phải, loại], loại: '' | 'chg' | 'del' | 'add' */

// số nguyên vượt 2^53 giữ dạng chữ gốc, nếu không 2 ID dài khác nhau sẽ bị báo là giống
function parseJsonExact(text) {
  return JSON.parse(text, (k, v, ctx) =>
    (typeof v === 'number' && Math.abs(v) > Number.MAX_SAFE_INTEGER && ctx ? ctx.source : v));
}

// giữ đúng cách viết số trong bản gốc (ID dài, 1.10) khi in lại; số bị đổi thành object đặc biệt nên chỉ dùng để in
function parseJsonRaw(text) {
  return JSON.parse(text, (k, v, ctx) =>
    (typeof v === 'number' && ctx && JSON.rawJSON && String(v) !== ctx.source ? JSON.rawJSON(ctx.source) : v));
}

// shortcut: mảng so theo vị trí, chèn 1 phần tử ở đầu làm lệch các phần tử sau; đổi sang LCS khi cần
function diffJson(a, b) {
  const rows = [];
  const kind = (v) => (Array.isArray(v) ? '[]' : v && typeof v === 'object' ? '{}' : '');
  const walk = (label, x, y, pad) => {
    const lines = (v) => (label + JSON.stringify(v, null, 2)).split('\n').map((l) => pad + l);
    const k = kind(x);
    if (x === undefined) { lines(y).forEach((l) => rows.push([null, l, 'add'])); return; }
    if (y === undefined) { lines(x).forEach((l) => rows.push([l, null, 'del'])); return; }
    if (!k || k !== kind(y)) {
      const l = lines(x), r = lines(y);
      for (let i = 0; i < Math.max(l.length, r.length); i++) rows.push([l[i] ?? null, r[i] ?? null, x === y ? '' : 'chg']);
      return;
    }
    rows.push([pad + label + k[0], pad + label + k[0], '']);
    const get = (o, key) => (Object.hasOwn(o, key) ? o[key] : undefined);
    for (const key of new Set([...Object.keys(x), ...Object.keys(y)])) {
      walk(k === '[]' ? '' : JSON.stringify(key) + ': ', get(x, key), get(y, key), pad + '  ');
    }
    rows.push([pad + k[1], pad + k[1], '']);
  };
  walk('', a, b, '');
  return rows;
}

if (typeof module !== 'undefined') module.exports = { parseJsonExact, parseJsonRaw, diffJson };
