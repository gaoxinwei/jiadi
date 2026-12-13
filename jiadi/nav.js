/*!
 * 家底 · 净值引擎
 * 1) 从天天基金（东方财富）公开接口取历史净值
 * 2) 由「上期市值 + 期间现金流」反推份额，再按期末净值算出本期市值
 * 3) 用「累计净值 − 单位净值」的差额识别期间分红，分别处理现金分红 / 红利再投
 *
 * 只发送基金代码，不发送任何个人金额。无后端。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Nav = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var API = 'https://fundmobapi.eastmoney.com/FundMNewApi/';
  var QS = 'deviceid=jiadi&plat=Android&product=EFund&version=6.3.8';

  /** 接口返回 -> [{date:'YYYY-MM-DD', nav, acc}]，按日期升序 */
  function parseHistory(json) {
    var arr = (json && json.Datas) || [];
    return arr.map(function (d) {
      return {
        date: String(d.FSRQ || '').slice(0, 10),
        nav: parseFloat(d.DWJZ),
        acc: d.LJJZ != null ? parseFloat(d.LJJZ) : parseFloat(d.DWJZ)
      };
    }).filter(function (x) {
      return /^\d{4}-\d{2}-\d{2}$/.test(x.date) && isFinite(x.nav) && x.nav > 0;
    }).sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  }

  /** 取 date 当天或之前最近的净值点 */
  function navOn(series, date) {
    var found = null;
    for (var i = 0; i < series.length; i++) {
      if (series[i].date <= date) found = series[i];
      else break;
    }
    return found;
  }

  function daysBetween(a, b) {
    return (Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000;
  }

  /** 货币基金：单位净值恒为 1，不能用净值法 */
  function isMoneyFund(series) {
    if (!series || series.length < 2) return false;
    for (var i = 0; i < series.length; i++) {
      if (Math.abs(series[i].nav - 1) > 1e-9) return false;
    }
    return true;
  }

  /**
   * 计算刷新后的市值
   * @param {Object} o
   *   prevMV      上期市值（该基金，人民币/本币）
   *   prevDate    上期日期
   *   endDate     本期日期
   *   series      净值序列
   *   flows       期间现金流 [{date, amount}]，amount>0 买入/定投，<0 卖出
   *   dividend    'cash' 现金分红 | 'reinvest' 红利再投
   * @returns {Object|null} {mv, units, nav, navDate, startNav, cashDividend, ...}
   */
  function computeRefresh(o) {
    var series = o.series;
    if (!series || !series.length) return null;
    if (isMoneyFund(series)) return { money: true };

    var s0 = navOn(series, o.prevDate);
    var s1 = navOn(series, o.endDate);
    if (!s0 || !s1) return null;
    // 净值还没更新到目标日期（超过 10 天）就不要用旧净值硬算
    if (daysBetween(s1.date, o.endDate) > 10) {
      return { stale: true, nav: s1.nav, navDate: s1.date };
    }

    var units = (parseFloat(o.prevMV) || 0) / s0.nav;
    var flows = (o.flows || []).filter(function (f) {
      return f.date > o.prevDate && f.date <= o.endDate;
    });
    var netIn = 0;
    flows.forEach(function (f) {
      var s = navOn(series, f.date) || s1;
      netIn += f.amount;
      units += f.amount / s.nav;
    });

    // 期间每份分红 = Δ(累计净值 − 单位净值)
    var divPerUnit = (s1.acc - s1.nav) - (s0.acc - s0.nav);
    var cashDividend = 0, reinvestUnits = 0;
    if (divPerUnit > 1e-9) {
      cashDividend = units * divPerUnit;
      if (o.dividend === 'reinvest') {
        reinvestUnits = cashDividend / s1.nav;
        units += reinvestUnits;
        cashDividend = 0;
      }
    }
    if (!(units > 0)) return null;

    return {
      mv: Math.round(units * s1.nav * 100) / 100,
      units: units,
      nav: s1.nav,
      navDate: s1.date,
      startNav: s0.nav,
      startDate: s0.date,
      netIn: netIn,
      dividendPerUnit: divPerUnit > 1e-9 ? divPerUnit : 0,
      cashDividend: Math.round(cashDividend * 100) / 100,
      reinvestUnits: reinvestUnits,
      money: false
    };
  }

  function timeout(ms) {
    if (typeof AbortController === 'undefined') return { signal: null, clear: function () {} };
    var ctl = new AbortController();
    var t = setTimeout(function () { ctl.abort(); }, ms);
    return { signal: ctl.signal, clear: function () { clearTimeout(t); } };
  }

  /** 拉取最近约 6 个月的净值（覆盖一个季度足够） */
  function fetchHistory(fundCode, fetchImpl) {
    var f = fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
    if (!f) return Promise.reject(new Error('no fetch'));
    var url = API + 'FundMNHisNetList?FCODE=' + encodeURIComponent(fundCode) +
      '&pageIndex=1&pageSize=120&' + QS;
    var t = timeout(8000);
    return f(url, { signal: t.signal, cache: 'no-store' }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }).then(function (json) {
      t.clear();
      var series = parseHistory(json);
      if (!series.length) throw new Error('no data');
      return series;
    }, function (e) {
      t.clear();
      throw e;
    });
  }

  /** 基金基础信息（名称 / 类型），用于填名字 */
  function fetchInfo(fundCode, fetchImpl) {
    var f = fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
    if (!f) return Promise.reject(new Error('no fetch'));
    var url = API + 'FundMNNBasicInformation?FCODE=' + encodeURIComponent(fundCode) + '&' + QS;
    var t = timeout(8000);
    return f(url, { signal: t.signal, cache: 'no-store' }).then(function (res) {
      return res.json();
    }).then(function (json) {
      t.clear();
      var d = json && json.Datas;
      if (!d || !d.FCODE) throw new Error('not found');
      return { code: d.FCODE, name: d.SHORTNAME, type: d.FTYPE, nav: parseFloat(d.DWJZ) };
    }, function (e) { t.clear(); throw e; });
  }

  return {
    parseHistory: parseHistory,
    navOn: navOn,
    isMoneyFund: isMoneyFund,
    computeRefresh: computeRefresh,
    fetchHistory: fetchHistory,
    fetchInfo: fetchInfo
  };
});
