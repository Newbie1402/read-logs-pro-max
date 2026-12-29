'use strict';
/* Vẽ JSON bất kỳ thành bảng như Preview của Postman; dùng esc, colorJson của app.js */

// mảng object → mỗi phần tử 1 dòng, mỗi khóa 1 cột; còn lại → khóa/giá trị; giá trị lồng nhau → bảng con trong ô
function jsonTable(v, nested = false) {
  const isObj = (x) => x !== null && typeof x === 'object';
  const cell = (x, wrap) => {
    if (isObj(x) && Object.keys(x).length) return `<td>${jsonTable(x, true)}</td>`;
    const s = colorJson(JSON.stringify(x));
    return wrap ? `<td><div class="v">${s}</div></td>` : `<td>${s}</td>`;
  };
  if (Array.isArray(v) && v.length && v.every((x) => isObj(x) && !Array.isArray(x))) {
    const cols = [...new Set(v.flatMap(Object.keys))];
    return '<table><tr class="g"><th>#</th>' + cols.map((c) => `<th class="k">${esc(c)}</th>`).join('') + '</tr>' +
      v.map((o, i) => `<tr class="g"><th>${i}</th>` +
        cols.map((c) => (Object.hasOwn(o, c) ? cell(o[c], true) : '<td></td>')).join('') + '</tr>').join('') + '</table>';
  }
  const head = nested ? '' : `<tr><th>${Array.isArray(v) ? '#' : 'Khóa'}</th><th>Giá trị</th></tr>`;
  return `<table>${head}` + Object.entries(v).map(([k, x]) =>
    `<tr><td class="k">${esc(k)}</td>${cell(x, nested)}</tr>`).join('') + '</table>';
}

if (typeof module !== 'undefined') module.exports = { jsonTable };
