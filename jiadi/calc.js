/*!
 * 家底 · 收益计算内核（纯函数，无依赖）
 * 同时支持浏览器 <script> 与 Node require，便于单测。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Calc = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DAY = 86400000;

  /** 'YYYY-MM-DD' / Date / ms -> UTC 毫秒（按自然日对齐，避开时区偏移） */
  function toMs(d) {
    if (d instanceof Date) return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
    if (typeof d === 'number') return d;
    var p = String(d).slice(0, 10).split('-');
    return Date.UTC(+p[0], +p[1] - 1, +p[2]);
  }

  function daysBetween(a, b) {
    return (toMs(b) - toMs(a)) / DAY;
  }

  /**
   * 资金加权收益率 XIRR（年化）
   * @param {Array<{date:string|Date, amount:number}>} flows 投资者视角：投入为负，取出/期末市值为正
   * @returns {number|null} 年化收益率（小数），无解返回 null
   */
  function xirr(flows) {
    if (!flows || flows.length < 2) return null;
    var cfs = flows
      .map(function (f) { return { t: toMs(f.date), a: +f.amount }; })
      .filter(function (f) { return isFinite(f.a) && f.a !== 0; });
    if (cfs.length < 2) return null;
    var hasNeg = false, hasPos = false;
    for (var i = 0; i < cfs.length; i++) {
      if (cfs[i].a < 0) hasNeg = true;
      if (cfs[i].a > 0) hasPos = true;
    }
    if (!hasNeg || !hasPos) return null;

    var t0 = cfs[0].t;
    for (var k = 1; k < cfs.length; k++) if (cfs[k].t < t0) t0 = cfs[k].t;

    function npv(r) {
      var base = 1 + r;
      if (base <= 0) return NaN;
      var s = 0;
      for (var j = 0; j < cfs.length; j++) {
        s += cfs[j].a / Math.pow(base, (cfs[j].t - t0) / DAY / 365);
      }
      return s;
    }

    // 先扫出符号变化区间，再二分：比牛顿法稳，遇到长期定投也不会跑飞
    var lo = -0.9999, hi = 10, step = 0.0025;
    var prevR = lo, prevV = npv(lo);
    var found = null;
    if (Math.abs(prevV) < 1e-9) return lo;
    for (var r = lo + step; r <= hi + 1e-12; r += step) {
      var v = npv(r);
      if (isNaN(v)) { prevR = r; prevV = v; continue; }
      if (Math.abs(v) < 1e-9) return r;
      if (isFinite(prevV) && prevV * v < 0) { found = [prevR, r]; break; }
      prevR = r; prevV = v;
    }
    if (!found) return null;

    var a = found[0], b = found[1];
    for (var n = 0; n < 200; n++) {
      var m = (a + b) / 2;
      var fm = npv(m);
      if (Math.abs(fm) < 1e-10) return m;
      if (npv(a) * fm <= 0) b = m; else a = m;
      if (Math.abs(b - a) < 1e-12) break;
    }
    return (a + b) / 2;
  }

  /**
   * 单期收益率（修正 Dietz 法）
   * 分子：期末市值 - 期初市值 - 期间净投入
   * 分母：期初市值 + Σ 每笔投入 × 剩余时间占比（按日精确加权）
   * @param {{beginMV:number, endMV:number, start:string|Date, end:string|Date,
   *          flows?:Array<{date:string|Date, amount:number}>}} p
   *        flows.amount > 0 表示外部资金流入组合（买入/定投），< 0 表示流出（卖出/取出）
   * @returns {number|null} 区间收益率（小数）
   */
  function periodReturn(p) {
    var begin = +p.beginMV || 0;
    var end = +p.endMV || 0;
    var flows = p.flows || [];
    var T = daysBetween(p.start, p.end);
    if (!(T > 0)) return null;

    var net = 0, weighted = 0;
    for (var i = 0; i < flows.length; i++) {
      var amt = +flows[i].amount || 0;
      var d = daysBetween(p.start, flows[i].date);
      if (d < 0 || d > T) continue;
      net += amt;
      weighted += amt * ((T - d) / T);
    }
    var denom = begin + weighted;
    // 分母为 0（空仓且无投入）或为负，无法定义收益率
    if (!(denom > 0)) return null;
    return (end - begin - net) / denom;
  }

  /** 把若干期收益率链接成累计收益率 */
  function linkReturns(rs) {
    var acc = 1, any = false;
    for (var i = 0; i < rs.length; i++) {
      if (rs[i] == null || !isFinite(rs[i])) continue;
      acc *= 1 + rs[i];
      any = true;
    }
    return any ? acc - 1 : null;
  }

  /** 累计收益率 -> 年化（按实际天数） */
  function annualize(total, days) {
    if (total == null || !isFinite(total) || !(days > 0)) return null;
    if (total <= -1) return -1;
    return Math.pow(1 + total, 365 / days) - 1;
  }

  return {
    DAY: DAY,
    toMs: toMs,
    daysBetween: daysBetween,
    xirr: xirr,
    periodReturn: periodReturn,
    linkReturns: linkReturns,
    annualize: annualize
  };
});
