const test = require('node:test');
const assert = require('node:assert');
const { joinConditions } = require('../web/filter.js');

test('IS NOT loại trừ ở mọi vế OR', () => {
  assert.equal(joinConditions([['a', 'AND'], ['b', 'OR'], ['c d', 'NOT']]), '"a" -"c d" OR "b" -"c d"');
  assert.equal(joinConditions([['a', 'AND'], ['c', 'NOT'], ['b', 'OR']]), '"a" -"c" OR "b" -"c"');
});

test('AND, dòng trống và chỉ có IS NOT', () => {
  assert.equal(joinConditions([['a', 'AND'], ['b', 'AND'], ['c', 'NOT']]), '"a" AND "b" -"c"');
  assert.equal(joinConditions([['', 'AND'], ['b', 'OR']]), '"b"');
  assert.equal(joinConditions([['', 'AND'], ['c', 'NOT']]), '-"c"');
  assert.equal(joinConditions([['', 'AND']]), '');
});
