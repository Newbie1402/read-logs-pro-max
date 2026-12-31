const test = require('node:test');
const assert = require('node:assert');
const { parseJsonExact, parseJsonRaw, diffJson } = require('../web/jsondiff.js');

const changes = (a, b) => diffJson(parseJsonExact(a), parseJsonExact(b)).filter((r) => r[2]);

test('khác thứ tự khóa vẫn là giống nhau', () => {
  assert.deepEqual(changes('{"a":1,"b":[1,{"c":null}]}', '{"b":[1,{"c":null}],"a":1}'), []);
});

test('sửa, thiếu, thừa', () => {
  assert.deepEqual(changes('{"a":1,"b":{"x":"1"},"c":[1,2]}', '{"a":1,"b":{"x":1},"c":[1],"d":{"e":null}}'), [
    ['    "x": "1"', '    "x": 1', 'chg'],
    ['    2', null, 'del'],
    [null, '  "d": {', 'add'],
    [null, '    "e": null', 'add'],
    [null, '  }', 'add'],
  ]);
});

test('khác kiểu và null', () => {
  assert.deepEqual(changes('{"a":null}', '{"a":[]}'), [['  "a": null', '  "a": []', 'chg']]);
});

test('ID dài hơn 2^53 không bị làm tròn thành giống nhau', () => {
  assert.equal(changes('{"id":9007199254740993}', '{"id":9007199254740992}').length, 1);
});

test('parseJsonRaw in lại đúng số gốc', { skip: !JSON.rawJSON }, () => {
  const src = '{"id":12345678901234567890,"amount":1.10,"n":5,"s":"1.10"}';
  assert.equal(JSON.stringify(parseJsonRaw(src)), src);
});
