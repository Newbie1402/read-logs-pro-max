const test = require('node:test');
const assert = require('node:assert');
const { calc, calcAppend } = require('../web/calc.js');

test('tính đúng thứ tự, ngoặc, số âm, số lẻ', () => {
  for (const [s, v] of [['1 + 2 * 3', 7], ['(1 + 2) * 3', 9], ['10 - 4 - 3', 3], ['8 / 2 / 2', 2], ['5 - -3', 8],
    ['0.1 + 0.2', 0.3], ['1165181 - 440000 - 99000 - 18181 - 43000 - 36000', 529000], ['7 +', 7]]) assert.equal(calc(s), v, s);
});

test('sai cú pháp hoặc chia 0 thì null', () => {
  for (const s of ['', '1 / 0', '(1 + 2', '1 2', '1.165.181', '1 + abc', 'alert(1)']) assert.equal(calc(s), null, s);
});

test('nối số vào biểu thức', () => {
  assert.equal(calcAppend('', '-', '5'), '5');
  assert.equal(calcAppend('5', '-', '3'), '5 - 3');
  assert.equal(calcAppend('5 *', '+', '3'), '5 * 3');
  assert.equal(calcAppend('5 + 3', '/', '2'), '(5 + 3) / 2');
  assert.equal(calcAppend('5 * 3', '/', '-2'), '5 * 3 / -2');
});
