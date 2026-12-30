'use strict';
/* Vẽ JSON bất kỳ thành bảng; dùng esc, colorJson của app.js */

// mảng nhiều object phẳng → mỗi phần tử 1 dòng, mỗi khóa 1 cột (như Preview của Postman)
// còn lại → khóa/giá trị xếp dọc; phần lồng nhau là 1 mục đóng/mở chiếm hết bề ngang, không đẩy bảng rộng ra
function jsonTable(v, nested = false) {
  const isObj = (x) => x !== null && typeof x === 'object';
  const inline = (x) => !isObj(x) || !Object.keys(x).length || (Array.isArray(x) && !x.some(isObj));
  const val = (x) => colorJson(JSON.stringify(x));
  if (Array.isArray(v) && v.length > 1 && v.every((x) => isObj(x) && !Array.isArray(x) && Object.values(x).every(inline))) {
    const cols = [...new Set(v.flatMap(Object.keys))];
    return '<table><tr class="g"><th>#</th>' + cols.map((c) => `<th class="k">${esc(c)}</th>`).join('') + '</tr>' +
      v.map((o, i) => `<tr class="g"><th>${i}</th>` +
        cols.map((c) => `<td><div class="v">${Object.hasOwn(o, c) ? val(o[c]) : ''}</div></td>`).join('') + '</tr>').join('') + '</table>';
  }
  const head = nested ? '' : `<tr><th>${Array.isArray(v) ? '#' : 'Khóa'}</th><th>Giá trị</th></tr>`;
  return `<table>${head}` + Object.entries(v).map(([k, x]) => (inline(x)
    ? `<tr><td class="k">${esc(k)}</td><td>${val(x)}</td></tr>`
    : `<tr><td colspan="2"><details open><summary>${esc(k)}</summary>${jsonTable(x, true)}</details></td></tr>`)).join('') + '</table>';
}

// JSON gốc: mỗi dòng 1 khối (để đánh dấu dòng khớp khi tìm), mỗi object / mảng là 1 mục đóng/mở
function jsonTree(v) {
  return JSON.stringify(v, null, 2).split('\n').map((l) => {
    const html = colorJson(l), last = l.at(-1);
    // chuỗi luôn kết thúc bằng " nên { [ ở cuối dòng chắc chắn là mở khối
    if (last === '{' || last === '[') return `<details open><summary class="jl" data-end="${last === '{' ? '}' : ']'}">${html}</summary>`;
    return `<div class="jl">${html}</div>` + (/^\s*[}\]]/.test(l) ? '</details>' : '');
  }).join('');
}

if (typeof module !== 'undefined') module.exports = { jsonTable, jsonTree };
