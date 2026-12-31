'use strict';
/* Vẽ JSON bất kỳ thành bảng; dùng esc, colorJson của app.js */

// mảng nhiều object phẳng → mỗi phần tử 1 dòng, mỗi khóa 1 cột (như Preview của Postman)
// còn lại → khóa/giá trị xếp dọc; phần lồng nhau là 1 mục đóng/mở chiếm hết bề ngang, không đẩy bảng rộng ra
function jsonTable(v, nested = false) {
  const isObj = (x) => x !== null && typeof x === 'object' && !(JSON.isRawJSON && JSON.isRawJSON(x)); // rawJSON: số giữ nguyên bản gốc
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
// data-n: số dòng, --d: cấp lồng, --g: màu thanh dọc theo cấp, --w: số chữ số của dòng cuối; CSS tự vẽ nên tìm / bôi đen copy không dính số dòng
function jsonTree(v) {
  return JSON.stringify(v, null, 2).split('\n').map((l, i, all) => {
    const html = colorJson(l), last = l.at(-1);
    const d = l.search(/\S/) / 2;
    // chuỗi luôn kết thúc bằng " nên { [ ở cuối dòng chắc chắn là mở khối
    if (last === '{' || last === '[') return `<details open data-n="${i + 1}" style="--d:${d};--g:var(--g${d % 6})${d ? '' : `;--w:${String(all.length).length}`}"><summary class="jl" data-end="${last === '{' ? '}' : ']'}">${html}</summary>`;
    return `<div class="jl" data-n="${i + 1}">${html}</div>` + (/^\s*[}\]]/.test(l) ? '</details>' : '');
  }).join('');
}

if (typeof module !== 'undefined') module.exports = { jsonTable, jsonTree };
