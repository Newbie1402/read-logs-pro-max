'use strict';
/* Sửa JSON lỗi nhẹ: thiếu / dư ngoặc, dấu phẩy, chuỗi bị cắt ở cuối. Không đoán giá trị bị thiếu. */

// → { text, notes } nếu sửa xong là JSON hợp lệ, ngược lại null
function fixJson(src) {
  const CLOSE = { '{': '}', '[': ']' };
  const tokenRe = /\s+|"(?:\\[^]|[^"\\])*"?|[{}[\],:]|[^\s{}[\],:"]+/g;
  const keyRe = /\s*"(?:\\[^]|[^"\\])*"\s*:/y;
  const nextKeyRe = /\s*,\s*"(?:\\[^]|[^"\\])*"\s*:/y;
  const at = (re, i) => { re.lastIndex = i; return re.test(src); };
  const stack = [], out = [], notes = [];
  const end = src.trimEnd().length;
  const note = (what, i) => notes.push([what, i]);
  const describe = ([what, i]) => {
    if (i == null) return what;
    if (i >= end) return `${what} ở cuối`;
    const before = src.slice(0, i).split('\n');
    return `${what} ở dòng ${before.length} cột ${before.at(-1).length + 1}`;
  };
  let last = 0; // chỗ của giá trị vừa xong: dấu phẩy thiếu được chèn ngay sau nó, trước khoảng trắng
  let prev = '', comma = -1, commaPos = 0, many = false; // comma: chỗ của dấu phẩy đang chờ xem có thừa không
  const put = (s, i) => {
    out.push(s);
    note('thêm ' + s, i);
  };
  const dropComma = () => {
    if (comma < 0) return;
    out[comma] = '';
    note('bỏ dấu phẩy thừa', commaPos);
    comma = -1;
  };
  const beforeValue = (i) => {
    // { mở ngay trong object, hoặc "khóa": nằm trong mảng → khối đang mở bị thiếu dấu đóng
    const top = stack.at(-1), misplaced = top === '{' ? CLOSE[src[i]] : top === '[' && at(keyRe, i);
    if (prev === 'value' && misplaced && stack.length > 1 && stack.at(-2) !== top) {
      stack.pop();
      out[last] += CLOSE[top];
      note('thêm ' + CLOSE[top], i);
    }
    if (prev === 'value' && comma < 0) { out[last] += ','; note('thêm dấu phẩy', i); }
    if (prev === 'value' && !stack.length) many = true;
    comma = -1;
  };

  if (at(keyRe, 0)) { put('{', 0); stack.push('{'); }
  for (const { 0: t, index: i } of src.matchAll(tokenRe)) {
    if (/^\s/.test(t)) out.push(t);
    else if (t === ',') {
      if (prev !== 'value' || comma >= 0) { note('bỏ dấu phẩy thừa', i); continue; }
      comma = out.push(t) - 1;
      commaPos = i;
    } else if (t === ':') { out.push(t); prev = t; }
    else if (CLOSE[t]) { beforeValue(i); out.push(t); stack.push(t); prev = t; }
    else if (t === '}' || t === ']') {
      const open = stack.findLastIndex((o) => CLOSE[o] === t);
      // đóng khối ngoài cùng mà phía sau còn "khóa": thì dấu này mới là dấu thừa
      const extra = open < 0 || (open === 0 && t === '}' && at(nextKeyRe, i + 1));
      if (open >= 0) {
        dropComma();
        while (stack.length > open + 1) put(CLOSE[stack.pop()], i);
      }
      if (extra) { note('bỏ ' + t + ' thừa', i); last = out.length - 1; continue; }
      stack.pop();
      last = out.push(t) - 1;
      prev = 'value';
    } else {
      beforeValue(i);
      last = out.push(t) - 1;
      if (t[0] === '"' && !/^"(?:\\[^]|[^"\\])*"$/.test(t)) put('"', src.length);
      prev = 'value';
    }
  }
  dropComma();
  while (stack.length) put(CLOSE[stack.pop()], src.length);
  if (many) { out.unshift('['); out.push(']'); note('gộp nhiều JSON vào 1 mảng'); }
  const text = out.join('');
  try { JSON.parse(text); } catch (_) { return null; }
  if (!notes.length) return null;
  const shown = notes.slice(0, 3).map(describe);
  if (notes.length > 3) shown.push(`${notes.length - 3} chỗ khác`);
  return { text, notes: shown };
}

if (typeof module !== 'undefined') module.exports = { fixJson };
