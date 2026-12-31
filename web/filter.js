'use strict';
/* Ghép các dòng của Bộ lọc nhiều điều kiện thành câu tìm kiếm */

// rows: [[giá trị, 'AND' | 'OR' | 'NOT']], toán tử của dòng đầu bị bỏ qua
// server xét riêng từng vế OR nên IS NOT phải có mặt ở mọi vế
function joinConditions(rows) {
  const groups = [[]], nots = [];
  rows.forEach(([value, join], i) => {
    if (!value) return;
    const quoted = JSON.stringify(value);
    if (i && join === 'NOT') { nots.push('-' + quoted); return; }
    if (i && join === 'OR' && groups.at(-1).length) groups.push([]);
    groups.at(-1).push(quoted);
  });
  return groups.map((g) => [g.join(' AND '), ...nots].filter(Boolean).join(' ')).join(' OR ');
}

if (typeof module !== 'undefined') module.exports = { joinConditions };
