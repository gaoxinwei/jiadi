const assert = require('assert');
const C = require('../calc.js');

function near(actual, expected, tol, msg) {
  if (actual == null || !isFinite(actual)) throw new Error((msg || '') + ' got ' + actual);
  assert.ok(Math.abs(actual - expected) <= tol, (msg || '') + ' got ' + actual + ' expected ' + expected);
}

let n = 0;
function ok(name, fn) { fn(); n++; console.log('  ✓ ' + name); }

console.log('calc.js');

ok('XIRR 单笔一年 +10%', () => {
  const r = C.xirr([
    { date: '2020-01-01', amount: -1000 },
    { date: '2021-01-01', amount: 1100 },
  ]);
  near(r, 0.0996, 0.002);
});

ok('XIRR 12 期定投 + 终值', () => {
  const flows = [];
  for (let m = 1; m <= 12; m++) {
    flows.push({ date: `2024-${String(m).padStart(2, '0')}-01`, amount: -1000 });
  }
  flows.push({ date: '2025-01-01', amount: 12600 });
  const r = C.xirr(flows);
  // 12 次各 1000 元，期末 12600（累计 +5%，平均占用约 0.55 年）→ 年化 ≈ 9.3%
  assert.ok(r > 0.08 && r < 0.11, 'xirr=' + r);
});

ok('XIRR 符号相同返回 null', () => {
  assert.strictEqual(C.xirr([{ date: '2024-01-01', amount: -1 }, { date: '2024-02-01', amount: -2 }]), null);
});

ok('单期收益：无现金流 1000→1100', () => {
  const r = C.periodReturn({ beginMV: 1000, endMV: 1100, start: '2024-01-01', end: '2024-04-01' });
  near(r, 0.1, 1e-9);
});

ok('单期收益：期中追加 1000，1000→2150 应得 10%', () => {
  const r = C.periodReturn({
    beginMV: 1000, endMV: 2150, start: '2024-01-01', end: '2024-04-10',
    flows: [{ date: '2024-02-20', amount: 1000 }], // 正好中点
  });
  near(r, 0.1, 0.002);
});

ok('单期收益：空仓起步，首日买入 1000 涨到 1100', () => {
  const r = C.periodReturn({
    beginMV: 0, endMV: 1100, start: '2024-01-01', end: '2024-04-01',
    flows: [{ date: '2024-01-01', amount: 1000 }],
  });
  near(r, 0.1, 1e-9);
});

ok('单期收益：期末取出会正确扣减', () => {
  const r = C.periodReturn({
    beginMV: 1000, endMV: 600, start: '2024-01-01', end: '2024-04-10',
    flows: [{ date: '2024-04-10', amount: -500 }],
  });
  // 赚 100 后取出 500：1050+100-500 = 650? 用口径验证：1000 涨到 1100 再取 500 -> 600
  near(r, 0.1, 1e-9);
});

ok('多期链接：+10% 后 -10% = -1%', () => {
  near(C.linkReturns([0.1, -0.1]), -0.01, 1e-12);
});

ok('年化：两年 +21% ≈ 10%', () => {
  near(C.annualize(0.21, 730), 0.1, 1e-6);
});

ok('天数计算跨闰年', () => {
  assert.strictEqual(C.daysBetween('2024-01-01', '2025-01-01'), 366);
  assert.strictEqual(C.daysBetween('2023-01-01', '2024-01-01'), 365);
});

ok('定投场景：仅定投无其他操作，XIRR 与简单收益都要有解', () => {
  const flows = [
    { date: '2025-01-05', amount: -2000 },
    { date: '2025-02-05', amount: -2000 },
    { date: '2025-03-05', amount: -2000 },
    { date: '2025-04-01', amount: 6200 },
  ];
  const r = C.xirr(flows);
  assert.ok(r != null && isFinite(r), 'xirr=' + r);
});

console.log(`\n${n} passed`);
