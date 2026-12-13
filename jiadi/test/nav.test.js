const assert = require('assert');
const N = require('../nav.js');

let pass = 0;
function ok(name, cond, extra) {
  if (!cond) throw new Error('FAIL: ' + name + (extra ? ' — ' + extra : ''));
  pass++; console.log('  ✓ ' + name);
}
function near(a, b, tol, name) {
  ok(name, a != null && Math.abs(a - b) <= tol, `${a} != ${b}`);
}

// 构造净值序列：按工作日近似，每 7 天一个点
function series(points) {
  return points.map(([date, nav, acc]) => ({ date, nav, acc: acc == null ? nav : acc }));
}

console.log('nav.js');

// 1) 纯净值上涨
{
  const s = series([['2026-09-30', 1.0], ['2026-12-31', 1.1]]);
  const r = N.computeRefresh({ prevMV: 10000, prevDate: '2026-09-30', endDate: '2026-12-31', series: s, flows: [] });
  near(r.units, 10000, 0.01, '份额 = 上期市值 / 上期净值');
  near(r.mv, 11000, 0.01, '市值 = 份额 × 期末净值');
  ok('取到期末净值', r.nav === 1.1);
  ok('无分红', r.cashDividend === 0 && r.dividendPerUnit === 0);
}

// 2) 期间定投：按定投日净值买入份额
{
  const s = series([
    ['2026-09-30', 1.0],
    ['2026-10-15', 1.0],
    ['2026-11-15', 1.05],
    ['2026-12-31', 1.1],
  ]);
  const r = N.computeRefresh({
    prevMV: 10000, prevDate: '2026-09-30', endDate: '2026-12-31', series: s,
    flows: [{ date: '2026-10-15', amount: 1000 }, { date: '2026-11-15', amount: 1050 }],
  });
  // 10000/1.0 + 1000/1.0 + 1050/1.05 = 10000 + 1000 + 1000 = 12000 份
  near(r.units, 12000, 0.01, '定投按当日净值折算份额');
  near(r.mv, 13200, 0.01, '市值 = 12000 × 1.1');
  near(r.netIn, 2050, 0.01, '期间净投入');
}

// 3) 期间卖出：减少份额
{
  const s = series([['2026-09-30', 2.0], ['2026-12-31', 2.2]]);
  const r = N.computeRefresh({
    prevMV: 20000, prevDate: '2026-09-30', endDate: '2026-12-31', series: s,
    flows: [{ date: '2026-12-31', amount: -2200 }],
  });
  near(r.units, 9000, 0.01, '卖出 2200 元 = 1000 份（按 2.2）');
  near(r.mv, 19800, 0.01, '剩余市值 9000 × 2.2');
}

// 4) 现金分红：不算亏损，市值按单位净值，分红单独返回
{
  // 单位净值 1.0 -> 1.05，累计净值 1.0 -> 1.10（每份分红 0.05）
  const s = series([['2026-09-30', 1.0, 1.0], ['2026-12-31', 1.05, 1.10]]);
  const r = N.computeRefresh({
    prevMV: 10000, prevDate: '2026-09-30', endDate: '2026-12-31', series: s,
    flows: [], dividend: 'cash',
  });
  near(r.dividendPerUnit, 0.05, 1e-9, '识别出每份分红 0.05');
  near(r.cashDividend, 500, 0.01, '现金分红 500');
  near(r.units, 10000, 0.01, '现金分红不改变份额');
  near(r.mv, 10500, 0.01, '市值按单位净值算');
}

// 5) 红利再投：份额变多，总市值等于「净值涨幅 + 分红」
{
  const s = series([['2026-09-30', 1.0, 1.0], ['2026-12-31', 1.05, 1.10]]);
  const r = N.computeRefresh({
    prevMV: 10000, prevDate: '2026-09-30', endDate: '2026-12-31', series: s,
    flows: [], dividend: 'reinvest',
  });
  near(r.cashDividend, 0, 1e-9, '再投不产生现金分红');
  near(r.mv, 11000, 0.01, '再投后市值 = 10500 + 500');
  ok('再投份额增加', r.units > 10000);
}

// 6) 货币基金识别
{
  const s = series([['2026-09-30', 1, 1.2], ['2026-12-31', 1, 1.23]]);
  const r = N.computeRefresh({ prevMV: 10000, prevDate: '2026-09-30', endDate: '2026-12-31', series: s, flows: [] });
  ok('货币基金标记为 money', r && r.money === true);
}

// 7) 周末/节假日取最近一个净值点
{
  const s = series([['2026-09-30', 1.0], ['2026-12-29', 1.08]]);
  const r = N.computeRefresh({ prevMV: 10000, prevDate: '2026-10-01', endDate: '2026-12-31', series: s, flows: [] });
  near(r.nav, 1.08, 1e-9, '日期落在非交易日时向前取最近净值');
  ok('用的净值日期是 12-29', r.navDate === '2026-12-29');
}

// 8) 解析接口数据
{
  const json = {
    Datas: [
      { FSRQ: '2026-12-11', DWJZ: '3.1000', LJJZ: '3.1000' },
      { FSRQ: '2026-12-10', DWJZ: '3.0910', LJJZ: '3.0910' },
      { FSRQ: 'bad', DWJZ: 'x' },
    ],
  };
  const s = N.parseHistory(json);
  ok('解析出 2 条并按日期升序', s.length === 2 && s[0].date === '2026-12-10', JSON.stringify(s));
  near(s[1].nav, 3.1, 1e-9, '净值解析正确');
}

// 9) 上期市值为 0（新买入）：只靠现金流建份额
{
  const s = series([['2026-09-30', 1.5], ['2026-12-31', 1.8]]);
  const r = N.computeRefresh({
    prevMV: 0, prevDate: '2026-09-30', endDate: '2026-12-31', series: s,
    flows: [{ date: '2026-10-08', amount: 1500 }],
  });
  near(r.units, 1000, 0.01, '新买入 1500 按 1.5 得 1000 份');
  near(r.mv, 1800, 0.01, '期末市值 1000 × 1.8');
}

// 10) 数据缺失返回 null
{
  const s = series([['2026-09-30', 1.0]]);
  const r = N.computeRefresh({ prevMV: 10000, prevDate: '2026-09-30', endDate: '2026-12-31', series: s, flows: [] });
  ok('净值未更新到目标日期时标记 stale', r === null || r.stale === true, JSON.stringify(r));
}

console.log(`\n${pass} passed`);
