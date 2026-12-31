'use strict';
/* Tính nhanh trên các số lấy từ JSON */

// tính biểu thức + - * / và ngoặc; trả null khi chưa đúng cú pháp hoặc chia cho 0
function calc(expr) {
  const t = expr.replace(/[\s+\-*/]+$/, '').match(/\d+(?:\.\d+)?(?:e[+-]?\d+)?|\S/gi) || []; // bỏ dấu đang gõ dở ở cuối
  let i = 0;
  const atom = () => {
    const c = t[i++];
    if (c === '-') return -atom();
    if (c === '(') { const v = sum(); return t[i++] === ')' ? v : NaN; }
    return /^\d/.test(c) ? +c : NaN;
  };
  const prod = () => {
    let v = atom();
    while (t[i] === '*' || t[i] === '/') v = t[i++] === '*' ? v * atom() : v / atom();
    return v;
  };
  const sum = () => {
    let v = prod();
    while (t[i] === '+' || t[i] === '-') v = t[i++] === '+' ? v + prod() : v - prod();
    return v;
  };
  const v = sum();
  return i === t.length && Number.isFinite(v) ? +v.toPrecision(15) : null; // 0.1 + 0.2 = 0.3
}

// nối thêm 1 số vào biểu thức; nhân/chia thì áp lên cả phần đã cộng trừ trước đó, như máy tính bỏ túi
function calcAppend(expr, op, num) {
  const e = expr.trim();
  if (!e || /[+\-*/(]$/.test(e)) return (e + ' ' + num).trim();
  return `${'*/'.includes(op) && /\s[+-]\s/.test(e) ? `(${e})` : e} ${op} ${num}`;
}

if (typeof module !== 'undefined') module.exports = { calc, calcAppend };
