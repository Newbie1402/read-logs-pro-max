const test = require('node:test');
const assert = require('node:assert');
const { fixJson } = require('../web/jsonfix.js');

const cases = [
  ['thiếu ] ở cuối', '[{"a":{"b":null}}', '[{"a":{"b":null}}]'],
  ['thiếu nhiều ngoặc cuối', '{"a":[{"b":1', '{"a":[{"b":1}]}'],
  ['gõ nhầm } thay cho ]', '{"a":[1,2},"c":3}', '{"a":[1,2],"c":3}'],
  ['thiếu ] trước }', '{"a":[1,2}', '{"a":[1,2]}'],
  ['thiếu } trước ]', '{"a":[{"b":1],"c":2}', '{"a":[{"b":1}],"c":2}'],
  ['thiếu } giữa 2 phần tử', '[{"a":1,{"a":2}]', '[{"a":1},{"a":2}]'],
  ['thiếu ] trước khóa kế', '{"a":[1,2,"b":3}', '{"a":[1,2],"b":3}'],
  ['dư } ở cuối', '{"a":1}}', '{"a":1}'],
  ['dư ] ở giữa', '{"a":[1]],"c":2}', '{"a":[1],"c":2}'],
  ['dư } ở giữa', '{"a":{"b":1}},"c":2}', '{"a":{"b":1},"c":2}'],
  ['thiếu { ở đầu', '"a":1,"b":2}', '{"a":1,"b":2}'],
  ['dư phẩy', '{"a":[1,,2,],}', '{"a":[1,2]}'],
  ['thiếu phẩy', '{"a":1 "b":[{} {}]}', '{"a":1, "b":[{}, {}]}'],
  ['chuỗi bị cắt', '{"a":"xin ch', '{"a":"xin ch"}'],
  ['nhiều JSON liền nhau', '{"a":1}\n{"a":2}', '[{"a":1},\n{"a":2}]'],
  ['ngoặc trong chuỗi không tính', '{"a":"}]\\"{"', '{"a":"}]\\"{"}'],
  ['giữ nguyên số gốc', '[1.10,12345678901234567890', '[1.10,12345678901234567890]'],
  // không đoán bừa
  ['JSON đúng', '{"a":1}', null],
  ['thiếu giá trị', '{"a":', null],
  ['không phải JSON', 'xin chào', null],
  ['rỗng', '', null],
];
for (const [name, src, want] of cases) {
  test(name, () => assert.equal(fixJson(src)?.text ?? null, want));
}

test('ghi rõ đã sửa gì', () => {
  assert.deepEqual(fixJson('[1,\n2,]').notes, ['bỏ dấu phẩy thừa ở dòng 2 cột 2']);
  assert.deepEqual(fixJson('[{"a":1}').notes, ['thêm ] ở cuối']);
  assert.equal(fixJson('[1 2 3 4 5 6]').notes.at(-1), '2 chỗ khác');
});
