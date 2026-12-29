const test = require('node:test');
const assert = require('node:assert');
globalThis.esc = (s) => String(s).replace(/</g, '&lt;');
globalThis.colorJson = globalThis.esc;
const { jsonTable } = require('../web/jsontable.js');

test('mảng object: gộp cột của mọi phần tử, thiếu khóa thì ô trống', () => {
  assert.equal(jsonTable([{ a: 1 }, { b: null }]),
    '<table><tr class="g"><th>#</th><th class="k">a</th><th class="k">b</th></tr>' +
    '<tr class="g"><th>0</th><td><div class="v">1</div></td><td></td></tr>' +
    '<tr class="g"><th>1</th><td></td><td><div class="v">null</div></td></tr></table>');
});

test('object lồng nhau thành bảng con, rỗng thì ghi thẳng', () => {
  assert.equal(jsonTable({ a: { b: 1 }, c: [], d: [1, { e: 2 }] }),
    '<table><tr><th>Khóa</th><th>Giá trị</th></tr>' +
    '<tr><td class="k">a</td><td><table><tr><td class="k">b</td><td><div class="v">1</div></td></tr></table></td></tr>' +
    '<tr><td class="k">c</td><td>[]</td></tr>' +
    '<tr><td class="k">d</td><td><table><tr><td class="k">0</td><td><div class="v">1</div></td></tr>' +
    '<tr><td class="k">1</td><td><table><tr><td class="k">e</td><td><div class="v">2</div></td></tr></table></td></tr></table></td></tr></table>');
});

test('khóa và giá trị được escape', () => {
  assert.ok(!jsonTable([{ '<i>': '<b>' }]).match(/<i>|<b>/));
});
