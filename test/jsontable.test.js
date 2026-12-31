const test = require('node:test');
const assert = require('node:assert');
globalThis.esc = (s) => String(s).replace(/</g, '&lt;');
globalThis.colorJson = globalThis.esc;
const { jsonTable, jsonTree } = require('../web/jsontable.js');

test('mảng object phẳng: gộp cột của mọi phần tử, thiếu khóa thì ô trống', () => {
  assert.equal(jsonTable([{ a: 1 }, { b: ['x'] }]),
    '<table><tr class="g"><th>#</th><th class="k">a</th><th class="k">b</th></tr>' +
    '<tr class="g"><th>0</th><td><div class="v">1</div></td><td><div class="v"></div></td></tr>' +
    '<tr class="g"><th>1</th><td><div class="v"></div></td><td><div class="v">["x"]</div></td></tr></table>');
});

test('lồng nhau thành mục đóng/mở, rỗng hoặc mảng phẳng thì ghi thẳng', () => {
  assert.equal(jsonTable({ a: { b: 1 }, c: {}, d: [1, 2] }),
    '<table><tr><th>Khóa</th><th>Giá trị</th></tr>' +
    '<tr><td colspan="2"><details open><summary>a</summary><table><tr><td class="k">b</td><td>1</td></tr></table></details></td></tr>' +
    '<tr><td class="k">c</td><td>{}</td></tr>' +
    '<tr><td class="k">d</td><td>[1,2]</td></tr></table>');
});

test('mảng 1 phần tử hoặc phần tử có object lồng nhau thì xếp dọc, không trải cột', () => {
  assert.ok(!jsonTable([{ a: 1 }]).includes('class="g"'));
  assert.ok(!jsonTable([{ a: { b: 1 } }, { a: 2 }]).includes('class="g"'));
});

test('khóa và giá trị được escape', () => {
  assert.ok(!jsonTable([{ '<i>': '<b>' }, { '<i>': { '<i>': '<b>' } }]).match(/<i>|<b>/));
  assert.ok(!jsonTable([{ '<i>': '<b>' }, {}]).match(/<i>|<b>/));
});

test('JSON gốc: object, mảng thành mục đóng/mở; rỗng hoặc ngoặc trong chuỗi thì không', () => {
  assert.equal(jsonTree({ a: [{}], b: '{' }),
    '<details open data-n="1" style="--d:0;--g:var(--g0);--w:1"><summary class="jl" data-end="}">{</summary>' +
    '<details open data-n="2" style="--d:1;--g:var(--g1)"><summary class="jl" data-end="]">  "a": [</summary>' +
    '<div class="jl" data-n="3">    {}</div><div class="jl" data-n="4">  ],</div></details>' +
    '<div class="jl" data-n="5">  "b": "{"</div><div class="jl" data-n="6">}</div></details>');
});

test('bảng giữ nguyên số dài và số 0 cuối', { skip: !JSON.rawJSON }, () => {
  const { parseJsonRaw } = require('../web/jsondiff.js');
  const html = jsonTable(parseJsonRaw('{"id":12345678901234567890,"rows":[{"p":1.10},{"p":2}]}'));
  assert.match(html, /12345678901234567890/);
  assert.match(html, /1\.10/);
});
