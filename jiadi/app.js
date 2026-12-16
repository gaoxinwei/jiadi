/*!
 * 家底 · 家庭投资账本 v2
 * 本地优先（localStorage）+ 可选联网取基金净值（只发基金代码）
 */
(function () {
  'use strict';

  var C = window.Calc;
  var NAV = window.Nav;
  var MK = window.Market;
  var LS_KEY = 'jiadi.v2';
  var OLD_KEY = 'jiadi.v1';
  var APP_VERSION = '3.4.0';

  // ---------------------------------------------------------------- 常量
  var KINDS = [
    { id: 'equity', name: '权益', color: '#3B82F6' },
    { id: 'bond',   name: '债券', color: '#22C1B4' },
    { id: 'cash',   name: '现金', color: '#A7B5B1' },
    { id: 'gold',   name: '黄金', color: '#F2B33D' },
    { id: 'other',  name: '其他', color: '#CBD5D1' }
  ];
  var KIND_MAP = {}; KINDS.forEach(function (k) { KIND_MAP[k.id] = k; });

  var GROUP_DEFS = [
    { id: 'g_cn_eq', name: '国内权益', kind: 'equity', color: '#3B82F6' },
    { id: 'g_cn_bond', name: '国内债券', kind: 'bond', color: '#22C1B4' },
    { id: 'g_os_eq', name: '海外权益', kind: 'equity', color: '#8B5CF6' },
    { id: 'g_os_bond', name: '海外债券', kind: 'bond', color: '#60C8E8' },
    { id: 'g_gold', name: '黄金', kind: 'gold', color: '#F2B33D' },
    { id: 'g_cash', name: '现金', kind: 'cash', color: '#A7B5B1' },
    { id: 'g_ins', name: '保险/长期储蓄', kind: 'other', color: '#94A3B8' },
    { id: 'g_other', name: '其他', kind: 'other', color: '#CBD5D1' }
  ];
  var GROUP_COLORS = ['#3B82F6', '#22C1B4', '#8B5CF6', '#60C8E8', '#F2B33D', '#F08A7E', '#6ECF8E', '#A7B5B1'];

  var CCY = {
    CNY: { sym: '¥', name: '人民币' },
    HKD: { sym: 'HK$', name: '港币' },
    USD: { sym: '$', name: '美元' }
  };

  var TYPES = {
    fund:  { name: '基金', short: '基金', unit: '份额', code: '6 位基金代码', ccy: 'CNY', numeric: true },
    stock: { name: '股票', short: 'A股', unit: '股数', code: '6 位股票代码', ccy: 'CNY', numeric: true },
    hk:    { name: '港股', short: '港股', unit: '股数', code: '4–5 位港股代码', ccy: 'HKD', numeric: true },
    us:    { name: '美股/美债', short: '美股/美债', unit: '股数', code: '字母代码，如 QQQ / TLT', ccy: 'USD', numeric: false },
    gold:  { name: '黄金', short: '黄金', unit: '克数', code: '', ccy: 'CNY', numeric: false },
    insurance: { name: '保险/储蓄险', short: '保险/储蓄险', unit: '', code: '', ccy: 'USD', numeric: false },
    cash:  { name: '现金', short: '现金', unit: '', code: '', ccy: 'CNY', numeric: false },
    other: { name: '其他', short: '其他', unit: '', code: '', ccy: 'CNY', numeric: false }
  };
  var TYPE_ORDER = ['fund', 'stock', 'hk', 'us', 'gold', 'cash', 'insurance', 'other'];

  function typeOf(h) { return (h && h.type) || 'fund'; }
  function typeMeta(h) { return TYPES[typeOf(h)] || TYPES.other; }
  function isFund(h) { return typeOf(h) === 'fund'; }
  function hasCodeType(h) { return ['fund', 'stock', 'hk', 'us'].indexOf(typeOf(h)) >= 0; }
  function hasUnitsType(h) { return ['stock', 'hk', 'us', 'gold'].indexOf(typeOf(h)) >= 0; }
  function isQuoted(h) { return ['stock', 'hk', 'us'].indexOf(typeOf(h)) >= 0; }

  var nf0 = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 });
  var nf2 = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
  var nfW = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  // ---------------------------------------------------------------- 状态
  var S = {
    st: null,
    loadError: false,
    view: 'overview',
    lastView: null,
    draft: null,
    reportId: null,
    dim: 'group',        // 总览饼图维度
    assetDim: 'account', // 资产页默认按平台（R1）
    assetOpen: {},       // 展开的平台
    groupCollapsed: {},  // 收起的分组
    privacy: true,       // 隐私模式：默认隐藏数字（R2）
    pnlSort: 'amount',   // 本期盈亏排序（R5）
    cfMonth: null,       // 收支页月份筛选：null=默认最近有数据的月份，'all'=全部，'YYYY-MM'
    sheetOpen: false,
    refreshing: false
  };

  function masked() { return '••••'; }

  // ---------------------------------------------------------------- 工具
  function uid() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function todayISO() { return ymd(new Date()); }
  function nowISO() { return new Date().toISOString(); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v) {
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    var x = parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, ''));
    return isFinite(x) ? x : 0;
  }
  function fmtNum(v, digits) {
    if (S.privacy) return masked();
    var n = num(v);
    var abs = Math.abs(n);
    if (digits === 2 || (digits !== 0 && abs > 0 && abs < 1000)) return nf2.format(n);
    return nf0.format(Math.round(n));
  }
  function money(v, ccy) { return CCY[ccy || 'CNY'].sym + fmtNum(v); }
  function moneySigned(v, ccy) {
    if (S.privacy) return CCY[ccy || 'CNY'].sym + masked();
    var n = num(v);
    return (n > 0 ? '+' : n < 0 ? '-' : '') + CCY[ccy || 'CNY'].sym + fmtNum(Math.abs(n));
  }
  function pct(v, digits) {
    if (v == null || !isFinite(v)) return '—';
    if (S.privacy) return '••';
    var p = v * 100;
    return (p > 0 ? '+' : '') + p.toFixed(digits == null ? 1 : digits) + '%';
  }
  function cls(v) { return S.privacy ? '' : (v > 0 ? 'pos' : v < 0 ? 'neg' : ''); }
  function toast(msg) {
    var el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove('show'); }, 2600);
  }
  function sum(arr, fn) { var t = 0; for (var i = 0; i < arr.length; i++) t += fn ? fn(arr[i]) : arr[i]; return t; }
  function wan(v) { return S.privacy ? '••' : ((num(v) / 10000).toFixed(1) + '万'); }
  function shortNum(v) {
    if (S.privacy) return '••';
    var n = num(v);
    return Math.abs(n) >= 10000 ? (n / 10000).toFixed(1) + '万' : nf0.format(Math.round(n));
  }
  function qtyStr(v) { return S.privacy ? '••' : String(v); }

  // ---------------------------------------------------------------- 存储
  function defaultGroups() { return GROUP_DEFS.map(function (g) { return Object.assign({}, g); }); }

  var CASH_CAT_DEFS = [
    ['c_house', '房贷/房租', '#E17055'],
    ['c_home', '装修/家居', '#F39C12'],
    ['c_edu', '教育', '#8E44AD'],
    ['c_med', '医疗健康', '#16A085'],
    ['c_travel', '旅行', '#2980B9'],
    ['c_car', '交通/购车', '#2C3E50'],
    ['c_ins', '保险', '#7F8C8D'],
    ['c_digital', '数码/家电', '#D35400'],
    ['c_gift', '人情/礼金', '#C0392B'],
    ['c_tax', '税费', '#6C5CE7'],
    ['c_other', '其他', '#95A5A6']
  ];
  function defaultCashCategories() {
    return CASH_CAT_DEFS.map(function (c) { return { id: c[0], name: c[1], color: c[2] }; });
  }

  function groupForLegacy(h) {
    if (h.cls === 'cash') return 'g_cash';
    if (h.cls === 'gold') return 'g_gold';
    if (h.cls === 'bond_fund') return h.region === 'overseas' ? 'g_os_bond' : 'g_cn_bond';
    if (h.cls === 'stock' || h.cls === 'equity_fund') return h.region === 'overseas' ? 'g_os_eq' : 'g_cn_eq';
    return 'g_other';
  }

  function normalize(o) {
    o.v = 2;
    o.accounts = o.accounts || [];
    o.holdings = o.holdings || [];
    o.rules = o.rules || [];
    o.snapshots = o.snapshots || [];
    o.flows = o.flows || [];
    o.skipped = o.skipped || [];
    o.log = o.log || [];
    o.settings = o.settings || {};
    o.settings.fx = o.settings.fx || { USD: 7.15, HKD: 0.92 };
    o.settings.bigThreshold = num(o.settings.bigThreshold) || 5000;
    o.cashflow = o.cashflow || {};
    o.cashflow.months = o.cashflow.months || [];
    o.cashflow.items = o.cashflow.items || [];
    o.cashCategories = (o.cashCategories && o.cashCategories.length) ? o.cashCategories : defaultCashCategories();
    if (o.settings.fx.USD == null) o.settings.fx.USD = 7.15;
    if (o.settings.fx.HKD == null) o.settings.fx.HKD = 0.92;
    if (!o.groups || !o.groups.length) o.groups = defaultGroups();
    if (!o.groups.some(function (g) { return g.id === 'g_ins'; })) {
      o.groups.push({ id: 'g_ins', name: '保险/长期储蓄', kind: 'other', color: '#94A3B8' });
    }
    o.holdings.forEach(function (h) {
      h.ccy = h.ccy || 'CNY';
      h.cost = num(h.cost);
      h.dividend = h.dividend || 'cash';
      if (!h.groupId) h.groupId = groupForLegacy(h);
      if (!o.groups.some(function (g) { return g.id === h.groupId; })) h.groupId = 'g_other';
      if (!h.accountId && o.accounts[0]) h.accountId = o.accounts[0].id;
      if (!h.type) {
        var g = o.groups.filter(function (x) { return x.id === h.groupId; })[0];
        var kind = g ? g.kind : 'other';
        if (kind === 'cash') h.type = 'cash';
        else if (kind === 'gold') h.type = 'gold';
        else if (h.code && /^\d{6}$/.test(h.code)) h.type = 'fund';
        else if (kind === 'equity' || kind === 'bond') h.type = 'fund';
        else h.type = 'other';
      }
      h.units = (h.units != null && isFinite(+h.units) && +h.units > 0) ? +h.units : null;
      h.price = num(h.price) || null;
      h.priceAt = h.priceAt || null;
    });
    o.snapshots.forEach(function (s) {
      s.items = s.items || {};
      s.nav = s.nav || {};
      s.prices = s.prices || {};
    });
    // 定投只保留在基金上
    (o.rules || []).forEach(function (r) {
      var h = o.holdings.filter(function (x) { return x.id === r.holdingId; })[0];
      if (h && h.type !== 'fund' && r.active !== false) {
        r.active = false;
        o.log.unshift({ t: new Date().toISOString(), text: '定投计划已停用（' + h.name + ' 不是基金）' });
      }
    });
    o.baseline = o.baseline || null;
    if (o.baseline && !o.snapshots.some(function (s) { return s.id === o.baseline; })) o.baseline = null;
    return o;
  }

  function load() {
    var raw = null;
    try { raw = localStorage.getItem(LS_KEY); } catch (e) { return null; }
    if (raw) {
      try {
        var o = JSON.parse(raw);
        if (!o || !Array.isArray(o.holdings)) throw new Error('bad-shape');
        return normalize(o);
      } catch (e) {
        // 读不懂旧数据时，绝不能覆盖它：原样另存一份，并标记异常
        try { localStorage.setItem(LS_KEY + '.backup.' + Date.now(), raw); } catch (_) {}
        S.loadError = true;
        return null;
      }
    }
    // 从 v1 迁移
    var oldRaw = null;
    try { oldRaw = localStorage.getItem(OLD_KEY); } catch (e) { return null; }
    if (oldRaw) {
      try {
        var o2 = normalize(JSON.parse(oldRaw));
        localStorage.setItem(LS_KEY, JSON.stringify(o2));
        return o2;
      } catch (e) {
        try { localStorage.setItem(OLD_KEY + '.backup.' + Date.now(), oldRaw); } catch (_) {}
        S.loadError = true;
        return null;
      }
    }
    return null;
  }

  function save() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(S.st)); }
    catch (e) { toast('保存失败：手机存储空间可能已满'); }
  }
  function addLog(text) {
    S.st.log.unshift({ t: nowISO(), text: text });
    if (S.st.log.length > 200) S.st.log.length = 200;
  }

  function seedState() {
    return normalize({
      v: 2,
      settings: { fx: { USD: 7.15, HKD: 0.92 }, lastBackup: null, createdAt: nowISO(), bigThreshold: 5000 },
      cashflow: { months: [], items: [] },
      cashCategories: defaultCashCategories(),
      groups: defaultGroups(),
      accounts: [
        { id: uid(), name: '招商银行', color: '#C8102E' },
        { id: uid(), name: '支付宝', color: '#1677FF' },
        { id: uid(), name: '微信', color: '#07C160' },
        { id: uid(), name: '京东金融', color: '#E1251B' },
        { id: uid(), name: '富途牛牛', color: '#F5A623' },
        { id: uid(), name: '汇丰投资', color: '#DB0011' },
        { id: uid(), name: '东方财富', color: '#D0021B' }
      ],
      holdings: [], rules: [], snapshots: [], flows: [], skipped: [], log: []
    });
  }

  // ---------------------------------------------------------------- 业务
  function rate(ccy) { return ccy === 'CNY' ? 1 : (num(S.st.settings.fx[ccy]) || 1); }
  function toCNY(v, h) { return num(v) * rate(h ? h.ccy : 'CNY'); }
  function sortedSnapshots() {
    return S.st.snapshots.slice().sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  }
  function holdingsById() { var m = {}; S.st.holdings.forEach(function (h) { m[h.id] = h; }); return m; }
  function groupById(id) {
    return S.st.groups.filter(function (g) { return g.id === id; })[0] || S.st.groups[S.st.groups.length - 1];
  }
  function kindOf(h) { return (groupById(h.groupId) || {}).kind || 'other'; }
  function snapTotal(s) { return sum(S.st.holdings, function (h) { return toCNY(s.items[h.id], h); }); }
  function firstIndexMap(snaps) {
    var m = {};
    S.st.holdings.forEach(function (h) {
      for (var i = 0; i < snaps.length; i++) {
        if (snaps[i].items[h.id] != null) { m[h.id] = i; break; }
      }
    });
    return m;
  }
  function periodFlows(from, to, byId) {
    var out = [];
    S.st.flows.forEach(function (f) {
      if (!(f.date > from && f.date <= to)) return;
      var h = byId[f.holdingId];
      if (!h) return;
      out.push({ date: f.date, amount: (f.kind === 'in' ? 1 : -1) * num(f.amount) * rate(h.ccy), hid: h.id, raw: f });
    });
    return out;
  }
  function injectionsFor(i, snaps, from, to) {
    var out = [];
    if (!snaps[i - 1]) return out;
    var fi = firstIndexMap(snaps);
    S.st.holdings.forEach(function (h) {
      if (fi[h.id] !== i) return;
      var amount = h.cost > 0 ? h.cost : num(snaps[i].items[h.id]);
      if (!(amount > 0)) return;
      var d = (h.costDate && h.costDate > from && h.costDate <= to) ? h.costDate : snaps[i].date;
      out.push({ date: d, amount: toCNY(amount, h), hid: h.id, injected: true });
    });
    return out;
  }

  function analyze(snapId) {
    var st = S.st, snaps = sortedSnapshots();
    var byId = holdingsById();
    var res = { snaps: snaps, empty: !snaps.length, byId: byId };
    if (!snaps.length) return res;

    var idx = snaps.length - 1;
    if (snapId) {
      for (var i = 0; i < snaps.length; i++) if (snaps[i].id === snapId) idx = i;
    }
    var latest = snaps[idx];
    var prev = idx > 0 ? snaps[idx - 1] : null;
    res.idx = idx; res.latest = latest; res.prev = prev; res.snapTotal = snapTotal;

    var bIdx = -1;
    if (st.baseline) {
      for (var bi = 0; bi <= idx; bi++) if (snaps[bi].id === st.baseline) { bIdx = bi; break; }
    }
    res.baselineIdx = bIdx;
    res.baseline = bIdx >= 0 ? snaps[bIdx] : null;
    res.total = snapTotal(latest);
    res.prevTotal = prev ? snapTotal(prev) : null;

    res.positions = st.holdings.filter(function (h) { return !h.archived; }).map(function (h) {
      var mv = num(latest.items[h.id]);
      var prevMV = (prev && prev.items[h.id] != null)
        ? num(prev.items[h.id])
        : (h.cost > 0 ? num(h.cost) : mv);
      var flows = periodFlows(prev ? prev.date : (h.costDate || latest.date), latest.date, byId)
        .filter(function (f) { return f.hid === h.id; });
      var netIn = sum(flows, function (f) { return f.amount; });
      var ret = null;
      if (prev) {
        ret = C.periodReturn({
          beginMV: toCNY(prevMV, h), endMV: toCNY(mv, h),
          start: prev.date, end: latest.date, flows: flows
        });
      }
      var isIns = typeOf(h) === 'insurance';
      return {
        h: h, mv: mv, cny: toCNY(mv, h), prevMV: prevMV, netIn: netIn,
        profit: isIns ? 0 : toCNY(mv, h) - toCNY(prevMV, h) - netIn,
        ret: isIns ? null : ret,
        group: groupById(h.groupId), kind: kindOf(h), isInsurance: isIns
      };
    }).filter(function (p) { return p.mv !== 0 || p.prevMV !== 0; });

    // 分组
    res.byGroup = st.groups.map(function (g) {
      var list = res.positions.filter(function (p) { return p.h.groupId === g.id; });
      var v = sum(list, function (p) { return p.cny; });
      var pv = sum(list, function (p) { return toCNY(p.prevMV, p.h); });
      return { id: g.id, name: g.name, color: g.color, kind: g.kind, value: v, prev: pv, count: list.length, pct: res.total ? v / res.total : 0 };
    }).filter(function (x) { return x.value > 0; });

    // 权益/债券/现金
    res.byKind = KINDS.map(function (k) {
      var list = res.positions.filter(function (p) { return p.kind === k.id; });
      var v = sum(list, function (p) { return p.cny; });
      return { id: k.id, name: k.name, color: k.color, value: v, pct: res.total ? v / res.total : 0 };
    }).filter(function (x) { return x.value > 0; });

    res.byAccount = st.accounts.map(function (a) {
      var list = res.positions.filter(function (p) { return p.h.accountId === a.id; });
      var v = sum(list, function (p) { return p.cny; });
      var pv = sum(list, function (p) { return toCNY(p.prevMV, p.h); });
      return { id: a.id, name: a.name, color: a.color, value: v, prev: pv, pct: res.total ? v / res.total : 0, count: list.length };
    }).filter(function (x) { return x.value > 0; }).sort(function (a, b) { return b.value - a.value; });

    res.byCcy = Object.keys(CCY).map(function (k) {
      var v = sum(res.positions.filter(function (p) { return p.h.ccy === k; }), function (p) { return p.cny; });
      return { id: k, name: CCY[k].name, value: v, pct: res.total ? v / res.total : 0 };
    }).filter(function (x) { return x.value > 0; });

    // 收益口径：总资产 = 全部持仓（剔除保险）；投资 = 再剔除现金
    var keepCore = function (h) { return typeOf(h) !== 'insurance'; };
    var keepInvest = function (h) { return typeOf(h) !== 'insurance' && typeOf(h) !== 'cash'; };

    function perfFor(keep) {
      var hs = st.holdings.filter(keep);
      function tot(s) { return sum(hs, function (h) { return toCNY(s.items[h.id], h); }); }
      var out = {};
      out.total = tot(latest);
      out.prevTotal = prev ? tot(prev) : null;

      var startDate, beginMV, pFlows;
      if (bIdx >= 0 && idx === bIdx) { startDate = latest.date; beginMV = out.total; pFlows = []; }
      else if (prev) { startDate = prev.date; beginMV = out.prevTotal; }
      else {
        var dts = hs.filter(function (h) { return h.cost > 0; }).map(function (h) { return h.costDate || latest.date; }).sort();
        startDate = dts[0] || latest.date;
        beginMV = sum(hs, function (h) { return toCNY(h.cost > 0 ? h.cost : num(latest.items[h.id]), h); });
      }
      if (!pFlows) {
        pFlows = periodFlows(startDate, latest.date, byId).filter(function (f) {
          var h = byId[f.hid]; return h && keep(h);
        }).concat(injectionsFor(idx, snaps, startDate, latest.date).filter(function (f) {
          var h = byId[f.hid]; return h && keep(h);
        }));
      }
      var netCF = sum(pFlows, function (f) { return f.amount; });
      out.period = {
        start: startDate, end: latest.date, beginMV: beginMV, netCF: netCF,
        profit: out.total - beginMV - netCF,
        ret: beginMV > 0 ? C.periodReturn({ beginMV: beginMV, endMV: out.total, start: startDate, end: latest.date, flows: pFlows }) : null
      };

      var fi = firstIndexMap(snaps);
      var invested = 0, withdrawn = 0, cfs = [], firstDate;
      if (bIdx >= 0) {
        invested = tot(snaps[bIdx]); firstDate = snaps[bIdx].date;
        cfs.push({ date: firstDate, amount: -invested });
        st.flows.forEach(function (f) {
          if (!(f.date > firstDate && f.date <= latest.date)) return;
          var h = byId[f.holdingId]; if (!h || !keep(h)) return;
          var a = num(f.amount) * rate(h.ccy);
          if (f.kind === 'in') { invested += a; cfs.push({ date: f.date, amount: -a }); }
          else { withdrawn += a; cfs.push({ date: f.date, amount: a }); }
        });
      } else {
        hs.forEach(function (h) {
          var k = fi[h.id]; if (k == null) return;
          var base = h.cost > 0 ? h.cost : num(snaps[k].items[h.id]);
          var bd = (h.cost > 0 && h.costDate) ? h.costDate : snaps[k].date;
          invested += toCNY(base, h);
          cfs.push({ date: bd, amount: -toCNY(base, h) });
        });
        st.flows.forEach(function (f) {
          if (!(f.date <= latest.date)) return;
          var h = byId[f.holdingId]; if (!h || !keep(h)) return;
          var a = num(f.amount) * rate(h.ccy);
          if (f.kind === 'in') { invested += a; cfs.push({ date: f.date, amount: -a }); }
          else { withdrawn += a; cfs.push({ date: f.date, amount: a }); }
        });
        firstDate = cfs.length ? cfs.reduce(function (a, c) { return c.date < a ? c.date : a; }, cfs[0].date) : latest.date;
      }

      cfs.push({ date: latest.date, amount: out.total });
      out.invested = invested; out.withdrawn = withdrawn;
      out.cumProfit = out.total + withdrawn - invested;
      out.cumRet = invested > 0 ? out.cumProfit / invested : null;
      out.days = C.daysBetween(firstDate, latest.date);
      out.xirr = out.days > 0 ? C.xirr(cfs) : null;

      var rs = [];
      for (var j = (bIdx >= 0 ? bIdx + 1 : 1); j <= idx; j++) {
        var d0 = snaps[j - 1].date, d1 = snaps[j].date;
        var b = tot(snaps[j - 1]), e = tot(snaps[j]);
        var fl = periodFlows(d0, d1, byId).filter(function (f) {
          var h = byId[f.hid]; return h && keep(h);
        }).concat(injectionsFor(j, snaps, d0, d1).filter(function (f) {
          var h = byId[f.hid]; return h && keep(h);
        }));
        rs.push(C.periodReturn({ beginMV: b, endMV: e, start: d0, end: d1, flows: fl }));
      }
      out.twr = C.linkReturns(rs);
      out.twrDays = C.daysBetween(bIdx >= 0 ? snaps[bIdx].date : snaps[0].date, latest.date);
      out.twrAnnual = C.annualize(out.twr, out.twrDays);
      return out;
    }

    var perf = perfFor(keepCore);
    var perfInvest = perfFor(keepInvest);
    res.perf = perf;
    res.investPerf = perfInvest;

    // 保险：计入总资产，不参与收益
    var insHs = st.holdings.filter(function (h) { return typeOf(h) === 'insurance'; });
    var insEnd = sum(insHs, function (h) { return toCNY(latest.items[h.id], h); });
    var insBegin;
    if (bIdx >= 0 && idx === bIdx) insBegin = insEnd;
    else if (prev) insBegin = sum(insHs, function (h) { return toCNY(prev.items[h.id], h); });
    else insBegin = sum(insHs, function (h) { return toCNY(h.cost > 0 ? h.cost : num(latest.items[h.id]), h); });
    var insFlows = sum(periodFlows(perf.period.start, latest.date, byId).filter(function (f) {
      var h = byId[f.hid]; return h && typeOf(h) === 'insurance';
    }), function (f) { return f.amount; });
    res.insurance = { total: insEnd, begin: insBegin, flows: insFlows, change: insEnd - insBegin - insFlows };

    // 兼容字段：主口径 = 总资产（含现金，剔除保险）
    res.period = perf.period;
    res.period.dividends = sum(st.flows.filter(function (f) {
      if (!(f.note && f.note.indexOf('分红') === 0 && f.date > perf.period.start && f.date <= latest.date)) return false;
      var h = byId[f.holdingId]; return h && keepCore(h);
    }), function (f) { return num(f.amount) * rate((byId[f.holdingId] || {}).ccy); });
    res.invested = perf.invested;
    res.withdrawn = perf.withdrawn;
    res.cumProfit = perf.cumProfit;
    res.cumRet = perf.cumRet;
    res.days = perf.days;
    res.xirr = perf.xirr;
    res.twr = perf.twr;
    res.twrDays = perf.twrDays;
    res.twrAnnual = perf.twrAnnual;
    res.investXirr = perfInvest.xirr;
    res.investTwrAnnual = perfInvest.twrAnnual;

    // 每个持仓的成本（资产页显示累计盈亏用）
    var fi2 = firstIndexMap(snaps);
    st.holdings.forEach(function (h) {
      var k = fi2[h.id];
      if (k == null) return;
      var base = h.cost > 0 ? h.cost : num(snaps[k].items[h.id]);
      res.positions.forEach(function (p) { if (p.h.id === h.id) p.cost = toCNY(base, h); });
    });

    // 历史序列
    res.series = snaps.slice(0, idx + 1).map(function (s, i) {
      var v = snapTotal(s);
      var pv = i > 0 ? snapTotal(snaps[i - 1]) : null;
      return { date: s.date, value: v, delta: pv == null ? null : v - pv, pct: pv ? (v - pv) / pv : null, id: s.id };
    });
    return res;
  }

  function ruleLabel(r) {
    var w = ['日', '一', '二', '三', '四', '五', '六'][num(r.day) % 7];
    if (r.freq === 'daily') return '每天 · 交易日';
    if (r.freq === 'weekly') return '每周 · 周' + w;
    if (r.freq === 'biweekly') return '每两周 · 周' + w;
    return '每月 ' + r.day + ' 日';
  }

  // ---------------------------------------------------------------- 定投流水
  function materializeRules() {
    var st = S.st, today = todayISO(), changed = false;
    var existing = {};
    st.flows.forEach(function (f) { if (f.auto) existing[f.id] = 1; });
    (st.skipped || []).forEach(function (id) { existing[id] = 1; });

    function push(rule, dateStr, id) {
      if (existing[id]) return;
      st.flows.push({
        id: id, date: dateStr, holdingId: rule.holdingId, amount: num(rule.amount),
        kind: 'in', note: rule.note || '定投', auto: true, ruleId: rule.id
      });
      existing[id] = 1;
      changed = true;
    }

    (st.rules || []).forEach(function (r) {
      if (!r || r.active === false || !(num(r.amount) > 0) || !r.holdingId) return;
      var h = st.holdings.filter(function (x) { return x.id === r.holdingId; })[0];
      if (h && h.type && h.type !== 'fund') return; // 定投只给基金
      var start = r.start || today;
      var endD = new Date(today + 'T00:00:00');

      if (r.freq === 'daily') {
        var dd = new Date(start + 'T00:00:00');
        var guardD = 0;
        while (dd <= endD && guardD++ < 20000) {
          var wd = dd.getDay();
          if (wd !== 0 && wd !== 6) {
            var ds = ymd(dd);
            if (ds >= start && ds <= today) push(r, ds, 'auto:' + r.id + ':' + ds);
          }
          dd.setDate(dd.getDate() + 1);
        }
        return;
      }

      if (r.freq === 'weekly' || r.freq === 'biweekly') {
        var step = r.freq === 'weekly' ? 7 : 14;
        var target = num(r.day) % 7;
        var d = new Date(start + 'T00:00:00');
        var guard = 0;
        while (d.getDay() !== target && guard++ < 7) d.setDate(d.getDate() + 1);
        guard = 0;
        while (d <= endD && guard++ < 5000) {
          var ds2 = ymd(d);
          if (ds2 >= start && ds2 <= today) push(r, ds2, 'auto:' + r.id + ':' + ds2);
          d.setDate(d.getDate() + step);
        }
        return;
      }

      var m = new Date(start + 'T00:00:00');
      var guardM = 0;
      while (m <= endD && guardM++ < 600) {
        var y = m.getFullYear(), mo = m.getMonth();
        var lastDay = new Date(y, mo + 1, 0).getDate();
        var day = Math.min(Math.max(1, num(r.day) || 1), lastDay);
        var dateStr = y + '-' + pad(mo + 1) + '-' + pad(day);
        if (dateStr >= start && dateStr <= today) push(r, dateStr, 'auto:' + r.id + ':' + y + '-' + pad(mo + 1));
        m = new Date(y, mo + 1, 1);
      }
    });
    if (changed) save();
  }

  // ---------------------------------------------------------------- 图形
  function tabbarHTML(active) {
    var tabs = [['overview', '总览'], ['record', '记账'], ['assets', '资产'], ['more', '更多']];
    var icons = {
      overview: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></svg>',
      record: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3h10a2 2 0 0 1 2 2v16l-3-2-2 2-2-2-2 2-3-2V5a2 2 0 0 1 2-2Z"/><path d="M9 8h6M9 12h4"/></svg>',
      assets: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a9 9 0 1 0 9 9h-9V3Z"/><path d="M15 3.6A9 9 0 0 1 20.4 9H15V3.6Z"/></svg>',
      more: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/></svg>'
    };
    return '<div class="tabs">' + tabs.map(function (t) {
      return '<button class="tab ' + (active === t[0] ? 'active' : '') + '" data-act="goto" data-view="' + t[0] + '">' +
        icons[t[0]] + '<span>' + t[1] + '</span></button>';
    }).join('') + '</div>';
  }

  function donut(segs, size, centerLabel, centerValue) {
    size = size || 148;
    var total = sum(segs, function (s) { return s.value; });
    if (!(total > 0)) return '<svg width="' + size + '" height="' + size + '"></svg>';
    var body = '';
    if (segs.length === 1) {
      body = '<circle cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + (size / 2 - 9) + '" fill="none" stroke="' + segs[0].color + '" stroke-width="17"/>';
    } else {
      var r = size / 2 - 9, cx = size / 2, cy = size / 2, a = -Math.PI / 2;
      segs.forEach(function (s) {
        var a1 = a + (Math.PI * 2 * s.value / total);
        var x0 = cx + r * Math.cos(a), y0 = cy + r * Math.sin(a);
        var x1 = cx + r * Math.cos(a1), y1 = cy + r * Math.sin(a1);
        // 段与段之间留一点缝
        var gap = 0.018;
        var a0g = a + gap, a1g = a1 - gap;
        if (a1g > a0g) {
          x0 = cx + r * Math.cos(a0g); y0 = cy + r * Math.sin(a0g);
          x1 = cx + r * Math.cos(a1g); y1 = cy + r * Math.sin(a1g);
          body += '<path d="M' + x0.toFixed(2) + ' ' + y0.toFixed(2) + ' A' + r + ' ' + r + ' 0 ' +
            ((a1g - a0g) > Math.PI ? 1 : 0) + ' 1 ' + x1.toFixed(2) + ' ' + y1.toFixed(2) +
            '" fill="none" stroke="' + s.color + '" stroke-width="17"/>';
        }
        a = a1;
      });
    }
    var center = '';
    if (centerValue != null) {
      center = '<text x="' + size / 2 + '" y="' + (size / 2 - 2) + '" text-anchor="middle" font-size="10" fill="#8AA09B">' + esc(centerLabel || '') + '</text>' +
        '<text x="' + size / 2 + '" y="' + (size / 2 + 16) + '" text-anchor="middle" font-size="17" font-weight="600" fill="#14312C">' + esc(centerValue) + '</text>';
    }
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + ' ' + size + '">' + body + center + '</svg>';
  }

  function trendChart(series, w, h) {
    w = w || 320; h = h || 150;
    if (!series || !series.length) return '';
    var vals = series.map(function (s) { return s.value; });
    var min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
    if (max === min) { max = min + 1; }
    var pad = (max - min) * 0.18;
    var lo = Math.max(0, min - pad), hi = max + pad;
    var L = 42, R = 8, T = 12, B = 20;
    var iw = w - L - R, ih = h - T - B;
    function X(i) { return series.length === 1 ? L + iw / 2 : L + iw * i / (series.length - 1); }
    function Y(v) { return T + ih - ih * (v - lo) / (hi - lo); }

    var grid = '', labels = '';
    [0, 0.5, 1].forEach(function (t) {
      var v = lo + (hi - lo) * t;
      var y = Y(v);
      grid += '<line x1="' + L + '" y1="' + y.toFixed(1) + '" x2="' + (w - R) + '" y2="' + y.toFixed(1) + '" stroke="#EDF3F2" stroke-width="1"/>';
      labels += '<text x="' + (L - 6) + '" y="' + (y + 3.5).toFixed(1) + '" text-anchor="end" font-size="9" fill="#9FB2AE">' + wan(v) + '</text>';
    });

    var pts = series.map(function (s, i) { return [X(i), Y(s.value)]; });
    var d = pts.map(function (p, i) { return (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join(' ');
    var area = d + ' L' + pts[pts.length - 1][0].toFixed(1) + ' ' + (h - B) + ' L' + pts[0][0].toFixed(1) + ' ' + (h - B) + ' Z';
    var dots = pts.map(function (p, i) {
      var last = i === pts.length - 1;
      return '<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="' + (last ? 4 : 2.8) + '" fill="#fff" stroke="#0FA79B" stroke-width="' + (last ? 2.4 : 1.6) + '"/>';
    }).join('');

    var first = series[0].date.slice(0, 7), lastD = series[series.length - 1].date.slice(0, 7);
    var xlabels = '<text x="' + L + '" y="' + (h - 5) + '" font-size="9" fill="#9FB2AE">' + first + '</text>' +
      '<text x="' + (w - R) + '" y="' + (h - 5) + '" text-anchor="end" font-size="9" fill="#9FB2AE">' + lastD + '</text>';

    return '<svg class="trend" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none">' +
      '<defs><linearGradient id="gtrend" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="#0FA79B" stop-opacity="0.22"/><stop offset="100%" stop-color="#0FA79B" stop-opacity="0"/></linearGradient></defs>' +
      grid + '<path d="' + area + '" fill="url(#gtrend)"/>' +
      '<path d="' + d + '" fill="none" stroke="#0FA79B" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>' +
      dots + xlabels + labels + '</svg>';
  }

  function groupChips(active, act) {
    return S.st.groups.filter(function (g) {
      return S.st.holdings.some(function (h) { return !h.archived && h.groupId === g.id; });
    }).map(function (g) {
      return '<button class="chip ' + (active === g.id ? 'on' : '') + '" data-act="' + act + '" data-id="' + g.id + '">' +
        '<span class="dot" style="background:' + g.color + '"></span>' + esc(g.name) + '</button>';
    }).join('');
  }

  // ---------------------------------------------------------------- 总览
  function emptyStateHTML() {
    var steps = [
      ['1', '添加持仓或批量导入', '平台、分组、基金代码（填了就能自动取净值）'],
      ['2', '「记账」→ 填写市值', '填过基金代码的，一键按净值更新'],
      ['3', '每季度重复第 2 步', '定投自动记账，收益自动算好']
    ].map(function (x) {
      return '<div class="item"><span class="step-no">' + x[0] + '</span>' +
        '<div class="item-main"><div class="item-name">' + x[1] + '</div>' +
        '<div class="item-meta">' + x[2] + '</div></div></div>';
    }).join('');
    return '<div class="card empty">' +
      '<div class="empty-icon"><svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="#0FA79B" stroke-width="1.3" stroke-linecap="round"><path d="M12 3a9 9 0 1 0 9 9h-9V3Z"/><path d="M15 3.6A9 9 0 0 1 20.4 9H15V3.6Z"/></svg></div>' +
      '<h3>先建一次底</h3>' +
      '<p>七个平台的持仓录一遍，大概 10 分钟。<br>之后每季度只改有变动的数字。</p>' +
      '<button class="primary big" data-act="new-holding">＋ 添加第一个持仓</button>' +
      '<div style="height:10px"></div>' +
      '<button class="ghost" data-act="import-sheet" style="width:100%">批量粘贴导入</button>' +
      '<div style="height:10px"></div>' +
      '<button class="ghost" data-act="import" style="width:100%">换手机了？从备份恢复</button>' +
      '</div>' +
      '<div class="card"><div class="card-head"><h2>三步开始</h2></div><div class="list">' + steps + '</div></div>';
  }

  function viewOverview() {
    var a = analyze();
    var head = '<div class="top"><div class="brand">家底<span>家庭投资账本</span></div>' +
      '<div class="top-actions">' +
      '<button class="icon-btn" data-act="new-holding" aria-label="添加持仓">＋</button>' +
      '<button class="icon-btn" data-act="goto" data-view="more" aria-label="设置">···</button>' +
      '</div></div>';
    if (a.empty) return '<div class="page">' + head + emptyStateHTML() + '</div>';

    var p = a.period;
    var delta = a.prev
      ? '<span class="' + cls(p.profit) + '">' + (p.profit >= 0 ? '▲' : '▼') + ' ' + moneySigned(p.profit) +
        ' · ' + (p.ret == null ? '—' : pct(p.ret)) + '</span><span class="faint">较 ' + a.prev.date.slice(5) + '</span>'
      : '<span class="faint">建账以来 ' + pct(a.cumRet) + '</span>';

    var dim = S.dim === 'account' ? a.byAccount : (S.dim === 'kind' ? a.byKind : a.byGroup);
    var segs = dim.map(function (x) { return { value: x.value, color: x.color }; });
    var legend = dim.map(function (x) {
      return '<div class="legend-row"><span class="dot" style="background:' + x.color + '"></span>' +
        '<span class="lg-name">' + esc(x.name) + '</span>' +
        '<span class="v">' + shortNum(x.value) + '</span>' +
        '<span class="p">' + (S.privacy ? '••' : (x.pct * 100).toFixed(1) + '%') + '</span></div>';
    }).join('');

    var trendRows = a.series.slice().reverse().map(function (s) {
      return '<div class="trow"><span class="td">' + s.date + '</span>' +
        '<span class="tv num">' + fmtNum(s.value) + '</span>' +
        '<span class="tp num ' + cls(s.delta) + '">' + (s.delta == null ? '—' : moneySigned(s.delta)) + '</span></div>';
    }).join('');

    var accounts = a.byAccount.map(function (x) {
      return '<div class="item" data-act="goto" data-view="assets">' +
        '<span class="dot" style="width:9px;height:9px;background:' + x.color + '"></span>' +
        '<div class="item-main"><div class="item-name">' + esc(x.name) + '</div>' +
        '<div class="item-meta">' + x.count + ' 个持仓</div></div>' +
        '<div><div class="item-val">' + money(x.value) + '</div>' +
        '<div class="item-sub">' + (S.privacy ? '••' : (x.pct * 100).toFixed(1) + '%') + '</div></div>' +
        '<span class="item-chev">›</span></div>';
    }).join('');

    return '<div class="page grid">' + head +
      '<section class="hero">' +
        '<div class="hero-label">总资产 · 折人民币</div>' +
        '<div class="hero-value"><span class="cur">¥</span>' + fmtNum(a.total) + '</div>' +
        '<div class="hero-delta">' + delta + '</div>' +
        '<div class="hero-grid">' +
          '<div><b class="' + cls(a.cumProfit) + '">' + moneySigned(a.cumProfit) + '</b><span>累计收益</span></div>' +
          '<div><b>' + pct(a.xirr) + '</b><span>累计年化</span></div>' +
          '<div><b>' + pct(a.investXirr) + '</b><span>投资年化</span></div>' +
        '</div>' +
      '</section>' +

      '<section class="card"><div class="card-head"><h2>资产配置</h2>' +
        '<div class="chips">' +
          '<button class="chip-mini ' + (S.dim === 'group' ? 'on' : '') + '" data-act="dim" data-dim="group">分组</button>' +
          '<button class="chip-mini ' + (S.dim === 'kind' ? 'on' : '') + '" data-act="dim" data-dim="kind">权益/债券/现金</button>' +
          '<button class="chip-mini ' + (S.dim === 'account' ? 'on' : '') + '" data-act="dim" data-dim="account">平台</button>' +
        '</div></div>' +
        '<div class="alloc">' + donut(segs, 132, '', '') + '<div class="legend">' + legend + '</div></div>' +
      '</section>' +

      '<section class="card"><div class="card-head"><h2>总资产趋势</h2><span class="small faint">' + a.series.length + ' 期</span></div>' +
        trendChart(a.series) +
        '<div class="trend-list">' + trendRows + '</div>' +
      '</section>' +

      (function () {
        var rows = cfRows('home');
        var has = rows.some(function (r) { return r.income != null || r.expense != null || r.invest != null; });
        if (!has) return '';
        return '<section class="card span2"><div class="card-head"><h2>收入 · 支出 · 投资投入</h2>' +
          '<span class="small faint">净储蓄 = 收入 − 支出</span></div>' +
          cfLegend('home') + cfChart(rows, 'home', S.cfMonth) +
          '<p class="footnote" style="margin:8px 0 0">点某个月看那个月的收支</p></section>';
      })() +

      '<section class="card span2"><div class="card-head"><h2>按平台</h2>' +
        '<button class="link" data-act="goto" data-view="assets">明细</button></div>' +
        '<div class="list">' + accounts + '</div></section>' +
      (a.baseline ? '<p class="footnote" style="margin-bottom:0">收益自 ' + a.baseline.date + ' 起算</p>' : '') +
      '<p class="footnote">数据只在这台手机上 · 每季度记得导出备份</p>' +
      '</div>';
  }

  // ---------------------------------------------------------------- 记账
  function quarterOf(d) {
    var m = parseInt(d.slice(5, 7), 10);
    return d.slice(0, 4) + ' 年 Q' + Math.ceil(m / 3);
  }

  function viewRecord() {
    var snaps = sortedSnapshots();
    var last = snaps[snaps.length - 1];
    var days = last ? C.daysBetween(last.date, todayISO()) : 0;
    var qu = quarterOf(todayISO());
    var due = !last ? '还没有任何记录' : '上次 ' + last.date + ' · 已过 ' + days + ' 天';
    var cta = last ? '开始新一期记录' : '开始建账';

    var rules = (S.st.rules || []).filter(function (r) { return r.active !== false && num(r.amount) > 0; });
    var monthly = sum(rules, function (r) {
      var h = S.st.holdings.filter(function (x) { return x.id === r.holdingId; })[0];
      var perMonth = r.freq === 'daily' ? 21.7 : r.freq === 'weekly' ? 4.33 : r.freq === 'biweekly' ? 2.17 : 1;
      return num(r.amount) * perMonth * rate(h ? h.ccy : 'CNY');
    });
    var ruleRows = rules.map(function (r) {
      var h = S.st.holdings.filter(function (x) { return x.id === r.holdingId; })[0];
      if (!h) return '';
      return '<div class="item" data-act="edit-holding" data-id="' + h.id + '">' +
        '<div class="item-main"><div class="item-name">' + esc(h.name) + '</div>' +
        '<div class="item-meta">' + ruleLabel(r) + ' · 自动计入</div></div>' +
        '<div class="item-val">' + money(r.amount, h.ccy) + '</div>' +
        '<span class="item-chev">›</span></div>';
    }).join('');

    var histRows = snaps.slice().reverse().map(function (s, i) {
      var idx = snaps.length - 1 - i;
      var pre = idx > 0 ? snapTotal(snaps[idx - 1]) : null;
      var total = snapTotal(s);
      var diff = pre == null ? null : total - pre;
      return '<div class="item"><div class="item-main" data-act="open-report" data-id="' + s.id + '">' +
        '<div class="item-name">' + s.date + '</div>' +
        '<div class="item-meta">第 ' + (idx + 1) + ' 期' + (s.updatedAt ? ' · 改过' : '') + '</div></div>' +
        '<div class="item-val-wrap" data-act="open-report" data-id="' + s.id + '">' +
        '<div class="item-val">' + money(total) + '</div>' +
        '<div class="item-sub ' + cls(diff) + '">' + (diff == null ? '—' : moneySigned(diff)) + '</div></div>' +
        '<button class="icon-btn sm" data-act="edit-snapshot" data-date="' + s.date + '" aria-label="编辑">✎</button></div>';
    }).join('');

    var fundCount = S.st.holdings.filter(function (h) { return !h.archived && h.code; }).length;

    return '<div class="page grid">' +
      '<h1 class="page-title">记账</h1>' +
      '<div class="card span2">' +
        '<div class="card-head"><h2>' + qu + ' 这期</h2><span class="small faint">' + due + '</span></div>' +
        '<p class="small muted" style="margin:0 0 14px">' +
          (fundCount ? '已关联 ' + fundCount + ' 只基金，可以在录入页一键按净值更新。' : '给基金填上代码，录入页就能按净值自动算市值。') +
          (rules.length ? ' 定投自动记入约 ¥' + fmtNum(monthly) + ' / 月。' : '') +
        '</p>' +
        '<div class="field" style="margin-bottom:14px"><label>记录日期</label>' +
        '<input id="start-date" type="date" value="' + todayISO() + '"></div>' +
        '<button class="primary big" data-act="start-entry">' + cta + ' →</button>' +
        '<div class="btn-row" style="margin-top:10px">' +
          '<button class="ghost" data-act="new-holding">＋ 添加持仓</button>' +
          '<button class="ghost" data-act="import-sheet">⇪ 批量导入</button>' +
        '</div>' +
      '</div>' +
      (function () {
        var cf = S.st.cashflow || { months: [], items: [] };
        var curYM = todayISO().slice(0, 7);
        var rec = cf.months.filter(function (m) { return m.month === curYM; })[0] ||
          cf.months.slice().sort(function (a, b) { return a.month < b.month ? 1 : -1; })[0];
        var ysum = 0, yexp = 0;
        cf.months.filter(function (m) { return m.month.slice(0, 4) === curYM.slice(0, 4); }).forEach(function (m) { ysum += num(m.income); yexp += num(m.expense); });
        return '<div class="card span2"><div class="card-head"><h2>家庭收支</h2>' +
          '<button class="link" data-act="goto" data-view="cashflow">全部 ›</button></div>' +
          (rec
            ? '<div class="legend">' +
              '<div class="legend-row"><span></span><span class="lg-name">' + rec.month + ' 收入</span><span class="v">' + money(rec.income) + '</span><span class="p"></span></div>' +
              '<div class="legend-row"><span></span><span class="lg-name">' + rec.month + ' 支出</span><span class="v">' + money(rec.expense) + '</span><span class="p"></span></div>' +
              '<div class="legend-row"><span></span><span class="lg-name">结余</span><span class="v ' + cls(num(rec.income) - num(rec.expense)) + '">' + moneySigned(num(rec.income) - num(rec.expense)) + '</span><span class="p">' + (num(rec.income) > 0 ? pct((num(rec.income) - num(rec.expense)) / num(rec.income)) : '—') + '</span></div>' +
              '</div>'
            : '<p class="small muted" style="margin:0 0 10px">还没有收支记录。每月记一次「收入 + 支出」，大项单独记。</p>') +
          '<div class="btn-row" style="margin-top:10px">' +
            '<button class="ghost" data-act="new-month">记 ' + curYM + '</button>' +
            '<button class="ghost" data-act="new-big">＋ 记大项</button>' +
          '</div></div>';
      })() +
      '<div class="card"><div class="card-head"><h2>定投计划</h2>' +
        '<button class="link" data-act="goto" data-view="assets">管理</button></div>' +
        (rules.length ? '<div class="list">' + ruleRows + '</div>'
          : '<p class="small muted">还没有定投计划。在「资产」里点开一个持仓，填上每月金额即可。</p>') +
      '</div>' +
      '<div class="card"><div class="card-head"><h2>资金流水</h2>' +
        '<button class="link" data-act="goto" data-view="flows">全部 ' + S.st.flows.length + ' 笔 ›</button></div>' +
        '<p class="small muted" style="margin:0 0 12px">大额转入、卖出取现、追加投资都记在这里；分红会自动记。</p>' +
        '<button class="ghost" data-act="new-flow" style="width:100%">＋ 记一笔资金变动</button>' +
      '</div>' +
      '<div class="card span2"><div class="card-head"><h2>历史记录</h2><span class="small faint">' + snaps.length + ' 期</span></div>' +
        (snaps.length ? '<div class="list">' + histRows + '</div>' : '<p class="small muted">还没有记录。</p>') +
      '</div>' +
      '</div>';
  }

  // ---------------------------------------------------------------- 资产
  function viewAssets() {
    var a = analyze();
    var latest = a.latest || { items: {}, nav: {}, date: '' };
    var byGroup = S.assetDim === 'group';
    var byId = holdingsById();
    // 累计盈亏 = 市值 − 初始成本 − 后续净投入（与结算页累计收益同一口径）
    var costByH = {};
    (a.positions || []).forEach(function (p) { if (p.cost != null) costByH[p.h.id] = p.cost; });
    var netFlowByH = {};
    (S.st.flows || []).forEach(function (f) {
      if (f.date > latest.date) return;
      var fh = byId[f.holdingId];
      if (!fh) return;
      var v = num(f.amount) * rate(fh.ccy) * (f.kind === 'in' ? 1 : -1);
      netFlowByH[f.holdingId] = (netFlowByH[f.holdingId] || 0) + v;
    });

    function holdingRow(h) {
      var mv = num(latest.items[h.id]);
      var cost = costByH[h.id] != null ? costByH[h.id] : null;
      var gain = cost != null ? toCNY(mv, h) - cost - (netFlowByH[h.id] || 0) : null;
      var g = groupById(h.groupId);
      var t = typeOf(h);
      var meta = TYPES[t];
      var extra = '';
      if (hasUnitsType(h) && h.units) extra = qtyStr(h.units) + ' ' + (t === 'gold' ? '克' : '股');
      var priceInfo = (latest.prices && latest.prices[h.id]) ? ' @ ' + qtyStr(latest.prices[h.id].price) : '';
      return '<div class="item" data-act="edit-holding" data-id="' + h.id + '">' +
        '<span class="dot" style="background:' + (g ? g.color : '#ccc') + '"></span>' +
        '<div class="item-main"><div class="item-name">' + esc(h.name) + '</div>' +
        '<div class="item-meta"><span class="tag">' + meta.short + '</span>' +
        (byGroup ? '' : '<span>' + esc(g ? g.name : '') + '</span>') +
        (h.code ? '<span class="mono">' + esc(h.code) + '</span>' : '') +
        (extra ? '<span>' + extra + esc(priceInfo) + '</span>' : '') +
        (h.ccy !== 'CNY' ? '<span>' + h.ccy + '</span>' : '') +
        (!h.code && hasCodeType(h) ? '<span class="tag warn">无代码</span>' : '') +
        '</div></div>' +
        '<div><div class="item-val">' + money(mv, h.ccy) + '</div>' +
        '<div class="item-sub ' + (gain == null ? '' : cls(gain)) + '">' + (gain == null ? '—' : moneySigned(gain)) + '</div></div>' +
        '<span class="item-chev">›</span></div>';
    }

    var body = '';
    if (byGroup) {
      body = S.st.groups.map(function (g) {
        var list = S.st.holdings.filter(function (h) { return !h.archived && h.groupId === g.id; });
        if (!list.length) return '';
        list.sort(function (x, y) { return num(latest.items[y.id]) - num(latest.items[x.id]); });
        var tot = sum(list, function (h) { return toCNY(num(latest.items[h.id]), h); });
        var closed = !!S.groupCollapsed[g.id];
        return '<section class="card"><div class="card-head toggle" data-act="toggle-group" data-id="' + g.id + '"><h2>' +
          '<span class="dot" style="background:' + g.color + ';margin-right:7px"></span>' + esc(g.name) + '</h2>' +
          '<span class="small faint">' + list.length + ' 只 · ' + money(tot) + ' ' + (closed ? '▸' : '▾') + '</span></div>' +
          (closed ? '' : '<div class="list">' + list.map(holdingRow).join('') + '</div>') + '</section>';
      }).join('');
    } else {
      body = S.st.accounts.map(function (acc) {
        var list = S.st.holdings.filter(function (h) { return !h.archived && h.accountId === acc.id; });
        if (!list.length) return '';
        var tot = sum(list, function (h) { return toCNY(num(latest.items[h.id]), h); });
        var open = !!S.assetOpen[acc.id];
        return '<section class="card"><div class="card-head toggle" data-act="toggle-account" data-id="' + acc.id + '"><h2>' + esc(acc.name) + '</h2>' +
          '<span class="small faint">' + list.length + ' 只 · ' + money(tot) + ' ' + (open ? '▾' : '▸') + '</span></div>' +
          (open ? '<div class="list">' + list.map(holdingRow).join('') + '</div>' : '') + '</section>';
      }).join('');
    }

    var empty = !S.st.holdings.filter(function (h) { return !h.archived; }).length;
    var noCode = S.st.holdings.filter(function (h) { return !h.archived && hasCodeType(h) && !h.code; }).length;

    return '<div class="page grid">' +
      '<div class="top"><h1 class="page-title" style="margin:0">资产</h1>' +
        '<div class="top-actions">' +
          '<button class="top-add" data-act="import-sheet">导入</button>' +
          '<button class="top-add solid" data-act="new-holding">＋ 持仓</button>' +
        '</div></div>' +
      '<div class="chips" style="margin-bottom:12px">' +
        '<button class="chip-mini ' + (!byGroup ? 'on' : '') + '" data-act="asset-dim" data-dim="account">按平台</button>' +
        '<button class="chip-mini ' + (byGroup ? 'on' : '') + '" data-act="asset-dim" data-dim="group">按分组</button>' +
      '</div>' +
      (noCode ? '<div class="card tight span2" data-act="code-sheet"><span>' + noCode + ' 只持仓还没填代码，填了才能一键刷新</span><b class="link">去填 ›</b></div>' : '') +
      (empty ? '<div class="card empty"><div class="empty-icon">＋</div><h3>还没有持仓</h3>' +
        '<p>可以一个个添加，也可以把基金列表粘贴进来批量建。</p>' +
        '<button class="primary" data-act="new-holding">添加持仓</button>' +
        '<div style="height:10px"></div><button class="ghost" style="width:100%" data-act="import-sheet">批量粘贴导入</button></div>' : body) +
      '<p class="footnote">点持仓可改分组、基金代码、成本和定投</p>' +
      '</div>';
  }

  // ---------------------------------------------------------------- 流水
  function viewFlows() {
    var byId = holdingsById();
    var all = S.st.flows.slice().sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
    var list = all.slice(0, 200);
    var inflow = 0, outflow = 0;
    var rows = list.map(function (f) {
      var h = byId[f.holdingId];
      if (!h) return '';
      var acc = S.st.accounts.filter(function (a) { return a.id === h.accountId; })[0];
      var v = (f.kind === 'in' ? 1 : -1) * num(f.amount) * rate(h.ccy);
      if (f.kind === 'in') inflow += v; else outflow += -v;
      return '<div class="item" data-act="edit-flow" data-id="' + f.id + '">' +
        '<div class="item-main"><div class="item-name">' + esc(h.name) + '</div>' +
        '<div class="item-meta"><span>' + f.date + '</span>' + (acc ? '<span>·</span><span>' + esc(acc.name) + '</span>' : '') +
        (f.auto ? '<span class="tag">' + esc((f.note || '自动').slice(0, 4)) + '</span>' : '') + '</div></div>' +
        '<div><div class="item-val ' + (f.kind === 'in' ? 'pos' : '') + '">' +
          (f.kind === 'in' ? '+' : '-') + money(f.amount, h.ccy) + '</div>' +
        '<div class="item-sub">' + (f.kind === 'in' ? '投入' : '取出') + '</div></div>' +
        '<span class="item-chev">›</span></div>';
    }).join('');

    return '<div class="page grid">' +
      '<div class="top"><h1 class="page-title" style="margin:0">资金流水</h1>' +
        '<button class="icon-btn" data-act="new-flow">＋</button></div>' +
      '<p class="small muted" style="margin:-6px 0 14px">累计投入 ¥' + fmtNum(inflow) + '　累计取出 ¥' + fmtNum(outflow) + '</p>' +
      '<div class="card">' + (list.length ? '<div class="list">' + rows + '</div>' : '<p class="small muted">还没有流水</p>') + '</div>' +
      (all.length > 200 ? '<p class="footnote">共 ' + all.length + ' 条，这里只显示最近 200 条</p>' : '') +
      '<p class="footnote">点一笔可以改金额或删除；定投删除后不会自动补回</p>' +
      '</div>';
  }

  // ---------------------------------------------------------------- 更新记录
  function viewLog() {
    var rows = (S.st.log || []).slice(0, 120).map(function (l) {
      var d = new Date(l.t);
      var ts = pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
      return '<div class="item"><div class="item-main"><div class="item-name" style="font-weight:500">' + esc(l.text) + '</div>' +
        '<div class="item-meta">' + ts + '</div></div></div>';
    }).join('');
    return '<div class="page grid">' +
      '<div class="top"><button class="link" data-act="goto" data-view="more">‹ 返回</button></div>' +
      '<h1 class="page-title">更新记录<small>最近 120 条操作</small></h1>' +
      '<div class="card">' + (rows || '<p class="small muted">还没有操作记录</p>') + '</div>' +
      '</div>';
  }

  // ---------------------------------------------------------------- 家庭收支
  function cfMonthList() {
    var set = {};
    (S.st.cashflow.months || []).forEach(function (m) { set[m.month] = 1; });
    (S.st.cashflow.items || []).forEach(function (i) { set[i.date.slice(0, 7)] = 1; });
    return Object.keys(set).sort().reverse();
  }

  function cfActiveMonth() {
    var list = cfMonthList();
    if (S.cfMonth === 'all') return 'all';
    if (S.cfMonth && list.indexOf(S.cfMonth) >= 0) return S.cfMonth;
    return list[0] || 'all';
  }

  function cfRows(kind) {
    var withInvest = kind === 'home';
    var earliest = null;
    function take(ym) { if (ym && (!earliest || ym < earliest)) earliest = ym; }
    (S.st.cashflow.months || []).forEach(function (m) { take(m.month); });
    (S.st.cashflow.items || []).forEach(function (i) { take(i.date.slice(0, 7)); });
    if (withInvest) (S.st.flows || []).forEach(function (f) { if (f.kind === 'in') take(f.date.slice(0, 7)); });
    if (!earliest) return [];
    var now = new Date();
    var end = new Date(now.getFullYear(), now.getMonth(), 1);
    var start = new Date(now.getFullYear(), now.getMonth() - 11, 1);
    var e = new Date(+earliest.slice(0, 4), +earliest.slice(5, 7) - 1, 1);
    if (e > start) start = e;
    var months = [];
    var cur = new Date(start);
    var guard = 0;
    while (cur <= end && guard++ < 400) {
      months.push(ymd(cur).slice(0, 7));
      cur.setMonth(cur.getMonth() + 1);
    }
    var byId = holdingsById();
    var investMap = {};
    if (withInvest) {
      (S.st.flows || []).forEach(function (f) {
        if (f.kind !== 'in' || f.date > todayISO()) return;
        var h = byId[f.holdingId];
        var ym = f.date.slice(0, 7);
        investMap[ym] = (investMap[ym] || 0) + num(f.amount) * rate(h ? h.ccy : 'CNY');
      });
    }
    var recs = {};
    (S.st.cashflow.months || []).forEach(function (m) { recs[m.month] = m; });
    var items = S.st.cashflow.items || [];
    return months.map(function (ym) {
      var rec = recs[ym];
      var big = sum(items.filter(function (i) { return i.date.slice(0, 7) === ym; }), function (i) { return num(i.amount); });
      var income = rec ? num(rec.income) : null;
      var expense = rec ? num(rec.expense) : null;
      var bigSeg = null, dailySeg = null;
      if (expense != null) {
        bigSeg = Math.min(big, expense);
        dailySeg = Math.max(0, expense - bigSeg);
      }
      var invest = withInvest ? (investMap[ym] != null ? investMap[ym] : null) : null;
      var net = (income != null && expense != null) ? income - expense : null;
      return { ym: ym, income: income, expense: expense, big: bigSeg, daily: dailySeg, invest: invest, net: net };
    });
  }

  function cfLegend(kind) {
    var items = [['#0FA79B', '收入'], ['#E17055', '支出·大项'], ['#F2B5A8', '支出·日常']];
    if (kind === 'home') items.push(['#3B82F6', '投资投入']);
    items.push(['#14312C', kind === 'home' ? '净储蓄' : '结余']);
    return '<div class="chart-legend">' + items.map(function (x) {
      return '<span><i style="background:' + x[0] + '"></i>' + x[1] + '</span>';
    }).join('') + '</div>';
  }

  function cfChart(rows, kind, selected) {
    if (!rows || !rows.length) return '';
    var withInvest = kind === 'home';
    var W = 320, H = 176, L = 40, R = 8, T = 12, B = 26;
    var iw = W - L - R, ih = H - T - B;
    var vals = [0];
    rows.forEach(function (r) {
      if (r.income != null) vals.push(r.income);
      if (r.expense != null) vals.push(r.expense);
      if (r.invest != null) vals.push(r.invest);
      if (r.net != null) vals.push(r.net);
    });
    var hi = Math.max.apply(null, vals), lo = Math.min.apply(null, vals);
    if (hi === lo) hi = lo + 1;
    var pad = (hi - lo) * 0.12;
    hi += pad; if (lo < 0) lo -= pad;
    function Y(v) { return T + ih - ih * (v - lo) / (hi - lo); }
    var zeroY = Y(0);
    var n = rows.length;
    var band = iw / n;
    var nBars = withInvest ? 3 : 2;
    var bw = Math.max(4, Math.min(11, (band - 8) / nBars));
    var bgap = 1.6;
    var grid = '', yl = '';
    [0, 0.5, 1].forEach(function (t) {
      var v = lo + (hi - lo) * t;
      var y = Y(v);
      grid += '<line x1="' + L + '" y1="' + y.toFixed(1) + '" x2="' + (W - R) + '" y2="' + y.toFixed(1) + '" stroke="#EDF3F2" stroke-width="1"/>';
      yl += '<text x="' + (L - 6) + '" y="' + (y + 3.2).toFixed(1) + '" text-anchor="end" font-size="8.5" fill="#9FB2AE">' + wan(v) + '</text>';
    });
    var body = '';
    rows.forEach(function (r, i) {
      var x0 = L + band * i;
      if (selected === r.ym) {
        body += '<rect x="' + x0.toFixed(1) + '" y="' + T + '" width="' + band.toFixed(1) + '" height="' + ih + '" fill="#0FA79B" opacity="0.06"/>';
      }
      var groupW = nBars * bw + (nBars - 1) * bgap;
      var gx = x0 + (band - groupW) / 2;
      var bi = 0;
      function bar(value, color) {
        if (value == null || !(value > 0)) { bi++; return; }
        var h = (value / (hi - lo)) * ih;
        body += '<rect x="' + (gx + bi * (bw + bgap)).toFixed(1) + '" y="' + (zeroY - h).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(0, h).toFixed(1) + '" rx="1.4" fill="' + color + '"/>';
        bi++;
      }
      bar(r.income, '#0FA79B');
      if (r.expense != null) {
        var bx = gx + bi * (bw + bgap);
        var hBig = ((r.big != null ? r.big : 0) / (hi - lo)) * ih;
        var hDaily = ((r.daily != null ? r.daily : 0) / (hi - lo)) * ih;
        if (hBig > 0) body += '<rect x="' + bx.toFixed(1) + '" y="' + (zeroY - hBig).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + hBig.toFixed(1) + '" rx="1.2" fill="#E17055"/>';
        if (hDaily > 0) body += '<rect x="' + bx.toFixed(1) + '" y="' + (zeroY - hBig - hDaily).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + hDaily.toFixed(1) + '" rx="1.2" fill="#F2B5A8"/>';
        bi++;
      } else bi++;
      if (withInvest) bar(r.invest, '#3B82F6');
      var showLabel = n <= 8 || (n - 1 - i) % 2 === 0;
      if (showLabel) {
        body += '<text x="' + (x0 + band / 2).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle" font-size="7.5" fill="#9FB2AE">' + r.ym.slice(5) + '</text>';
      }
      body += '<rect x="' + x0.toFixed(1) + '" y="' + T + '" width="' + band.toFixed(1) + '" height="' + ih + '" fill="transparent" data-act="pick-cf-month" data-month="' + r.ym + '"/>';
    });
    var segs = [], cur = [];
    rows.forEach(function (r, i) {
      if (r.net == null) { if (cur.length) { segs.push(cur); cur = []; } return; }
      cur.push([L + band * i + band / 2, Y(r.net)]);
    });
    if (cur.length) segs.push(cur);
    var line = '', dots = '';
    segs.forEach(function (seg) {
      line += '<path d="' + seg.map(function (p, i) { return (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join(' ') + '" fill="none" stroke="#14312C" stroke-width="1.6" stroke-dasharray="3 2" stroke-linecap="round" stroke-linejoin="round"/>';
      seg.forEach(function (p) { dots += '<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="2.2" fill="#fff" stroke="#14312C" stroke-width="1.6"/>'; });
    });
    return '<svg class="cfchart" viewBox="0 0 320 176" preserveAspectRatio="xMidYMid meet">' + grid + yl + body + line + dots + '</svg>';
  }

  function viewCashflow() {
    var cf = S.st.cashflow || { months: [], items: [] };
    var months = cf.months.slice().sort(function (a, b) { return a.month < b.month ? 1 : -1; });
    var allItems = cf.items.slice().sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
    var active = cfActiveMonth();
    var scopedItems = allItems.filter(function (it) { return active === 'all' || it.date.slice(0, 7) === active; });
    var catMap = {};
    S.st.cashCategories.forEach(function (c) { catMap[c.id] = c; });

    var yearSet = {};
    months.forEach(function (m) { yearSet[m.month.slice(0, 4)] = 1; });
    allItems.forEach(function (i) { yearSet[i.date.slice(0, 4)] = 1; });
    var years = Object.keys(yearSet).sort().reverse();

    function yearSummary(y) {
      var ms = months.filter(function (m) { return m.month.slice(0, 4) === y; });
      var inc = sum(ms, function (m) { return num(m.income); });
      var exp = sum(ms, function (m) { return num(m.expense); });
      return { income: inc, expense: exp, balance: inc - exp, count: ms.length };
    }

    var annual = years.map(function (y) {
      var s2 = yearSummary(y);
      return '<div class="kv"><span>' + y + ' 年（' + s2.count + ' 个月）</span>' +
        '<b class="num">收入 ' + money(s2.income) + ' · 支出 ' + money(s2.expense) + '</b></div>' +
        '<div class="kv"><span>结余</span><b class="num ' + cls(s2.balance) + '">' + moneySigned(s2.balance) + '　' +
        (s2.income > 0 ? pct(s2.balance / s2.income) : '—') + '</b></div>';
    }).join('');

    var monthRows = months.map(function (m) {
      var bal = num(m.income) - num(m.expense);
      return '<div class="item" data-act="edit-month" data-month="' + m.month + '">' +
        '<div class="item-main"><div class="item-name">' + m.month + '</div>' +
        '<div class="item-meta">收入 ' + money(m.income) + ' · 支出 ' + money(m.expense) + '</div></div>' +
        '<div><div class="item-val ' + cls(bal) + '">' + moneySigned(bal) + '</div>' +
        '<div class="item-sub">' + (num(m.income) > 0 ? pct(bal / num(m.income)) : '—') + '</div></div>' +
        '<span class="item-chev">›</span></div>';
    }).join('');

    // 月份筛选（页面级）
    var monthOpts = cfMonthList();
    var filter = '<div class="cf-filter"><label for="cf-month-select">查看</label>' +
      '<select id="cf-month-select"><option value="all"' + (active === 'all' ? ' selected' : '') + '>全部</option>' +
      monthOpts.map(function (m) { return '<option value="' + m + '"' + (active === m ? ' selected' : '') + '>' + m + '</option>'; }).join('') +
      '</select><span class="hint">大项 / 支出构成按月</span></div>';

    // R3 收支趋势
    var trendRows = months.length ? cfRows('cf') : [];
    var trendHtml = '';
    if (trendRows.length) {
      trendHtml = '<section class="card span2"><div class="card-head"><h2>收支趋势</h2>' +
        '<span class="small faint">' + trendRows[0].ym + ' ~ ' + trendRows[trendRows.length - 1].ym + '</span></div>' +
        cfLegend('cf') + cfChart(trendRows, 'cf', active === 'all' ? null : active) +
        '<p class="footnote" style="margin:8px 0 0">支出 = 大项 + 日常；点某个月可筛选大项</p></section>';
    }

    // R4 支出构成
    var scopeMonths = active === 'all' ? months : months.filter(function (m) { return m.month === active; });
    var totalExpense = sum(scopeMonths, function (m) { return num(m.expense); });
    var hasExpense = scopeMonths.length > 0;
    var bigTotal = sum(scopedItems, function (it) { return num(it.amount); });
    var daily = totalExpense - bigTotal;
    var compHtml = '';
    if (hasExpense || bigTotal > 0) {
      var compTitle = (active === 'all' ? '全部' : active) + ' 支出构成';
      var inner = '';
      if (!hasExpense) {
        inner = '<div class="kv"><span>大项合计</span><b class="num">' + money(bigTotal) + '</b></div>' +
          '<p class="small warn" style="margin:8px 0 0">' + (active === 'all' ? '还没有月支出记录' : '这个月还没填月支出') + '，日常开销没法算。</p>';
      } else if (daily < 0) {
        inner = '<div class="kv"><span>月支出</span><b class="num">' + money(totalExpense) + '</b></div>' +
          '<div class="kv"><span>大项合计</span><b class="num">' + money(bigTotal) + '</b></div>' +
          '<div class="kv"><span>日常开销</span><b class="num neg">' + moneySigned(daily) + '</b></div>' +
          '<p class="small warn" style="margin:8px 0 0">大项合计超过月支出，检查是否漏记月支出。</p>';
      } else if (totalExpense > 0) {
        var segs2 = [{ value: bigTotal, color: '#E17055' }, { value: daily, color: '#F2B5A8' }].filter(function (x) { return x.value > 0; });
        var pctBig = bigTotal > 0 ? bigTotal / totalExpense : null;
        var pctDaily = daily > 0 ? daily / totalExpense : null;
        inner = '<div class="alloc">' + donut(segs2, 118, '支出合计', money(totalExpense)) +
          '<div class="legend">' +
            '<div class="legend-row"><span class="dot" style="background:#E17055"></span><span class="lg-name">大项</span><span class="v">' + money(bigTotal) + '</span><span class="p">' + (pctBig == null ? '—' : (S.privacy ? '••' : (pctBig * 100).toFixed(1) + '%')) + '</span></div>' +
            '<div class="legend-row"><span class="dot" style="background:#F2B5A8"></span><span class="lg-name">日常开销</span><span class="v">' + money(daily) + '</span><span class="p">' + (pctDaily == null ? '—' : (S.privacy ? '••' : (pctDaily * 100).toFixed(1) + '%')) + '</span></div>' +
          '</div></div>';
      } else {
        inner = '<div class="kv"><span>月支出</span><b class="num">' + money(0) + '</b></div>' +
          (bigTotal > 0 ? '<p class="small warn" style="margin:8px 0 0">这个月支出为 0，但记了大项，检查一下。</p>' : '');
      }
      compHtml = '<section class="card span2"><div class="card-head"><h2>' + compTitle + '</h2>' +
        '<span class="small faint">日常 = 月支出 − 大项</span></div>' + inner + '</section>';
    }

    // R1 大项分类
    var catTotals = {};
    scopedItems.forEach(function (it) { catTotals[it.categoryId] = (catTotals[it.categoryId] || 0) + num(it.amount); });
    var catKeys = Object.keys(catTotals).sort(function (a, b) { return catTotals[b] - catTotals[a]; });
    var catHtml = '';
    if (bigTotal > 0) {
      var barRows = catKeys.map(function (id) {
        var c = catMap[id] || { name: '其他', color: '#95A5A6' };
        var p = catTotals[id] / bigTotal;
        return '<div class="bar-row"><span class="bar-name" title="' + esc(c.name) + '">' + esc(c.name) + '</span>' +
          '<span class="bar-track"><span class="bar-fill" style="width:' + (p * 100).toFixed(1) + '%;background:' + c.color + '"></span></span>' +
          '<span class="bar-val">' + money(catTotals[id]) + '</span>' +
          '<span class="bar-pct">' + (S.privacy ? '••' : (p * 100).toFixed(1) + '%') + '</span></div>';
      }).join('');
      catHtml = '<section class="card span2"><div class="card-head"><h2>' + (active === 'all' ? '大项分类' : active + ' 大项分类') + '</h2>' +
        '<span class="small faint">合计 ' + money(bigTotal) + '</span></div><div class="bars">' + barRows + '</div></section>';
    }

    // R2 大项目录（按月筛选）
    var bigRows = scopedItems.slice(0, 100).map(function (it) {
      var c = catMap[it.categoryId] || { name: '其他', color: '#95A5A6' };
      return '<div class="item" data-act="edit-big" data-id="' + it.id + '">' +
        '<span class="dot" style="background:' + c.color + '"></span>' +
        '<div class="item-main"><div class="item-name">' + esc(c.name) + '</div>' +
        '<div class="item-meta">' + it.date + (it.note ? ' · ' + esc(it.note) : '') + '</div></div>' +
        '<div class="item-val">' + money(it.amount) + '</div>' +
        '<span class="item-chev">›</span></div>';
    }).join('');
    var bigSection = '';
    if (allItems.length) {
      bigSection = '<section class="card span2"><div class="card-head"><h2>' + (active === 'all' ? '大项目录' : active + ' 大项') + '</h2>' +
        '<span class="small faint">' + scopedItems.length + ' 笔</span></div>' +
        (scopedItems.length ? '<div class="list">' + bigRows + '</div>' : '<p class="small muted" style="margin:0">这个月没有记大项</p>') + '</section>';
    }

    // 年度对账
    var y = active !== 'all' ? active.slice(0, 4) : (years.indexOf(todayISO().slice(0, 4)) >= 0 ? todayISO().slice(0, 4) : (years[0] || todayISO().slice(0, 4)));
    var ySum = yearSummary(y);
    var yMonths = months.filter(function (m) { return m.month.slice(0, 4) === y; });
    var byId2 = holdingsById();
    var netInvest = sum(S.st.flows.filter(function (f) {
      return f.date.slice(0, 4) === y && f.date <= todayISO();
    }), function (f) {
      var h = byId2[f.holdingId];
      return (f.kind === 'in' ? 1 : -1) * num(f.amount) * rate(h ? h.ccy : 'CNY');
    });
    var gap = ySum.balance - netInvest;
    var reconcile = yMonths.length
      ? '<section class="card"><div class="card-head"><h2>' + y + ' 年对账</h2></div>' +
        '<div class="kv"><span>工资结余（已记月份）</span><b class="num">' + moneySigned(ySum.balance) + '</b></div>' +
        '<div class="kv"><span>同期净投入（基金/股票/保险）</span><b class="num ' + cls(netInvest) + '">' + moneySigned(netInvest) + '</b></div>' +
        '<div class="kv"><span>差额</span><b class="num ' + cls(gap) + '">' + moneySigned(gap) + '</b></div>' +
        '<p class="small faint" style="margin:8px 0 0">差额 = 没投出去、留在现金里的钱，或还没记上的收支。</p></section>'
      : '';

    var empty = !months.length && !allItems.length;
    return '<div class="page grid">' +
      '<div class="top"><button class="link" data-act="goto" data-view="record">‹ 记账</button>' +
        '<div class="top-actions">' +
          '<button class="top-add" data-act="cash-cats">分类</button>' +
          '<button class="top-add solid" data-act="new-big">＋ 大项</button>' +
        '</div></div>' +
      '<h1 class="page-title" style="margin:0 0 12px">家庭收支<small>只记全月收支 + 大项</small></h1>' +
      (empty ? '' : filter) +
      (empty
        ? '<div class="card empty"><div class="empty-icon">🧾</div><h3>还没有收支记录</h3><p>每月记一次总收入、总支出；大项（≥ ' + money(S.st.settings.bigThreshold) + '）单独记。</p><button class="primary" data-act="new-month">记本月收支</button></div>'
        : (annual ? '<section class="card span2"><div class="card-head"><h2>年度汇总</h2></div>' + annual + '</section>' : '') +
          trendHtml +
          compHtml +
          catHtml +
          bigSection +
          (monthRows ? '<section class="card span2"><div class="card-head"><h2>月度明细</h2><span class="small faint">' + months.length + ' 个月</span></div><div class="list">' + monthRows + '</div></section>' : '') +
          reconcile) +
      '<p class="footnote">月支出填全部支出（含大项）；投资买卖、保险缴费不算支出</p>' +
      '</div>';
  }

  // ---------------------------------------------------------------- 更多
  function viewMore() {
    var fx = S.st.settings.fx;
    var backup = S.st.settings.lastBackup;
    var backupTxt = backup ? new Date(backup).toLocaleDateString('zh-CN') : '从未备份';
    return '<div class="page grid">' +
      '<h1 class="page-title">更多<small>设置与备份</small></h1>' +
      '<section class="card span2"><div class="card-head"><h2>分组</h2>' +
        '<button class="link" data-act="groups-sheet">管理</button></div>' +
        '<div class="chips">' + S.st.groups.map(function (g) {
          var n = S.st.holdings.filter(function (h) { return !h.archived && h.groupId === g.id; }).length;
          return '<span class="chip static"><span class="dot" style="background:' + g.color + '"></span>' + esc(g.name) + ' ' + n + '</span>';
        }).join('') + '</div></section>' +
      '<section class="card"><div class="card-head"><h2>记账</h2>' +
        '<button class="link" data-act="cash-cats">分类</button></div>' +
        '<div class="field" style="margin:0"><label>大项阈值（超过就提醒记大项）</label>' +
        '<input type="text" inputmode="decimal" data-threshold value="' + num(S.st.settings.bigThreshold) + '"></div></section>' +
      '<section class="card"><div class="card-head"><h2>汇率</h2><span class="small faint">折算成人民币</span></div>' +
        '<div class="grid2">' +
          '<div class="field" style="margin:0"><label>1 美元 = ? 元</label><input type="text" inputmode="decimal" data-fx="USD" value="' + fx.USD + '"></div>' +
          '<div class="field" style="margin:0"><label>1 港币 = ? 元</label><input type="text" inputmode="decimal" data-fx="HKD" value="' + fx.HKD + '"></div>' +
        '</div></section>' +
      '<section class="card"><div class="card-head"><h2>备份</h2><span class="small faint">上次：' + backupTxt + '</span></div>' +
        '<p class="small muted" style="margin:0 0 12px">数据只存在浏览器本地。换手机、清理 Safari 数据前，务必先导出。</p>' +
        '<div class="btn-row"><button class="ghost" data-act="export">导出备份</button>' +
        '<button class="ghost" data-act="import">从备份恢复</button></div>' +
        '<p class="small faint" style="margin:8px 0 0">导出时会让你设一个密码，文件是密文；恢复时输同一个密码。</p>' +
        '<div style="height:10px"></div>' +
        '<button class="ghost" style="width:100%" data-act="goto" data-view="log">查看更新记录 ›</button>' +
      '</section>' +
      '<section class="card span2"><h2>收益口径</h2>' +
        '<details class="help" open><summary>三个数字分别是什么意思</summary><div class="body">' +
          '<p><b>本期收益</b>：资产这期涨了多少，已扣掉期间投入和取出。</p>' +
          '<p><b>累计年化（XIRR）</b>：把钱进钱出的时间都算进去，折成一年赚多少。定投看这个。</p>' +
          '<p><b>时间加权（TWR）</b>：剔除投入节奏的影响，衡量“这些东西本身表现如何”。</p>' +
        '</div></details>' +
        '<details class="help"><summary>净值自动更新是怎么算的</summary><div class="body">' +
          '<p>填了基金代码的持仓，录入页可以一键刷新：用<b>上期市值 ÷ 上期净值</b>反推份额，加上期间定投/卖出的份额，再乘<b>本期净值</b>得到市值。</p>' +
          '<p>期间分红用“累计净值 − 单位净值”的差额识别：现金分红会自动记一笔“取出”，红利再投会自动增加份额。</p>' +
          '<p>刷新时只把<b>基金代码</b>发给天天基金，不发送你的任何金额。</p>' +
        '</div></details>' +
        '<details class="help"><summary>分红、货币基金怎么处理</summary><div class="body">' +
          '<p>分红留在账户里继续投资：不用记，会体现在市值里；现金分红会被自动识别并记成“取出”。</p>' +
          '<p>货币基金（余额宝、理财通）净值恒为 1，不能用净值法，直接填市值。</p>' +
        '</div></details>' +
        '<details class="help"><summary>已知的简化</summary><div class="body">' +
          '<p>跨币种历史市值按<b>当前汇率</b>折算，汇率波动没单独计入收益。</p>' +
          '<p>基金发生<b>份额折算/拆分</b>时净值会跳变，自动计算会失真，这时手动改市值即可。</p>' +
          '<p>场内 ETF、股票的价格和净值会有微小差异，建议直接填市值。</p>' +
        '</div></details>' +
      '</section>' +
      '<section class="card span2"><div class="card-head"><h2>数据</h2></div>' +
        '<div class="kv" style="border-bottom:1px solid var(--line-2)"><span>收益起点</span>' +
          '<b>' + (S.st.baseline ? (S.st.snapshots.filter(function (x) { return x.id === S.st.baseline; })[0] || {}).date || '建账以来' : '建账以来') + '</b></div>' +
        '<div style="height:10px"></div>' +
        '<div class="btn-row"><button class="ghost" data-act="sample">载入示例数据</button>' +
        '<button class="ghost danger" data-act="reset">清空全部</button></div>' +
      '</section>' +
      '<p class="footnote">家底 v' + APP_VERSION + '　本机存储 · 无账号</p>' +
      '</div>';
  }

  // ---------------------------------------------------------------- 录入
  function startEntry(dateStr) {
    if (!S.st.holdings.filter(function (h) { return !h.archived; }).length) {
      holdingSheet(null);
      toast('先添加一个持仓');
      return;
    }
    var snaps = sortedSnapshots();
    var target = dateStr || todayISO();
    var existing = S.st.snapshots.filter(function (x) { return x.date === target; })[0];
    var base = existing || snaps.filter(function (s) { return s.date < target; }).pop() || null;
    var values = {}, units = {}, prices = {};
    S.st.holdings.filter(function (h) { return !h.archived; }).forEach(function (h) {
      if (base && base.items[h.id] != null) values[h.id] = num(base.items[h.id]);
      else values[h.id] = h.cost > 0 ? num(h.cost) : 0;
      if (hasUnitsType(h)) {
        units[h.id] = h.units || null;
        var p = (base && base.prices && base.prices[h.id]) ? base.prices[h.id].price : null;
        prices[h.id] = p || h.price || null;
      }
    });
    S.draft = { date: target, values: values, units: units, prices: prices, navs: {}, divs: [], refreshed: null, editing: !!existing, failed: [] };
    setView('entry');
  }

  function viewEntry() {
    var d = S.draft;
    var snaps = sortedSnapshots();
    var last = snaps.filter(function (s) { return s.date < d.date; }).pop() || null;

    var autoCount = 0, autoSum = 0;
    S.st.flows.forEach(function (f) {
      if (f.auto && last && f.date > last.date && f.date <= d.date) {
        var h = S.st.holdings.filter(function (x) { return x.id === f.holdingId; })[0];
        autoCount++; autoSum += f.amount * rate(h ? h.ccy : 'CNY');
      }
    });

    var missingFunds = S.st.holdings.filter(function (h) { return !h.archived && typeOf(h) === 'fund' && !h.code; }).length;
    var missingCode = S.st.holdings.filter(function (h) { return !h.archived && hasCodeType(h) && !h.code; }).length;
    var refreshable = S.st.holdings.filter(function (h) {
      if (h.archived) return false;
      if (h.type === 'fund' || !h.type) return !!h.code;
      if (isQuoted(h)) return !!h.code && !!h.units;
      if (h.type === 'gold') return !!h.units;
      return false;
    }).length;

    var groups = '';
    S.st.accounts.forEach(function (acc) {
      var list = S.st.holdings.filter(function (h) { return !h.archived && h.accountId === acc.id; });
      if (!list.length) return;
      groups += '<section class="group"><div class="group-head"><span>' + esc(acc.name) + '</span>' +
        '<span class="g-total" data-gtotal="' + acc.id + '"></span></div>' +
        list.map(function (h) {
          var g = groupById(h.groupId);
          var t = typeOf(h);
          var prev = last && last.items[h.id] != null ? num(last.items[h.id]) : null;
          var failReason = '';
          (d.failed || []).forEach(function (x) { if (x.id === h.id) failReason = x.reason; });
          var meta = '<div class="erow-meta"><span class="tag" style="background:' + g.color + '1f;color:' + g.color + '">' + esc(g.name) + '</span>' +
            (failReason ? '<span class="tag warn">未刷新：' + esc(failReason) + '</span>' : '') +
            (hasUnitsType(h) && !(d.units[h.id] > 0 && d.prices[h.id] > 0) ? '<span class="tag warn">缺数量，沿用上期</span>' : '') +
            (h.code ? '<span class="mono">' + esc(h.code) + '</span>' : '') +
            (d.navs[h.id] ? '<span class="navp">净值 ' + qtyStr(d.navs[h.id].nav.toFixed(4)) + '</span>' : '') +
            (prev != null ? '<span class="erow-prev">上期 ' + fmtNum(prev) + '</span>' : '<span class="erow-prev">新建</span>') +
            '</div>';

          if (hasUnitsType(h)) {
            var u = d.units[h.id] != null ? d.units[h.id] : (h.units || '');
            var pr = d.prices[h.id] != null ? d.prices[h.id] : '';
            var unit = t === 'gold' ? '克' : '股';
            return '<div class="erow unit"><div class="erow-main">' +
              '<div class="erow-name">' + esc(h.name) + '</div>' + meta + '</div>' +
              '<div class="erow-unitline">' +
                '<input class="uu" type="text" inputmode="decimal" data-units="' + h.id + '" value="' + u + '" placeholder="数量">' +
                '<span class="ux">' + unit + ' ×</span>' +
                '<input class="up" type="text" inputmode="decimal" data-price="' + h.id + '" value="' + pr + '" placeholder="价格">' +
                '<span class="ux">' + CCY[h.ccy].sym + '</span>' +
                '<b class="ut" data-total="' + h.id + '">—</b>' +
              '</div></div>';
          }

          var v = d.values[h.id] || 0;
          return '<div class="erow"><div class="erow-main">' +
            '<div class="erow-name">' + esc(h.name) + '</div>' + meta + '</div>' +
            '<div class="erow-input"><span class="sym">' + CCY[h.ccy].sym + '</span>' +
            '<input type="text" inputmode="decimal" data-hid="' + h.id + '" data-ccy="' + h.ccy + '" value="' + (v || '') + '" placeholder="0"></div></div>';
        }).join('') + '</section>';
    });

    var banner = d.editing
      ? '<div class="banner">正在修改 <b>' + d.date + '</b> 这一期的记录，保存会覆盖原来的数字</div>'
      : '';

    var refreshBtn = refreshable
      ? '<button class="refresh-btn" data-act="refresh-nav"><span>' + (S.refreshing ? '更新中…' : '⟳ 刷新市值 ' + refreshable + ' 只') + '</span></button>'
      : '<button class="add-btn" style="margin:10px 16px 0;width:calc(100% - 32px)" data-act="code-sheet">' +
        (missingCode
          ? '给 ' + (missingFunds && missingFunds === missingCode ? missingFunds + ' 只基金' : missingCode + ' 只持仓') + '填代码，解锁刷新 ›'
          : '没有可刷新的持仓，先填数量 ›') + '</button>';

    var moreCode = (refreshable && missingCode)
      ? '<button class="link-line" data-act="code-sheet">还有 ' + missingCode + ' 只没填代码 ›</button>'
      : '';

    var summary = '';
    if (d.refreshed) {
      var r = d.refreshed;
      var nf = (r.failed && r.failed.length) || 0;
      summary = '<div class="refresh-sum">已刷新 ' + r.updated + ' 只' +
        (nf ? '，' + nf + ' 只没刷新' : '') +
        (r.dividend ? '，识别分红 ¥' + fmtNum(r.dividend) : '') +
        (nf ? ' <button class="link" data-act="refresh-failed">看是哪几只 ›</button>' : '') + '</div>';
    }

    return '<div class="entry-wrap" style="padding-bottom:calc(92px + var(--safe-b))">' +
      '<div class="entry-nav"><button class="act muted" data-act="cancel-entry">取消</button>' +
        '<div class="title">' + d.date + '</div>' +
        '<button class="act" data-act="save-entry">保存</button></div>' +
      banner +
      '<p class="hint">只改有变动的数字，其余保持不动即可。' +
        (autoCount ? '<b> 本期已有 ' + autoCount + ' 笔定投（¥' + fmtNum(autoSum) + '）自动计入</b>。' : '') + '</p>' +
      refreshBtn + moreCode + summary +
      groups +
      '<div class="entry-add">' +
        '<button class="add-btn" data-act="new-holding">＋ 还有持仓没加？点这里补一个</button>' +
      '</div>' +
      '<p class="hint">这期没变化也可以直接保存，会记录一次快照。</p>' +
      '</div>' +
      '<div class="entry-foot"><div class="entry-foot-inner">' +
        '<div class="sum"><div class="sum-label">合计（人民币）</div>' +
        '<div class="sum-val num" id="sum-val">—</div><div class="sum-delta" id="sum-delta"></div></div>' +
        '<button class="primary" data-act="save-entry">保存本期</button>' +
      '</div></div>';
  }

  function prevSnapshotFor(dateStr) {
    return sortedSnapshots().filter(function (s) { return s.date < dateStr; }).pop() || null;
  }

  function runLimit(jobs, limit) {
    var i = 0, workers = [];
    function worker() {
      if (i >= jobs.length) return Promise.resolve();
      var job = jobs[i++];
      return Promise.resolve().then(job).catch(function () {}).then(worker);
    }
    for (var k = 0; k < Math.min(limit, jobs.length); k++) workers.push(worker());
    return Promise.all(workers);
  }

  function refreshNAV() {
    if (S.refreshing) return;
    var d = S.draft;
    var prev = prevSnapshotFor(d.date);
    var funds = [], quoted = [], golds = [];
    S.st.holdings.filter(function (h) { return !h.archived; }).forEach(function (h) {
      if (typeOf(h) === 'fund') { if (h.code) funds.push(h); }
      else if (isQuoted(h)) { if (h.code && h.units) quoted.push(h); }
      else if (typeOf(h) === 'gold') { if (h.units) golds.push(h); }
    });

    // 保留用户手填的数字
    document.querySelectorAll('input[data-hid]').forEach(function (inp) { S.draft.values[inp.dataset.hid] = num(inp.value); });
    document.querySelectorAll('input[data-units]').forEach(function (inp) { S.draft.units[inp.dataset.units] = num(inp.value) || null; });
    document.querySelectorAll('input[data-price]').forEach(function (inp) { S.draft.prices[inp.dataset.price] = num(inp.value) || null; });

    S.refreshing = true;
    setView('entry');
    var divs = d.divs || [];
    var jobs = [];
    var failed = [], updated = 0, divTotal = 0;

    function fail(h, reason) { failed.push({ id: h.id, name: h.name, reason: reason }); }

    // 结构上就刷不了的：缺代码 / 缺数量
    S.st.holdings.filter(function (h) { return !h.archived; }).forEach(function (h) {
      if (typeOf(h) === 'fund') { if (!h.code) fail(h, '没填基金代码'); }
      else if (isQuoted(h)) {
        if (!h.code) fail(h, '没填代码');
        else if (!h.units) fail(h, '没填数量');
      } else if (typeOf(h) === 'gold') {
        if (!h.units) fail(h, '没填克数');
      }
    });

    funds.forEach(function (h) {
      jobs.push(function () {
        var prevMV = prev && prev.items[h.id] != null ? num(prev.items[h.id]) : (h.cost > 0 ? num(h.cost) : 0);
        var prevDate = prev ? prev.date : (h.costDate || d.date);
        var flows = S.st.flows.filter(function (f) {
          return f.holdingId === h.id && f.date > prevDate && f.date <= d.date;
        }).map(function (f) {
          return { date: f.date, amount: (f.kind === 'in' ? 1 : -1) * num(f.amount) * rate(h.ccy) };
        });
        return NAV.fetchHistory(h.code).then(function (series) {
          var r = NAV.computeRefresh({
            prevMV: prevMV, prevDate: prevDate, endDate: d.date, series: series,
            flows: flows, dividend: h.dividend || 'cash'
          });
          if (!r) { fail(h, '净值没更新到这一天'); return; }
          if (r.stale) { fail(h, '净值只到 ' + r.navDate); return; }
          if (r.money) { fail(h, '货币基金不走净值'); return; }
          updated++;
          d.values[h.id] = r.mv;
          d.navs[h.id] = { nav: r.nav, date: r.navDate, units: r.units };
          var inp = document.querySelector('input[data-hid="' + h.id + '"]');
          if (inp) { inp.value = String(r.mv); inp.classList.add('touched'); }
          if (r.cashDividend > 0) {
            divTotal += r.cashDividend;
            divs.push({ holdingId: h.id, amount: r.cashDividend, date: d.date });
          }
        }).catch(function () { fail(h, '取不到净值'); });
      });
    });

    quoted.forEach(function (h) {
      jobs.push(function () {
        return MK.closePrice(typeOf(h), h.code, d.date).then(function (r) {
          updated++;
          d.prices[h.id] = r.price;
          var inp = document.querySelector('input[data-price="' + h.id + '"]');
          if (inp) { inp.value = String(r.price); inp.classList.add('touched'); }
        }).catch(function () { fail(h, '取不到行情'); });
      });
    });

    if (golds.length) {
      jobs.push(function () {
        return MK.goldPrice(null, num(S.st.settings.fx.USD)).then(function (g) {
          golds.forEach(function (h) {
            updated++;
            d.prices[h.id] = g.cnyPerGram;
            var inp = document.querySelector('input[data-price="' + h.id + '"]');
            if (inp) { inp.value = String(g.cnyPerGram); inp.classList.add('touched'); }
          });
        }).catch(function () {
          golds.forEach(function (h) { fail(h, '取不到金价'); });
        });
      });
    }

    if (!jobs.length) {
      S.refreshing = false;
      S.draft.failed = failed;
      S.draft.refreshed = { updated: 0, failed: failed, dividend: 0 };
      setView('entry');
      toast(failed.length ? ('没有可刷新的：' + failed.length + ' 只缺代码或数量') : '没有需要刷新的持仓');
      return;
    }

    runLimit(jobs, 4).then(function () {
      S.refreshing = false;
      S.draft.divs = divs;
      S.draft.failed = failed;
      S.draft.refreshed = { updated: updated, failed: failed, dividend: divTotal };
      render();
      updateEntrySum();
      addLog('刷新市值 ' + d.date + '：' + updated + ' 只' + (failed.length ? '，未刷新 ' + failed.length : ''));
      toast('已刷新 ' + updated + ' 只' + (failed.length ? '，' + failed.length + ' 只没刷新，点下方查看' : ''));
    });
  }

  function rowMV(h) {
    if (hasUnitsType(h)) {
      var uEl = document.querySelector('input[data-units="' + h.id + '"]');
      var pEl = document.querySelector('input[data-price="' + h.id + '"]');
      var u = uEl ? num(uEl.value) : 0;
      var p = pEl ? num(pEl.value) : 0;
      if (u > 0 && p > 0) return u * p * rate(h.ccy);
      // 缺数量/价格时沿用上期市值，和保存逻辑保持一致
      return (S.draft && S.draft.values[h.id]) || 0;
    }
    var inp = document.querySelector('input[data-hid="' + h.id + '"]');
    return inp ? num(inp.value) * rate(inp.dataset.ccy) : 0;
  }

  function updateEntrySum() {
    var el = document.getElementById('sum-val');
    if (!el) return;
    var total = 0, g = {};
    S.st.holdings.filter(function (h) { return !h.archived; }).forEach(function (h) {
      var v = rowMV(h);
      total += v;
      if (hasUnitsType(h)) {
        var t = document.querySelector('[data-total="' + h.id + '"]');
        if (t) t.textContent = money(v);
      }
      var row = document.querySelector('[data-gtotal]');
      var groupEl = document.querySelector('input[data-hid="' + h.id + '"], input[data-units="' + h.id + '"]');
      if (groupEl) {
        var sec = groupEl.closest('.group');
        var gEl = sec ? sec.querySelector('[data-gtotal]') : null;
        if (gEl) { var k = gEl.getAttribute('data-gtotal'); g[k] = (g[k] || 0) + v; }
      }
    });
    el.textContent = money(total);
    Object.keys(g).forEach(function (k) {
      var gEl = document.querySelector('[data-gtotal="' + k + '"]');
      if (gEl) gEl.textContent = money(g[k]);
    });
    var baseSnap = prevSnapshotFor(S.draft.date);
    var delta = document.getElementById('sum-delta');
    if (baseSnap) {
      var prev = snapTotal(baseSnap);
      var diff = total - prev;
      delta.className = 'sum-delta ' + cls(diff);
      delta.textContent = (diff >= 0 ? '+' : '') + fmtNum(diff) + '（' + (prev ? (S.privacy ? '••' : (diff / prev * 100).toFixed(1) + '%') : '—') + '） 较 ' + baseSnap.date.slice(5);
    } else {
      delta.className = 'sum-delta';
      delta.textContent = '首次记录';
    }
  }

  function saveEntry() {
    var date = S.draft.date;
    var exist = S.st.snapshots.filter(function (s) { return s.date === date; })[0];
    var items = {};
    var prices = {};
    if (exist) {
      Object.keys(exist.items).forEach(function (k) { items[k] = exist.items[k]; });
      Object.keys(exist.prices || {}).forEach(function (k) { prices[k] = exist.prices[k]; });
    }
    var nav = {};
    var any = false, missing = 0;

    S.st.holdings.filter(function (h) { return !h.archived; }).forEach(function (h) {
      if (hasUnitsType(h)) {
        var uEl = document.querySelector('input[data-units="' + h.id + '"]');
        var pEl = document.querySelector('input[data-price="' + h.id + '"]');
        var u = uEl ? num(uEl.value) : 0;
        var p = pEl ? num(pEl.value) : 0;
        if (u > 0 && p > 0) {
          items[h.id] = Math.round(u * p * 100) / 100;
          prices[h.id] = { price: p, at: date };
          h.units = u; h.price = p; h.priceAt = date;
        } else {
          items[h.id] = S.draft.values[h.id] || 0;
          if (u > 0) missing++;
        }
      } else {
        var inp = document.querySelector('input[data-hid="' + h.id + '"]');
        items[h.id] = inp ? num(inp.value) : (S.draft.values[h.id] || 0);
      }
      if (items[h.id] > 0) any = true;
      if (S.draft.navs[h.id]) nav[h.id] = S.draft.navs[h.id];
    });
    if (!any) { toast('至少填一个市值'); return; }

    (S.draft.divs || []).forEach(function (dv) {
      var dup = S.st.flows.some(function (f) {
        return f.holdingId === dv.holdingId && f.date === dv.date && f.note === '分红（自动）';
      });
      if (!dup) {
        S.st.flows.push({
          id: uid(), date: dv.date, holdingId: dv.holdingId, amount: dv.amount,
          kind: 'out', note: '分红（自动）', auto: true, createdAt: nowISO()
        });
      }
    });

    var id;
    if (exist) {
      exist.items = items;
      exist.prices = prices;
      exist.nav = Object.assign({}, exist.nav, nav);
      exist.updatedAt = nowISO();
      id = exist.id;
      addLog('修改记录 ' + date + '（总额 ¥' + fmtNum(snapTotal(exist)) + '）');
    } else {
      id = uid();
      S.st.snapshots.push({ id: id, date: date, items: items, prices: prices, nav: nav, createdAt: nowISO() });
      addLog('新增记录 ' + date + '（总额 ¥' + fmtNum(snapTotal({ items: items })) + '）');
    }
    save();
    S.reportId = id;
    S.draft = null;
    setView('report');
  }

  // ---------------------------------------------------------------- 本期盈亏（全部）
  function viewPnl() {
    var a = analyze(S.reportId);
    if (a.empty || !a.latest) return '<div class="page"><h1 class="page-title">没有数据</h1></div>';
    var rows = a.positions.filter(function (p) { return !p.isInsurance; });
    if (S.pnlSort === 'pct') {
      rows.sort(function (x, y) {
        var rx = x.ret == null ? -Infinity : x.ret;
        var ry = y.ret == null ? -Infinity : y.ret;
        return ry - rx;
      });
    } else {
      rows.sort(function (x, y) { return y.profit - x.profit; });
    }
    var list = rows.map(function (r) {
      var acc = S.st.accounts.filter(function (x) { return x.id === r.h.accountId; })[0];
      return '<div class="item">' +
        '<span class="dot" style="background:' + r.group.color + '"></span>' +
        '<div class="item-main"><div class="item-name">' + esc(r.h.name) + '</div>' +
        '<div class="item-meta">' + esc(r.group.name) + (acc ? ' · ' + esc(acc.name) : '') + '</div></div>' +
        '<div><div class="item-val ' + cls(r.profit) + '">' + moneySigned(r.profit) + '</div>' +
        '<div class="item-sub">' + (r.ret == null ? '—' : pct(r.ret)) + ' · 市值 ' + money(r.cny) + '</div></div>' +
        '</div>';
    }).join('');

    return '<div style="padding-bottom:calc(24px + var(--safe-b))">' +
      '<div class="entry-nav"><button class="act muted" data-act="open-report" data-id="' + a.latest.id + '">‹ 结算</button>' +
        '<div class="title">本期盈亏 · ' + a.latest.date + '</div><span style="width:44px"></span></div>' +
      '<div class="page" style="padding-top:12px">' +
        '<div class="chips" style="margin-bottom:12px">' +
          '<button class="chip-mini ' + (S.pnlSort !== 'pct' ? 'on' : '') + '" data-act="pnl-sort" data-sort="amount">按金额</button>' +
          '<button class="chip-mini ' + (S.pnlSort === 'pct' ? 'on' : '') + '" data-act="pnl-sort" data-sort="pct">按收益率</button>' +
        '</div>' +
        '<div class="card">' + (rows.length ? '<div class="list">' + list + '</div>' : '<p class="small muted">本期没有盈亏</p>') + '</div>' +
        '<p class="footnote">本期盈亏 = 期末市值 − 期初市值 − 期间净投入' +
          (a.baseline ? '；收益自 ' + a.baseline.date + ' 起算' : '') + '</p>' +
      '</div></div>';
  }

  // ---------------------------------------------------------------- 结算
  function viewReport() {
    var a = analyze(S.reportId);
    if (a.empty || !a.latest) return '<div class="page"><h1 class="page-title">没有数据</h1></div>';
    var p = a.period;
    var perfPos = a.positions.filter(function (p) { return !p.isInsurance; });
    var rows = perfPos.slice().sort(function (x, y) { return y.profit - x.profit; });
    var up = rows.filter(function (r) { return r.profit > 0; }).slice(0, 3);
    var down = rows.filter(function (r) { return r.profit < 0; }).slice(-2).reverse();
    var top = up.concat(down);

    var list = top.map(function (r) {
      return '<div class="item"><span class="dot" style="background:' + r.group.color + '"></span>' +
        '<div class="item-main"><div class="item-name">' + esc(r.h.name) + '</div>' +
        '<div class="item-meta">' + esc(r.group.name) + '</div></div>' +
        '<div><div class="item-val ' + cls(r.profit) + '">' + moneySigned(r.profit) + '</div>' +
        '<div class="item-sub">' + (r.ret == null ? '—' : pct(r.ret)) + '</div></div></div>';
    }).join('');

    var groupRows = a.byGroup.map(function (c) {
      var dd = c.value - c.prev;
      return '<div class="legend-row"><span class="dot" style="background:' + c.color + '"></span>' +
        '<span class="lg-name">' + esc(c.name) + '</span><span class="v">' + fmtNum(c.value) + '</span>' +
        '<span class="p ' + cls(dd) + '">' + (dd === 0 ? '—' : (dd > 0 ? '+' : '') + fmtNum(dd)) + '</span></div>';
    }).join('');

    return '<div style="padding-bottom:calc(24px + var(--safe-b))">' +
      '<div class="entry-nav"><button class="act muted" data-act="goto" data-view="overview">总览</button>' +
      '<div class="title">' + a.latest.date + ' 记录完成</div><span style="width:44px"></span></div>' +
      '<div class="page" style="padding-top:8px">' +
      '<section class="hero"><div class="report-hero">' +
        '<div class="k">本期总资产</div>' +
        '<div class="v">¥' + fmtNum(a.total) + '</div>' +
        '<div class="d ' + cls(p.profit) + '">' + moneySigned(p.profit) + '　' + (p.ret == null ? '—' : pct(p.ret)) + '</div>' +
        '<div class="k2">' + (a.prev ? '较 ' + a.prev.date : '建账首期') + '</div>' +
      '</div></section>' +
      (p.dividends > 0 ? '<div class="card tight"><span class="muted">本期已识别分红并记入流水</span><b class="pos">¥' + fmtNum(p.dividends) + '</b></div>' : '') +
      '<section class="card"><div class="card-head"><h2>这期谁在赚 / 谁在拖</h2>' +
        '<button class="link" data-act="open-pnl">查看全部 ' + perfPos.length + ' 只 ›</button></div>' +
        (top.length ? '<div class="list">' + list + '</div>' : '<p class="small muted">本期没有盈亏</p>') + '</section>' +
      '<section class="card"><div class="card-head"><h2>本期变化</h2><span class="small faint">钱从哪来、到哪去</span></div>' +
        '<div class="kv"><span>期初资产</span><b class="num">' + fmtNum(p.beginMV + a.insurance.begin) + '</b></div>' +
        '<div class="kv"><span>期间净投入</span><b class="num ' + (p.netCF + a.insurance.flows >= 0 ? 'pos' : 'neg') + '">' + moneySigned(p.netCF + a.insurance.flows) + '</b></div>' +
        '<div class="kv"><span>投资收益<span class="tiny muted">（不含保险）</span></span><b class="num ' + cls(p.profit) + '">' + moneySigned(p.profit) + '</b></div>' +
        ((a.insurance.total > 0 || a.insurance.change !== 0) ? '<div class="kv"><span>保险估值变动<span class="tiny muted">（不计收益）</span></span><b class="num">' + moneySigned(a.insurance.change) + '</b></div>' : '') +
        '<div class="kv"><span>期末资产</span><b class="num">' + fmtNum(a.total) + '</b></div>' +
      '</section>' +
      '<section class="card"><div class="card-head"><h2>分组变化</h2><span class="small faint">较上期</span></div><div class="legend">' + groupRows + '</div></section>' +
      '<section class="card"><div class="card-head"><h2>累计</h2></div>' +
        '<div class="legend">' +
        '<div class="legend-row"><span></span><span class="lg-name">' + (a.baseline ? '起点以来投入' : '累计投入') + '</span><span class="v">' + fmtNum(a.invested) + '</span><span class="p"></span></div>' +
        '<div class="legend-row"><span></span><span class="lg-name">累计收益</span><span class="v ' + cls(a.cumProfit) + '">' + moneySigned(a.cumProfit) + '</span><span class="p">' + pct(a.cumRet) + '</span></div>' +
        '<div class="legend-row"><span></span><span class="lg-name">年化（总资产）</span><span class="v">' + pct(a.xirr) + '</span><span class="p"></span></div>' +
        '<div class="legend-row"><span></span><span class="lg-name">年化（投资）</span><span class="v">' + pct(a.investXirr) + '</span><span class="p"></span></div>' +
        '<div class="legend-row"><span></span><span class="lg-name">时间加权</span><span class="v">' + pct(a.twrAnnual) + '</span><span class="p"></span></div>' +
        '<div class="legend-row"><span></span><span class="lg-name">收益起点</span><span class="v">' + (a.baseline ? a.baseline.date : '建账以来') + '</span><span class="p"></span></div>' +
        '</div></section>' +
      '<div style="height:8px"></div>' +
      '<button class="primary big" data-act="goto" data-view="overview">完成</button>' +
      '<div class="btn-row" style="margin-top:10px">' +
        '<button class="ghost" data-act="edit-snapshot" data-date="' + a.latest.date + '">修改这期</button>' +
        '<button class="ghost" data-act="export">导出备份</button>' +
      '</div>' +
      '<p class="footnote"><button data-act="del-snapshot" data-id="' + a.latest.id + '" style="color:var(--muted);text-decoration:underline">删除这期记录</button></p>' +
      (S.st.baseline === a.latest.id
        ? '<button class="link-line" data-act="clear-baseline">这期是收益起点 · 取消设置</button>'
        : '<button class="link-line" data-act="set-baseline" data-id="' + a.latest.id + '">把这期设为收益起点（之前的调整不计入收益）</button>') +
      '</div></div>';
  }

  // ---------------------------------------------------------------- 收支面板
  var CASH_COLORS = ['#E17055', '#F39C12', '#8E44AD', '#16A085', '#2980B9', '#2C3E50', '#D35400', '#C0392B', '#6C5CE7', '#95A5A6'];

  function monthSheet(month) {
    var m = month || todayISO().slice(0, 7);
    var rec = S.st.cashflow.months.filter(function (x) { return x.month === m; })[0];
    openSheet(
      '<h3>记收支</h3>' +
      '<p class="small muted" style="margin:-6px 0 12px">只填两个数：这个月到手多少钱、花了多少钱。大项包含在支出里。</p>' +
      '<div class="field"><label>月份</label><input id="cf-month" type="month" value="' + m + '"></div>' +
      '<div class="grid2">' +
        '<div class="field"><label>月收入（到手）</label><input id="cf-income" type="text" inputmode="decimal" value="' + (rec ? rec.income : '') + '" placeholder="0"></div>' +
        '<div class="field"><label>月支出（全部）</label><input id="cf-expense" type="text" inputmode="decimal" value="' + (rec ? rec.expense : '') + '" placeholder="0"></div>' +
      '</div>' +
      '<div class="field"><label>备注（可选）</label><input id="cf-note" type="text" value="' + (rec ? esc(rec.note || '') : '') + '"></div>' +
      '<button class="primary" data-act="save-month">保存</button>' +
      (rec ? '<div style="height:10px"></div><button class="ghost danger" style="width:100%" data-act="del-month" data-month="' + m + '">删除这个月</button>' : '') +
      '<p class="footnote">投资买卖、保险缴费不算支出，别算进来</p>'
    );
  }

  function bigSheet(id) {
    var it = id ? S.st.cashflow.items.filter(function (x) { return x.id === id; })[0] : null;
    var opts = S.st.cashCategories.map(function (c) {
      return '<option value="' + c.id + '"' + (it && it.categoryId === c.id ? ' selected' : '') + '>' + esc(c.name) + '</option>';
    }).join('') + '<option value="__new">＋ 新建分类…</option>';
    openSheet(
      '<h3>' + (it ? '修改大项' : '记一笔大项') + '</h3>' +
      '<div class="grid2">' +
        '<div class="field"><label>日期</label><input id="bg-date" type="date" value="' + (it ? it.date : todayISO()) + '"></div>' +
        '<div class="field"><label>金额</label><input id="bg-amount" type="text" inputmode="decimal" value="' + (it ? it.amount : '') + '" placeholder="0"></div>' +
      '</div>' +
      '<div class="field"><label>分类</label><select id="bg-cat">' + opts + '</select></div>' +
      '<div class="field" id="bg-newcat" style="display:none"><label>新分类名称</label>' +
        '<div class="grid2" style="grid-template-columns:1fr auto"><input id="bg-newcat-name" type="text" placeholder="如：宠物">' +
        '<button class="ghost" data-act="add-big-cat" style="padding:11px 14px">添加</button></div></div>' +
      '<div class="field"><label>备注（可选）</label><input id="bg-note" type="text" value="' + (it ? esc(it.note || '') : '') + '"></div>' +
      '<button class="primary" data-act="save-big" data-id="' + (it ? it.id : '') + '">' + (it ? '保存修改' : '保存') + '</button>' +
      (it ? '<div style="height:10px"></div><button class="ghost danger" style="width:100%" data-act="del-big" data-id="' + it.id + '">删除这笔</button>' : '') +
      '<p class="footnote">大项只记支出；单笔超过 ' + money(S.st.settings.bigThreshold) + ' 会提醒你</p>'
    );
  }

  function cashCatsSheet() {
    var rows = S.st.cashCategories.map(function (c) {
      var n = S.st.cashflow.items.filter(function (x) { return x.categoryId === c.id; }).length;
      return '<div class="item"><span class="dot" style="background:' + c.color + '"></span>' +
        '<div class="item-main"><div class="item-name">' + esc(c.name) + '</div>' +
        '<div class="item-meta">' + n + ' 笔</div></div>' +
        '<button class="link" data-act="edit-cash-cat" data-id="' + c.id + '">改名</button></div>';
    }).join('');
    openSheet(
      '<h3>大项分类</h3>' +
      '<p class="small muted" style="margin:-6px 0 12px">这些分类只用于大项（支出）。</p>' +
      '<div class="list">' + rows + '</div>' +
      '<div style="height:12px"></div>' +
      '<div class="field"><label>新分类名称</label><input id="cc-name" type="text" placeholder="如：宠物"></div>' +
      '<button class="primary" data-act="add-cash-cat">添加分类</button>'
    );
  }

  function cashCatEditSheet(id) {
    var c = S.st.cashCategories.filter(function (x) { return x.id === id; })[0];
    if (!c) return;
    openSheet(
      '<h3>编辑分类</h3>' +
      '<div class="field"><label>名称</label><input id="ce-name" type="text" value="' + esc(c.name) + '"></div>' +
      '<button class="primary" data-act="save-cash-cat" data-id="' + id + '">保存</button>' +
      '<div style="height:10px"></div>' +
      '<button class="ghost danger" style="width:100%" data-act="del-cash-cat" data-id="' + id + '">删除分类</button>'
    );
  }

  // ---------------------------------------------------------------- Sheet
  function openSheet(html, wide) {
    var root = document.getElementById('sheet-root');
    root.innerHTML = '<div class="backdrop" data-act="close-sheet"></div><div class="sheet' + (wide ? ' wide' : '') + '">' +
      '<div class="sheet-grab"></div>' + html + '</div>';
    S.sheetOpen = true;
    requestAnimationFrame(function () { root.classList.add('open'); });
  }
  function closeSheet() {
    var root = document.getElementById('sheet-root');
    root.classList.remove('open');
    S.sheetOpen = false;
    setTimeout(function () { if (!S.sheetOpen) root.innerHTML = ''; }, 280);
  }

  function holdingSheet(id) {
    var h = id ? S.st.holdings.filter(function (x) { return x.id === id; })[0] : null;
    var isNew = !h;
    if (!h) {
      h = {
        id: '', name: '', code: '', type: 'fund', accountId: (S.st.accounts[0] || {}).id,
        groupId: (S.st.groups[0] || {}).id, ccy: 'CNY', cost: '', costDate: todayISO(),
        dividend: 'cash', units: ''
      };
    }
    var t = h.type || 'fund';
    var meta = TYPES[t];
    var rule = h.id ? (S.st.rules || []).filter(function (r) { return r.holdingId === h.id && r.active !== false; })[0] : null;
    var accOpts = S.st.accounts.map(function (a) {
      return '<option value="' + a.id + '"' + (a.id === h.accountId ? ' selected' : '') + '>' + esc(a.name) + '</option>';
    }).join('');
    var grpOpts = S.st.groups.map(function (g) {
      return '<option value="' + g.id + '"' + (g.id === h.groupId ? ' selected' : '') + '>' + esc(g.name) + '</option>';
    }).join('');
    var typeOpts = TYPE_ORDER.map(function (k) {
      return '<option value="' + k + '"' + (k === t ? ' selected' : '') + '>' + TYPES[k].name + '</option>';
    }).join('');

    openSheet(
      '<h3>' + (isNew ? '新增持仓' : '编辑持仓') + '</h3>' +
      '<div class="field"><label>名称</label><input id="f-name" type="text" placeholder="如：沪深300指数增强A / 贵州茅台" value="' + esc(h.name) + '"></div>' +
      '<div class="field"><label>类型</label><select id="f-type">' + typeOpts + '</select></div>' +
      '<div id="blk-code" class="field"><label id="f-code-label">代码</label>' +
        '<div class="grid2" style="grid-template-columns:1fr auto">' +
        '<input id="f-code" type="text" placeholder="' + esc(meta.code) + '" value="' + esc(h.code || '') + '">' +
        '<button class="ghost" data-act="lookup-code" style="padding:11px 14px">查</button></div></div>' +
      '<div class="grid2">' +
        '<div class="field"><label>平台</label><select id="f-account">' + accOpts + '</select></div>' +
        '<div class="field"><label>分组</label><select id="f-group">' + grpOpts + '</select></div>' +
      '</div>' +
      '<div class="grid2" id="blk-ccy-row">' +
        '<div class="field" id="blk-ccy"><label>币种</label><select id="f-ccy">' +
          Object.keys(CCY).map(function (k) { return '<option value="' + k + '"' + (k === h.ccy ? ' selected' : '') + '>' + CCY[k].name + '</option>'; }).join('') +
        '</select></div>' +
        '<div class="field" id="blk-dividend"><label>分红</label><select id="f-dividend">' +
          '<option value="cash"' + (h.dividend === 'cash' ? ' selected' : '') + '>现金分红</option>' +
          '<option value="reinvest"' + (h.dividend === 'reinvest' ? ' selected' : '') + '>红利再投</option>' +
        '</select></div>' +
      '</div>' +
      '<div class="field" id="blk-units"><label id="f-units-label">数量</label>' +
        '<input id="f-units" type="text" inputmode="decimal" value="' + (h.units != null ? h.units : '') + '" placeholder="留空则手填市值">' +
        '<p class="small faint" style="margin:6px 0 0">填了数量，刷新时会用「数量 × 价格」自动算市值</p></div>' +
      '<div class="grid2">' +
        '<div class="field"><label>开始日期</label><input id="f-costdate" type="date" value="' + (h.costDate || todayISO()) + '"></div>' +
        '<div class="field"><label>累计投入本金</label><input id="f-cost" type="text" inputmode="decimal" value="' + (h.cost ? h.cost : '') + '" placeholder="可留空"></div>' +
      '</div>' +
      '<div id="blk-rule">' +
        '<div class="field"><label>定投频率</label><select id="f-rule-freq">' +
          '<option value="monthly"' + (!rule || !rule.freq || rule.freq === 'monthly' ? ' selected' : '') + '>每月</option>' +
          '<option value="weekly"' + (rule && rule.freq === 'weekly' ? ' selected' : '') + '>每周</option>' +
          '<option value="biweekly"' + (rule && rule.freq === 'biweekly' ? ' selected' : '') + '>每两周</option>' +
          '<option value="daily"' + (rule && rule.freq === 'daily' ? ' selected' : '') + '>每天（交易日）</option>' +
        '</select></div>' +
        '<div class="grid2">' +
          '<div class="field" id="f-rule-amount-field"' + (rule && rule.freq === 'daily' ? ' style="grid-column:1 / -1"' : '') + '><label>每次金额（留空＝没有定投）</label>' +
          '<input id="f-rule-amount" type="text" inputmode="decimal" value="' + (rule ? rule.amount : '') + '" placeholder="0"></div>' +
          '<div class="field" id="f-rule-when-field"' + (rule && rule.freq === 'daily' ? ' style="display:none"' : '') + '>' +
            '<label id="f-rule-when">每月几号</label>' +
            '<input id="f-rule-day" type="text" inputmode="decimal" value="' + (rule && (!rule.freq || rule.freq === 'monthly') ? rule.day : 5) + '" placeholder="5"' +
              (rule && rule.freq && rule.freq !== 'monthly' ? ' style="display:none"' : '') + '>' +
            '<select id="f-rule-wd"' + (!rule || !rule.freq || rule.freq === 'monthly' ? ' style="display:none"' : '') + '>' +
              ['周一', '周二', '周三', '周四', '周五', '周六', '周日'].map(function (w, i) {
                var v = i + 1;
                var sel = rule && rule.freq && rule.freq !== 'monthly' && num(rule.day) === v ? ' selected' : '';
                return '<option value="' + v + '"' + sel + '>' + w + '</option>';
              }).join('') +
            '</select></div>' +
        '</div>' +
        '<p class="small faint" id="f-rule-daily-hint" style="margin:2px 0 0;' + (rule && rule.freq === 'daily' ? '' : 'display:none') + '">每个交易日（周一至周五）自动记一笔</p>' +
      '</div>' +
      '<div style="height:6px"></div>' +
      '<button class="primary" data-act="save-holding" data-id="' + (isNew ? '' : h.id) + '">' + (isNew ? '添加' : '保存') + '</button>' +
      '<div style="height:10px"></div>' +
      '<div class="btn-row">' +
        (isNew ? '' : '<button class="ghost" data-act="new-flow" data-hid="' + h.id + '">记一笔资金变动</button>') +
        (isNew ? '' : '<button class="ghost danger" data-act="del-holding" data-id="' + h.id + '">删除</button>') +
      '</div>'
    );
    syncHoldingType(false);
  }

  /** 类型切换时，显示/隐藏对应字段 */
  function syncHoldingType(isChange) {
    var tEl = document.getElementById('f-type');
    if (!tEl) return;
    var t = tEl.value, meta = TYPES[t] || TYPES.other;
    function show(id, on) { var el = document.getElementById(id); if (el) el.style.display = on ? '' : 'none'; }
    show('blk-code', hasCodeType({ type: t }));
    var ccyField = document.getElementById('blk-ccy');
    if (ccyField) ccyField.style.gridColumn = (t === 'fund') ? '' : '1 / -1';
    show('blk-dividend', t === 'fund');
    show('blk-units', hasUnitsType({ type: t }));
    show('blk-rule', t === 'fund');

    var codeEl = document.getElementById('f-code');
    if (codeEl) {
      var im = meta.numeric ? 'numeric' : 'text';
      codeEl.setAttribute('inputmode', im);
      codeEl.placeholder = meta.code || '代码';
      codeEl.setAttribute('autocapitalize', t === 'us' ? 'characters' : 'off');
      var lab = document.getElementById('f-code-label');
      if (lab) lab.textContent = t === 'us' ? '代码（字母）' : (meta.code || '代码');
    }
    var uEl = document.getElementById('f-units');
    var uLab = document.getElementById('f-units-label');
    if (uLab) uLab.textContent = t === 'gold' ? '持有克数' : '持有股数';
    if (uEl) uEl.placeholder = t === 'gold' ? '如 12.5' : '如 100';

    if (isChange) {
      var ccy = document.getElementById('f-ccy');
      if (ccy) ccy.value = meta.ccy;
      if (!hasCodeType({ type: t }) && codeEl) codeEl.value = '';
      if (t === 'cash' || t === 'gold') {
        var wantKind = t;
        var target = S.st.groups.filter(function (x) { return x.kind === wantKind; })[0];
        var gSel = document.getElementById('f-group');
        if (target && gSel) {
          var cur = S.st.groups.filter(function (x) { return x.id === gSel.value; })[0];
          if (!cur || cur.kind !== wantKind) gSel.value = target.id;
        }
      }
    }
  }

  function lookupCode() {
    var t = document.getElementById('f-type').value;
    var code = MK.normalizeCode(t, document.getElementById('f-code').value);
    if (!MK.validateCode(t, code)) { toast('代码格式不对：' + TYPES[t].code); return; }
    document.getElementById('f-code').value = code;
    toast('查询中…');
    if (t === 'fund') {
      NAV.fetchInfo(code).then(function (info) {
        var n = document.getElementById('f-name');
        if (n && !n.value.trim()) n.value = info.name;
        toast(info.name + ' · ' + info.type + ' · 最新净值 ' + info.nav);
      }).catch(function () { toast('基金里没查到，确认一下类型或代码'); });
      return;
    }
    MK.quote(t, code).then(function (q) {
      var n = document.getElementById('f-name');
      if (n && !n.value.trim()) n.value = q.name;
      toast(q.name + ' · 现价 ' + q.price);
    }).catch(function () { toast('行情里没查到，确认一下类型或代码'); });
  }

  function saveHolding(id) {
    var name = document.getElementById('f-name').value.trim();
    if (!name) { toast('先填个名称'); return; }
    var type = document.getElementById('f-type').value;
    var rawCode = document.getElementById('f-code') ? document.getElementById('f-code').value : '';
    var code = hasCodeType({ type: type }) ? MK.normalizeCode(type, rawCode) : '';
    if (code && !MK.validateCode(type, code)) {
      toast('代码格式不对：' + TYPES[type].code);
      return;
    }
    var data = {
      name: name,
      type: type,
      code: code,
      accountId: document.getElementById('f-account').value,
      groupId: document.getElementById('f-group').value,
      ccy: document.getElementById('f-ccy').value,
      dividend: type === 'fund' ? document.getElementById('f-dividend').value : 'cash',
      cost: num(document.getElementById('f-cost').value),
      costDate: document.getElementById('f-costdate').value || todayISO(),
      units: hasUnitsType({ type: type }) ? (num(document.getElementById('f-units').value) || null) : null
    };
    var h = id ? S.st.holdings.filter(function (x) { return x.id === id; })[0] : null;
    if (h) {
      Object.assign(h, data);
      if (!hasUnitsType({ type: type })) h.units = null;
      addLog('修改持仓 ' + name);
    } else {
      h = Object.assign({ id: uid(), archived: false, createdAt: nowISO() }, data);
      S.st.holdings.push(h);
      addLog('新增持仓 ' + name + (data.code ? '（' + data.code + '）' : ''));
      if (S.view === 'entry' && S.draft) {
        S.draft.values[h.id] = num(h.cost);
        if (hasUnitsType(h)) { S.draft.units[h.id] = h.units; S.draft.prices[h.id] = h.price || null; }
      }
    }

    var amt = num(document.getElementById('f-rule-amount').value);
    var freq = document.getElementById('f-rule-freq').value;
    var day = freq === 'monthly'
      ? Math.min(28, Math.max(1, num(document.getElementById('f-rule-day').value) || 5))
      : Math.min(7, Math.max(1, num(document.getElementById('f-rule-wd').value) || 1));
    if (freq === 'daily') day = 0;
    var rule = (S.st.rules || []).filter(function (r) { return r.holdingId === h.id; })[0];

    if (type === 'fund' && amt > 0) {
      if (rule) {
        if (rule.amount !== amt || (rule.freq || 'monthly') !== freq || num(rule.day) !== day) {
          var todayStr = todayISO();
          S.st.flows = S.st.flows.filter(function (f) { return !(f.auto && f.ruleId === rule.id && f.date > todayStr); });
          rule.start = todayStr;
        }
        rule.amount = amt; rule.freq = freq; rule.day = day; rule.active = true;
      } else {
        S.st.rules.push({ id: uid(), holdingId: h.id, amount: amt, freq: freq, day: day, start: todayISO(), active: true });
      }
    } else if (rule) {
      rule.active = false;
    }

    materializeRules();
    save();
    closeSheet();
    toast('已保存');
    render();
  }

  function flowTargetFor(dateStr) {
    var snaps = sortedSnapshots();
    var latest = snaps[snaps.length - 1] || null;
    if (!latest) return { kind: 'none' };
    var existing = snaps.filter(function (s) { return s.date === dateStr; })[0];
    if (existing) return { kind: 'existing', snap: existing, latest: latest };
    if (dateStr > latest.date) return { kind: 'new', latest: latest };
    return { kind: 'back', latest: latest };
  }

  function ensureFlowSnapshot(dateStr, flowId) {
    var existing = S.st.snapshots.filter(function (s) { return s.date === dateStr; })[0];
    if (existing) return existing;
    var snaps = sortedSnapshots();
    var latest = snaps[snaps.length - 1] || null;
    if (!latest || !(dateStr > latest.date)) return null;
    var snap = {
      id: uid(), date: dateStr,
      items: Object.assign({}, latest.items || {}),
      prices: JSON.parse(JSON.stringify(latest.prices || {})),
      nav: JSON.parse(JSON.stringify(latest.nav || {})),
      fromFlow: true, flowId: flowId || null
    };
    S.st.snapshots.push(snap);
    addLog('新建一期 ' + dateStr + '（按流水）');
    return snap;
  }

  function unitsAsOf(h, dateStr) {
    var u = num(h.units);
    (S.st.flows || []).forEach(function (f) {
      if (f.holdingId === h.id && f.qty && f.date > dateStr) u -= num(f.qty);
    });
    return Math.round(u * 100) / 100;
  }

  function autoFlowValue(h, f, t) {
    var dateStr = f.date;
    var snaps = sortedSnapshots();
    var targetIdx = snaps.length;
    if (t.kind === 'existing') {
      for (var i = 0; i < snaps.length; i++) if (snaps[i].id === t.snap.id) targetIdx = i;
    }
    var prevSnap = targetIdx > 0 ? snaps[targetIdx - 1] : null;
    var typ = typeOf(h);
    var signed = (f.kind === 'in' ? 1 : -1) * num(f.amount);

    if (typ === 'fund') {
      return new Promise(function (resolve, reject) {
        if (!h.code) return reject(new Error('no code'));
        var prevMV = prevSnap && prevSnap.items[h.id] != null ? num(prevSnap.items[h.id]) : (h.cost > 0 ? num(h.cost) : 0);
        var prevDate = prevSnap ? prevSnap.date : (h.costDate || dateStr);
        var flows = (S.st.flows || []).filter(function (x) {
          return x.holdingId === h.id && x.date > prevDate && x.date <= dateStr;
        }).map(function (x) {
          return { date: x.date, amount: (x.kind === 'in' ? 1 : -1) * num(x.amount) * rate(h.ccy) };
        });
        NAV.fetchHistory(h.code).then(function (series) {
          var r = NAV.computeRefresh({ prevMV: prevMV, prevDate: prevDate, endDate: dateStr, series: series, flows: flows, dividend: h.dividend || 'cash' });
          if (!r || r.stale || r.money) return reject(new Error('no nav'));
          resolve(r.mv);
        }).catch(reject);
      });
    }
    if (typ === 'stock' || typ === 'hk' || typ === 'us') {
      return new Promise(function (resolve, reject) {
        if (!h.code) return reject(new Error('no code'));
        var unit = unitsAsOf(h, dateStr);
        if (!(unit > 0)) return reject(new Error('no units'));
        MK.closePrice(typ, h.code, dateStr).then(function (r) { resolve(unit * r.price); }).catch(reject);
      });
    }
    if (typ === 'gold') {
      return new Promise(function (resolve, reject) {
        var unit = unitsAsOf(h, dateStr);
        if (!(unit > 0)) return reject(new Error('no units'));
        MK.goldPrice(null, num(S.st.settings.fx.USD)).then(function (g) { resolve(unit * g.cnyPerGram); }).catch(reject);
      });
    }
    // 现金 / 保险 / 其他：上期值 + 流水金额
    var base;
    if (t.kind === 'existing') {
      base = t.snap.items && t.snap.items[h.id] != null ? num(t.snap.items[h.id]) : 0;
      base += signed;
    } else {
      base = prevSnap && prevSnap.items[h.id] != null ? num(prevSnap.items[h.id]) : (h.cost > 0 ? num(h.cost) : 0);
      var fromDate = prevSnap ? prevSnap.date : '';
      base += sum((S.st.flows || []).filter(function (x) {
        return x.holdingId === h.id && x.date > fromDate && x.date <= dateStr;
      }), function (x) { return (x.kind === 'in' ? 1 : -1) * num(x.amount); });
    }
    return Promise.resolve(base);
  }

  function applyFlowSnapshot(h, f, manual) {
    return new Promise(function (resolve) {
      if (!h || !f) return resolve({ changed: false });
      var t = flowTargetFor(f.date);
      if (t.kind === 'none' || t.kind === 'back') return resolve({ changed: false });
      var manualVal = (manual == null || manual === '') ? null : num(manual);
      if (manualVal != null && isFinite(manualVal)) {
        var snap = t.kind === 'existing' ? t.snap : ensureFlowSnapshot(f.date, f.id);
        if (!snap) return resolve({ changed: false });
        snap.items = snap.items || {};
        snap.items[h.id] = manualVal;
        f.mvManual = manualVal;
        return resolve({ changed: true, manual: true });
      }
      var autoTarget = t.kind === 'new' || (t.kind === 'existing' && t.snap.fromFlow);
      if (!autoTarget) return resolve({ changed: false });
      autoFlowValue(h, f, t).then(function (val) {
        if (val == null || !isFinite(val)) return resolve({ changed: false, failed: true, msg: '没取到行情，流水已记；可点这笔补填调整后市值' });
        var snap = t.kind === 'existing' ? t.snap : ensureFlowSnapshot(f.date, f.id);
        if (!snap) return resolve({ changed: false });
        snap.items = snap.items || {};
        snap.items[h.id] = Math.round(val * 100) / 100;
        resolve({ changed: true });
      }).catch(function () {
        resolve({ changed: false, failed: true, msg: '没取到行情，流水已记；可点这笔补填调整后市值' });
      });
    });
  }

  function syncFlowSnapshotField() {
    var wrap = document.getElementById('fl-mv-wrap');
    if (!wrap) return;
    var h = S.st.holdings.filter(function (x) { return x.id === document.getElementById('fl-holding').value; })[0];
    var dateEl = document.getElementById('fl-date');
    var date = dateEl ? dateEl.value : todayISO();
    var t = flowTargetFor(date);
    if (!h || (t.kind !== 'existing' && t.kind !== 'new')) { wrap.style.display = 'none'; return; }
    wrap.style.display = '';
    var baseSnap = t.kind === 'existing' ? t.snap : t.latest;
    var prev = baseSnap && baseSnap.items && baseSnap.items[h.id] != null ? num(baseSnap.items[h.id]) : null;
    wrap.querySelector('label').textContent = '调整后市值（' + CCY[h.ccy].sym + '，可选）';
    var hint = (prev != null ? '调整前 ' + CCY[h.ccy].sym + fmtNum(prev) + '（' + baseSnap.date + '）' : '上期没有这只');
    hint += ' · 留空 = 自动取数';
    if (t.kind === 'existing' && !t.snap.fromFlow) hint += '（该期已存在，留空不改）';
    document.getElementById('fl-mv-hint').textContent = hint;
  }

  function flowSheet(id, holdingId) {
    var f = id ? S.st.flows.filter(function (x) { return x.id === id; })[0] : null;
    var focusId = f ? f.holdingId : holdingId;
    var focus = focusId ? S.st.holdings.filter(function (h) { return h.id === focusId; })[0] : null;
    var usable = S.st.holdings.filter(function (h) { return !h.archived; });
    if (!usable.length) { toast('先添加一个持仓'); return; }

    var accs = S.st.accounts.filter(function (a) {
      return usable.some(function (h) { return h.accountId === a.id; });
    });
    var accId = focus ? focus.accountId : accs[0].id;
    var accOpts = accs.map(function (a) {
      return '<option value="' + a.id + '"' + (a.id === accId ? ' selected' : '') + '>' + esc(a.name) + '</option>';
    }).join('');

    openSheet(
      '<h3>' + (f ? '修改流水' : '记一笔资金变动') + '</h3>' +
      '<div class="field"><label>平台</label><select id="fl-account">' + accOpts + '</select></div>' +
      '<div class="field"><label>基金</label><select id="fl-holding"></select></div>' +
      '<div class="field"><label>方向</label><div class="seg">' +
        '<button class="' + (!f || f.kind === 'in' ? 'on' : '') + '" data-act="flow-kind" data-kind="in">转入 / 投入</button>' +
        '<button class="' + (f && f.kind === 'out' ? 'on' : '') + '" data-act="flow-kind" data-kind="out">转出 / 取出</button></div></div>' +
      '<div class="grid2">' +
        '<div class="field"><label>金额</label><input id="fl-amount" type="text" inputmode="decimal" value="' + (f ? f.amount : '') + '" placeholder="0"></div>' +
        '<div class="field"><label>日期</label><input id="fl-date" type="date" value="' + (f ? f.date : todayISO()) + '"></div>' +
      '</div>' +
      '<div class="field" id="fl-price-wrap" style="display:none"><label>成交价（用于折算数量）</label>' +
        '<input id="fl-price" type="text" inputmode="decimal" value="' + (f && f.price ? f.price : '') + '" placeholder="如 1545.46"></div>' +
      '<div class="field" id="fl-mv-wrap" style="display:none">' +
        '<label>调整后市值（可选）</label>' +
        '<input id="fl-mv" type="text" inputmode="decimal" value="' + (f && f.mvManual != null ? f.mvManual : '') + '" placeholder="留空 = 自动取数">' +
        '<p class="small faint" id="fl-mv-hint" style="margin:6px 0 0"></p>' +
      '</div>' +
      '<div class="field"><label>备注（可选）</label><input id="fl-note" type="text" value="' + (f ? esc(f.note || '') : '') + '" placeholder="如：年终奖追加"></div>' +
      '<button class="primary" data-act="save-flow" data-id="' + (f ? f.id : '') + '">' + (f ? '保存修改' : '保存') + '</button>' +
      (f ? '<div style="height:10px"></div><button class="ghost danger" style="width:100%" data-act="del-flow" data-id="' + f.id + '">删除这笔</button>' : '')
    );
    fillFlowHoldings(accId, focusId);
    syncFlowPrice(!f);
    syncFlowSnapshotField();
  }

  function syncFlowPrice(reset) {
    var sel = document.getElementById('fl-holding');
    var wrap = document.getElementById('fl-price-wrap');
    if (!sel || !wrap) return;
    var h = S.st.holdings.filter(function (x) { return x.id === sel.value; })[0];
    var on = !!(h && hasUnitsType(h));
    wrap.style.display = on ? '' : 'none';
    if (on) {
      var p = document.getElementById('fl-price');
      if (p && (reset || !p.value)) p.value = (h.price != null ? h.price : '');
      var lab = wrap.querySelector('label');
      if (lab) lab.textContent = '成交价（' + CCY[h.ccy].sym + '/' + (typeOf(h) === 'gold' ? '克' : '股') + '，用于折算数量）';
    }
  }

  function revertFlowQty(f) {
    if (!f || !f.qty) return;
    var h = S.st.holdings.filter(function (x) { return x.id === f.holdingId; })[0];
    if (h && hasUnitsType(h) && h.units != null) h.units = Math.max(0, Math.round((h.units - f.qty) * 100) / 100);
  }

  function fillFlowHoldings(accId, selectedId) {
    var sel = document.getElementById('fl-holding');
    if (!sel) return;
    var list = S.st.holdings.filter(function (h) { return !h.archived && h.accountId === accId; });
    sel.innerHTML = list.map(function (h) {
      var g = groupById(h.groupId);
      return '<option value="' + h.id + '"' + (h.id === selectedId ? ' selected' : '') + '>' +
        esc(h.name) + (g ? ' · ' + esc(g.name) : '') + '</option>';
    }).join('');
  }

  function failedSheet() {
    var failed = (S.draft && S.draft.failed) || [];
    if (!failed.length) { toast('这次都刷新成功了'); return; }
    openSheet(
      '<h3>没刷新的 ' + failed.length + ' 只</h3>' +
      '<p class="small muted" style="margin:-6px 0 12px">按原因列出。补上代码 / 数量，或隔天再刷新。</p>' +
      '<div class="list">' + failed.map(function (f) {
        return '<div class="item"><div class="item-main">' +
          '<div class="item-name">' + esc(f.name) + '</div>' +
          '<div class="item-meta">' + esc(f.reason) + '</div></div></div>';
      }).join('') + '</div>'
    );
  }

  // 批量填基金代码
  function codeSheet() {
    var list = S.st.holdings.filter(function (h) { return !h.archived && hasCodeType(h); });
    if (!list.length) { toast('没有需要填代码的基金'); return; }
    var rows = list.map(function (h) {
      var g = groupById(h.groupId);
      return '<div class="code-row"><div class="code-main">' +
        '<div class="code-name">' + esc(h.name) + '</div>' +
        '<div class="code-meta">' + esc(g ? g.name : '') + (h.ccy !== 'CNY' ? ' · ' + h.ccy : '') +
        (h.code ? '' : ' · <span class="warn">未填</span>') + '</div></div>' +
        '<input type="text" inputmode="' + (TYPES[typeOf(h)].numeric ? 'numeric' : 'text') + '" maxlength="8" data-code-for="' + h.id + '" value="' + esc(h.code || '') + '" placeholder="' + esc(TYPES[typeOf(h)].code || '代码') + '">' +
        '</div>';
    }).join('');
    openSheet(
      '<h3>基金代码</h3>' +
      '<p class="small muted" style="margin:-6px 0 12px">场外基金填 6 位代码，之后就能一键按净值更新。' +
      '货币基金、现金、股票、银行理财不用填。</p>' +
      '<div class="code-list">' + rows + '</div>' +
      '<button class="primary" data-act="save-codes">保存</button>' +
      '<p class="footnote">代码在基金 App 的持仓详情里能看到，比如 110022。</p>'
    );
  }

  function saveCodes() {
    var changed = 0, bad = 0;
    document.querySelectorAll('input[data-code-for]').forEach(function (inp) {
      var h = S.st.holdings.filter(function (x) { return x.id === inp.dataset.codeFor; })[0];
      if (!h) return;
      var v = MK.normalizeCode(typeOf(h), inp.value);
      if (v && !MK.validateCode(typeOf(h), v)) { bad++; return; }
      if ((h.code || '') !== v) { h.code = v; changed++; }
    });
    if (changed) addLog('更新基金代码 ' + changed + ' 个');
    save(); closeSheet(); render();
    toast(bad ? '有 ' + bad + ' 个不是 6 位数字，已忽略' : (changed ? '已保存 ' + changed + ' 个代码' : '没有变化'));
  }

  // 分组管理
  function groupsSheet() {
    var rows = S.st.groups.map(function (g) {
      var n = S.st.holdings.filter(function (h) { return !h.archived && h.groupId === g.id; }).length;
      return '<div class="item"><span class="dot" style="background:' + g.color + '"></span>' +
        '<div class="item-main"><div class="item-name">' + esc(g.name) + '</div>' +
        '<div class="item-meta">' + (KIND_MAP[g.kind] || {}).name + ' · ' + n + ' 个持仓</div></div>' +
        '<button class="link" data-act="edit-group" data-id="' + g.id + '">改名</button></div>';
    }).join('');
    openSheet(
      '<h3>分组</h3>' +
      '<p class="small muted" style="margin:-6px 0 12px">把几只基金归到同一个分组，饼图和汇总就按分组来。</p>' +
      '<div class="list">' + rows + '</div>' +
      '<div style="height:12px"></div>' +
      '<div class="field"><label>新分组名称</label><input id="g-name" type="text" placeholder="如：固收+"></div>' +
      '<button class="primary" data-act="add-group">添加分组</button>'
    );
  }

  function editGroupSheet(id) {
    var g = S.st.groups.filter(function (x) { return x.id === id; })[0];
    if (!g) return;
    var n = S.st.holdings.filter(function (h) { return !h.archived && h.groupId === g.id; }).length;
    openSheet(
      '<h3>编辑分组</h3>' +
      '<div class="field"><label>名称</label><input id="eg-name" type="text" value="' + esc(g.name) + '"></div>' +
      '<div class="field"><label>属性（决定收益汇总口径）</label><select id="eg-kind">' +
        KINDS.map(function (k) { return '<option value="' + k.id + '"' + (k.id === g.kind ? ' selected' : '') + '>' + k.name + '</option>'; }).join('') +
      '</select></div>' +
      '<button class="primary" data-act="save-group" data-id="' + id + '">保存</button>' +
      (n === 0 && S.st.groups.length > 1 ? '<div style="height:10px"></div><button class="ghost danger" style="width:100%" data-act="del-group" data-id="' + id + '">删除分组</button>' : '')
    );
  }

  // 批量导入
  function importSheet() {
    var accOpts = S.st.accounts.map(function (a, i) {
      return '<option value="' + a.id + '"' + (i === 0 ? ' selected' : '') + '>' + esc(a.name) + '</option>';
    }).join('');
    var grpOpts = S.st.groups.map(function (g, i) {
      return '<option value="' + g.id + '"' + (i === 0 ? ' selected' : '') + '>' + esc(g.name) + '</option>';
    }).join('');
    openSheet(
      '<h3>批量导入</h3>' +
      '<p class="small muted" style="margin:-6px 0 10px">每行一个持仓：<b>名称 金额</b> 或 <b>名称 份额 净值</b>。<br>' +
        '同名基金在不同平台会分别建仓，不会互相覆盖。</p>' +
      '<div class="field"><textarea id="im-text" rows="7" placeholder="沪深300指数增强A 52000&#10;易方达蓝筹精选 30000&#10;纳斯达克100 1200 4.52"></textarea></div>' +
      '<div class="grid3">' +
        '<div class="field"><label>平台</label><select id="im-account">' + accOpts + '</select></div>' +
        '<div class="field"><label>分组</label><select id="im-group">' + grpOpts + '</select></div>' +
        '<div class="field"><label>日期</label><input id="im-date" type="date" value="' + todayISO() + '"></div>' +
      '</div>' +
      '<button class="primary" data-act="do-import">解析并导入</button>'
    );
  }

  function parseImport(text) {
    var out = [];
    String(text || '').split(/\n+/).forEach(function (line) {
      var s = line.trim();
      if (!s) return;
      var parts = s.split(/[\s\t，]+/).filter(Boolean);
      if (parts.length < 2) return;
      var nums = [];
      while (parts.length > 1 && /^[¥￥$]?[\d,]+(\.\d+)?$/.test(parts[parts.length - 1])) {
        nums.unshift(num(parts.pop()));
      }
      var name = parts.join(' ').replace(/^[\d.]+\s+/, '').trim();
      if (!name || !nums.length) return;
      out.push({
        name: name,
        amount: nums.length >= 2 ? nums[0] * nums[1] : nums[0],
        units: nums.length >= 2 ? nums[0] : null,
        nav: nums.length >= 2 ? nums[1] : null
      });
    });
    return out;
  }

  function doImport() {
    var rows = parseImport(document.getElementById('im-text').value);
    if (!rows.length) { toast('没解析出内容，检查一下格式'); return; }
    var accountId = document.getElementById('im-account').value;
    var groupId = document.getElementById('im-group').value;
    var date = document.getElementById('im-date').value || todayISO();
    var exist = S.st.snapshots.filter(function (s) { return s.date === date; })[0];
    if (!exist) {
      // 新建快照时先继承上一期的数值，否则其它持仓会在这一期“消失”
      var prev = sortedSnapshots().filter(function (x) { return x.date < date; }).pop();
      var carry = {};
      if (prev) Object.keys(prev.items).forEach(function (k) { carry[k] = prev.items[k]; });
      exist = { id: uid(), date: date, items: carry, nav: prev ? Object.assign({}, prev.nav) : {}, createdAt: nowISO() };
      S.st.snapshots.push(exist);
    }
    var added = 0, updated = 0;
    rows.forEach(function (r) {
      // 只在同一个平台内匹配：两个平台持有同一只基金时，各自独立建仓
      var h = S.st.holdings.filter(function (x) {
        return !x.archived && x.accountId === accountId &&
          (x.name === r.name || (x.code && x.code === r.name));
      })[0];
      if (!h) {
        h = { id: uid(), name: r.name, code: '', accountId: accountId, groupId: groupId, ccy: 'CNY', cost: 0, costDate: date, dividend: 'cash', archived: false, createdAt: nowISO() };
        S.st.holdings.push(h);
        added++;
      } else updated++;
      exist.items[h.id] = Math.round(r.amount * 100) / 100;
      if (r.nav) exist.nav[h.id] = { nav: r.nav, date: date };
    });
    addLog('批量导入 ' + date + '：新增 ' + added + '，更新 ' + updated);
    save(); closeSheet(); S.reportId = exist.id; setView('overview');
    toast('导入完成：新增 ' + added + ' 个持仓');
  }

  // ---------------------------------------------------------------- 视图路由
  function viewHTML(v) {
    if (v === 'overview') return viewOverview();
    if (v === 'record') return viewRecord();
    if (v === 'assets') return viewAssets();
    if (v === 'flows') return viewFlows();
    if (v === 'more') return viewMore();
    if (v === 'pnl') return viewPnl();
    if (v === 'cashflow') return viewCashflow();
    if (v === 'log') return viewLog();
    return viewOverview();
  }

  function updateEye() {
    var el = document.getElementById('eye');
    if (!el) return;
    el.classList.toggle('off', S.privacy);
    el.setAttribute('aria-label', S.privacy ? '显示数字' : '隐藏数字');
    el.innerHTML = S.privacy
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18"/><path d="M10.6 5.2A9.8 9.8 0 0 1 12 5c5 0 9 4 10 7-.4 1.2-1.4 2.8-2.8 4.1"/><path d="M6.3 7.4C4.6 8.6 3.4 10.2 2 12c1 3 5 7 10 7 1.5 0 2.9-.3 4.2-.9"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12c1-3 5-7 10-7s9 4 10 7c-1 3-5 7-10 7S3 15 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
  }

  function render() {
    materializeRules();
    var app = document.getElementById('app');
    var tab = document.getElementById('tabbar');
    if (S.view === 'entry') {
      app.innerHTML = viewEntry();
      tab.innerHTML = '';
      tab.style.display = 'none';
      updateEntrySum();
    } else if (S.view === 'report') {
      app.innerHTML = viewReport();
      tab.innerHTML = '';
      tab.style.display = 'none';
    } else if (S.view === 'pnl') {
      app.innerHTML = viewPnl();
      tab.innerHTML = '';
      tab.style.display = 'none';
    } else {
      app.innerHTML = viewHTML(S.view);
      tab.style.display = '';
      tab.innerHTML = tabbarHTML(S.view);
    }
    updateEye();
    if (S.lastView !== S.view) window.scrollTo(0, 0);
    S.lastView = S.view;
  }
  function setView(v) {
    if (v === 'assets' && S.view !== 'assets') { S.assetOpen = {}; S.groupCollapsed = {}; }
    S.view = v;
    render();
  }

  // ---------------------------------------------------------------- 事件
  function onClick(e) {
    var el = e.target.closest('[data-act]');
    if (!el) return;
    var act = el.dataset.act;

    if (act === 'goto') { setView(el.dataset.view); return; }
    if (act === 'toggle-privacy') { S.privacy = !S.privacy; render(); return; }
    if (act === 'pick-cf-month') {
      S.cfMonth = el.dataset.month;
      if (S.view !== 'cashflow') { setView('cashflow'); } else { render(); }
      return;
    }
    if (act === 'dim') { S.dim = el.dataset.dim; render(); return; }
    if (act === 'toggle-account') { S.assetOpen[el.dataset.id] = !S.assetOpen[el.dataset.id]; render(); return; }
    if (act === 'toggle-group') { S.groupCollapsed[el.dataset.id] = !S.groupCollapsed[el.dataset.id]; render(); return; }
    if (act === 'pnl-sort') { S.pnlSort = el.dataset.sort; render(); return; }
    if (act === 'open-pnl') { S.pnlSort = S.pnlSort || 'amount'; setView('pnl'); return; }
    if (act === 'asset-dim') { S.assetDim = el.dataset.dim; render(); return; }
    if (act === 'start-entry') {
      var dEl = document.getElementById('start-date');
      startEntry(dEl ? dEl.value : null);
      return;
    }
    if (act === 'cancel-entry') {
      if (confirm('放弃这次记录？')) { S.draft = null; setView('overview'); }
      return;
    }
    if (act === 'save-entry') { saveEntry(); return; }
    if (act === 'refresh-nav') { refreshNAV(); return; }
    if (act === 'refresh-failed') { failedSheet(); return; }
    if (act === 'edit-snapshot') {
      if (S.st.snapshots.some(function (s) { return s.date === el.dataset.date; })) startEntry(el.dataset.date);
      return;
    }
    if (act === 'set-baseline') {
      if (confirm('把这一期设为收益起点？\n\n之前的涨跌不再计入收益，历史记录仍保留。适合初期数据还在调整的时候。')) {
        S.st.baseline = el.dataset.id;
        addLog('设置收益起点 ' + (S.st.snapshots.filter(function (x) { return x.id === el.dataset.id; })[0] || {}).date);
        save(); render(); toast('已设为收益起点');
      }
      return;
    }
    if (act === 'clear-baseline') {
      S.st.baseline = null;
      addLog('取消收益起点');
      save(); render(); toast('已恢复为建账以来');
      return;
    }
    if (act === 'del-snapshot') {
      if (confirm('删除这一期记录？只影响这一期的市值数据。')) {
        S.st.snapshots = S.st.snapshots.filter(function (x) { return x.id !== el.dataset.id; });
        if (S.st.baseline === el.dataset.id) S.st.baseline = null;
        addLog('删除记录 ' + (el.dataset.date || ''));
        save(); S.reportId = null; setView('record'); toast('已删除');
      }
      return;
    }
    if (act === 'new-holding') { holdingSheet(null); return; }
    if (act === 'edit-holding') { holdingSheet(el.dataset.id); return; }
    if (act === 'save-holding') { saveHolding(el.dataset.id); return; }
    if (act === 'lookup-code') { lookupCode(); return; }
    if (act === 'del-holding') {
      var delH = S.st.holdings.filter(function (x) { return x.id === el.dataset.id; })[0];
      if (!delH) return;
      var lastSnap = sortedSnapshots().slice(-1)[0];
      var carry = lastSnap ? num(lastSnap.items[delH.id]) : 0;
      if (carry > 0) {
        alert('它最近一期还有市值 ' + money(carry, delH.ccy) + '。\n\n先在「记账」里把它记成 0，或记一笔「取出」，再来删除。否则这笔钱会凭空消失，收益会被算成亏损。');
        return;
      }
      if (confirm('删除这个持仓？历史记录会保留。')) {
        delH.archived = true;
        (S.st.rules || []).forEach(function (r) { if (r.holdingId === delH.id) r.active = false; });
        addLog('删除持仓 ' + delH.name);
        save(); closeSheet(); render(); toast('已删除');
      }
      return;
    }
    if (act === 'close-sheet') { closeSheet(); return; }
    if (act === 'new-flow') { flowSheet(null, el.dataset.hid || null); return; }
    if (act === 'edit-flow') { flowSheet(el.dataset.id, null); return; }
    if (act === 'flow-kind') {
      el.parentNode.querySelectorAll('button').forEach(function (b) { b.classList.remove('on'); });
      el.classList.add('on');
      return;
    }
    if (act === 'save-flow') {
      var hid = document.getElementById('fl-holding').value;
      var amt = num(document.getElementById('fl-amount').value);
      if (!(amt > 0)) { toast('填一下金额'); return; }
      var kindBtn = document.querySelector('[data-act="flow-kind"].on');
      var kind = kindBtn && kindBtn.dataset.kind === 'out' ? 'out' : 'in';
      var fid = el.dataset.id;
      var price = num(document.getElementById('fl-price').value);
      var h = S.st.holdings.filter(function (x) { return x.id === hid; })[0];
      var qty = 0;
      if (h && hasUnitsType(h) && price > 0) {
        qty = Math.round(amt / price * 100) / 100;
        if (kind === 'out') qty = -qty;
      }
      var fdate = document.getElementById('fl-date').value || todayISO();
      var mvWrap = document.getElementById('fl-mv-wrap');
      var mvRaw = (mvWrap && mvWrap.style.display !== 'none') ? document.getElementById('fl-mv').value : '';
      var flow;
      if (fid) {
        flow = S.st.flows.filter(function (x) { return x.id === fid; })[0];
        if (flow) {
          revertFlowQty(flow);
          flow.holdingId = hid; flow.amount = amt; flow.kind = kind;
          flow.date = fdate;
          flow.note = document.getElementById('fl-note').value.trim();
          flow.price = price || null; flow.qty = qty || null;
          if (qty && h) h.units = Math.round(((h.units || 0) + qty) * 100) / 100;
          addLog('修改流水 ' + flow.date + ' ' + (kind === 'in' ? '投入' : '取出') + ' ¥' + fmtNum(amt));
        }
      } else {
        flow = {
          id: uid(), date: fdate, holdingId: hid, amount: amt, kind: kind,
          price: price || null, qty: qty || null,
          note: document.getElementById('fl-note').value.trim(), createdAt: nowISO()
        };
        S.st.flows.push(flow);
        if (qty && h) h.units = Math.round(((h.units || 0) + qty) * 100) / 100;
        addLog('新增流水 ' + (kind === 'in' ? '投入' : '取出') + ' ¥' + fmtNum(amt));
      }
      save(); closeSheet(); render();
      var manual = (mvRaw === '' ? null : num(mvRaw));
      applyFlowSnapshot(h, flow, manual).then(function (r) {
        if (r && r.changed) { save(); render(); }
        if (r && r.failed) toast(r.msg);
      });
      return;
    }
    if (act === 'del-flow') {
      if (confirm('删除这笔流水？')) {
        var target = S.st.flows.filter(function (x) { return x.id === el.dataset.id; })[0];
        revertFlowQty(target);
        if (target && target.auto) { S.st.skipped = S.st.skipped || []; S.st.skipped.push(target.id); }
        S.st.flows = S.st.flows.filter(function (x) { return x.id !== el.dataset.id; });
        if (target) {
          var snapAt = S.st.snapshots.filter(function (s) { return s.date === target.date; })[0];
          if (snapAt && snapAt.fromFlow) {
            var still = S.st.flows.some(function (x) { return x.date === target.date; });
            if (!still) S.st.snapshots = S.st.snapshots.filter(function (s) { return s.id !== snapAt.id; });
          }
        }
        addLog('删除流水 ' + (target ? target.date : ''));
        save(); closeSheet(); render();
      }
      return;
    }
    if (act === 'new-month') { monthSheet(todayISO().slice(0, 7)); return; }
    if (act === 'edit-month') { monthSheet(el.dataset.month); return; }
    if (act === 'save-month') {
      var ym = document.getElementById('cf-month').value;
      if (!/^\d{4}-\d{2}$/.test(ym)) { toast('选一下月份'); return; }
      var inc = num(document.getElementById('cf-income').value);
      var exp = num(document.getElementById('cf-expense').value);
      if (!(inc > 0) && !(exp > 0)) { toast('至少填一个数'); return; }
      var note = document.getElementById('cf-note').value.trim();
      var rec = S.st.cashflow.months.filter(function (x) { return x.month === ym; })[0];
      if (rec) { rec.income = inc; rec.expense = exp; rec.note = note; rec.updatedAt = nowISO(); }
      else S.st.cashflow.months.push({ month: ym, income: inc, expense: exp, note: note, updatedAt: nowISO() });
      addLog('记收支 ' + ym);
      save(); closeSheet(); toast('已保存'); render();
      return;
    }
    if (act === 'del-month') {
      if (confirm('删除这个月的收支记录？')) {
        S.st.cashflow.months = S.st.cashflow.months.filter(function (x) { return x.month !== el.dataset.month; });
        addLog('删除收支 ' + el.dataset.month);
        save(); closeSheet(); render(); toast('已删除');
      }
      return;
    }
    if (act === 'new-big') { bigSheet(null); return; }
    if (act === 'edit-big') { bigSheet(el.dataset.id); return; }
    if (act === 'save-big') {
      var bdate = document.getElementById('bg-date').value || todayISO();
      var bamt = num(document.getElementById('bg-amount').value);
      var bcat = document.getElementById('bg-cat').value;
      if (!(bamt > 0)) { toast('填一下金额'); return; }
      if (bcat === '__new') { toast('先选一个分类'); return; }
      var bnote = document.getElementById('bg-note').value.trim();
      var bid = el.dataset.id;
      if (bid) {
        var bi = S.st.cashflow.items.filter(function (x) { return x.id === bid; })[0];
        if (bi) { bi.date = bdate; bi.amount = bamt; bi.categoryId = bcat; bi.note = bnote; }
      } else {
        S.st.cashflow.items.push({ id: uid(), date: bdate, amount: bamt, categoryId: bcat, note: bnote, createdAt: nowISO() });
      }
      addLog('记大项 ' + bdate + ' ¥' + fmtNum(bamt));
      save(); closeSheet(); toast('已保存'); render();
      return;
    }
    if (act === 'del-big') {
      if (confirm('删除这笔大项？')) {
        S.st.cashflow.items = S.st.cashflow.items.filter(function (x) { return x.id !== el.dataset.id; });
        addLog('删除大项');
        save(); closeSheet(); render(); toast('已删除');
      }
      return;
    }
    if (act === 'add-big-cat') {
      var nm = document.getElementById('bg-newcat-name').value.trim();
      if (!nm) { toast('填个分类名'); return; }
      if (S.st.cashCategories.some(function (c) { return c.name === nm; })) { toast('这个分类已经有了'); return; }
      var nc = { id: 'c_' + uid(), name: nm, color: CASH_COLORS[S.st.cashCategories.length % CASH_COLORS.length] };
      S.st.cashCategories.push(nc);
      save();
      var sel = document.getElementById('bg-cat');
      sel.innerHTML = S.st.cashCategories.map(function (c) {
        return '<option value="' + c.id + '">' + esc(c.name) + '</option>';
      }).join('') + '<option value="__new">＋ 新建分类…</option>';
      sel.value = nc.id;
      document.getElementById('bg-newcat').style.display = 'none';
      toast('已添加分类');
      return;
    }
    if (act === 'cash-cats') { cashCatsSheet(); return; }
    if (act === 'edit-cash-cat') { cashCatEditSheet(el.dataset.id); return; }
    if (act === 'add-cash-cat') {
      var cnm = document.getElementById('cc-name').value.trim();
      if (!cnm) { toast('填个分类名'); return; }
      if (S.st.cashCategories.some(function (c) { return c.name === cnm; })) { toast('这个分类已经有了'); return; }
      S.st.cashCategories.push({ id: 'c_' + uid(), name: cnm, color: CASH_COLORS[S.st.cashCategories.length % CASH_COLORS.length] });
      addLog('新增大项分类 ' + cnm);
      save(); closeSheet(); render(); cashCatsSheet();
      return;
    }
    if (act === 'save-cash-cat') {
      var cc = S.st.cashCategories.filter(function (x) { return x.id === el.dataset.id; })[0];
      if (cc) {
        var cnn = document.getElementById('ce-name').value.trim();
        if (!cnn) { toast('填个名字'); return; }
        cc.name = cnn;
        addLog('修改大项分类 ' + cnn);
        save(); closeSheet(); render();
      }
      return;
    }
    if (act === 'del-cash-cat') {
      var used = S.st.cashflow.items.filter(function (x) { return x.categoryId === el.dataset.id; }).length;
      if (used) { toast('有 ' + used + ' 笔大项在用这个分类，先改掉再用'); return; }
      if (S.st.cashCategories.length <= 1) { toast('至少留一个分类'); return; }
      if (confirm('删除这个分类？')) {
        S.st.cashCategories = S.st.cashCategories.filter(function (x) { return x.id !== el.dataset.id; });
        addLog('删除大项分类');
        save(); closeSheet(); render();
      }
      return;
    }
    if (act === 'code-sheet') { codeSheet(); return; }
    if (act === 'save-codes') { saveCodes(); return; }
    if (act === 'groups-sheet') { groupsSheet(); return; }
    if (act === 'edit-group') { editGroupSheet(el.dataset.id); return; }
    if (act === 'save-group') {
      var g = S.st.groups.filter(function (x) { return x.id === el.dataset.id; })[0];
      if (!g) return;
      var nm = document.getElementById('eg-name').value.trim();
      if (!nm) { toast('填个名字'); return; }
      g.name = nm;
      g.kind = document.getElementById('eg-kind').value;
      addLog('修改分组 ' + nm);
      save(); closeSheet(); render(); return;
    }
    if (act === 'del-group') {
      var gid = el.dataset.id;
      var used = S.st.holdings.some(function (h) { return !h.archived && h.groupId === gid; });
      if (used) { toast('这个分组下还有持仓，先把它们移走'); return; }
      if (confirm('删除这个分组？')) {
        S.st.groups = S.st.groups.filter(function (x) { return x.id !== gid; });
        addLog('删除分组');
        save(); closeSheet(); render();
      }
      return;
    }
    if (act === 'add-group') {
      var name = document.getElementById('g-name').value.trim();
      if (!name) { toast('填个名字'); return; }
      if (S.st.groups.length >= 12) { toast('分组太多了'); return; }
      S.st.groups.push({ id: 'g_' + uid(), name: name, kind: 'other', color: GROUP_COLORS[S.st.groups.length % GROUP_COLORS.length] });
      addLog('新增分组 ' + name);
      save(); closeSheet(); render(); return;
    }
    if (act === 'import-sheet') { importSheet(); return; }
    if (act === 'do-import') { doImport(); return; }
    if (act === 'open-report') { S.reportId = el.dataset.id; setView('report'); return; }
    if (act === 'export') { exportSheet(); return; }
    if (act === 'export-enc') { exportEncrypted(); return; }
    if (act === 'export-plain') { exportPlain(); return; }
    if (act === 'do-decrypt') { doDecrypt(); return; }
    if (act === 'import') { document.getElementById('file-import').click(); return; }
    if (act === 'sample') { loadSample(); return; }
    if (act === 'reset') {
      if (confirm('清空全部数据？建议先导出备份。')) {
        localStorage.removeItem(LS_KEY);
        S.st = seedState(); S.view = 'overview'; save(); render();
      }
      return;
    }
  }

  // ---------------------------------------------------------------- 加密备份
  var ENC_FMT = 'jiadi-enc';
  var ENC_ITER = 250000;

  function canEncrypt() {
    return !!(window.crypto && window.crypto.subtle && window.crypto.getRandomValues);
  }

  function b64(buf) {
    var bytes = new Uint8Array(buf), bin = '', chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }
  function ub64(s) {
    var bin = atob(s), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function deriveKey(pass, salt, iter) {
    var enc = new TextEncoder();
    return crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey'])
      .then(function (km) {
        return crypto.subtle.deriveKey(
          { name: 'PBKDF2', salt: salt, iterations: iter || ENC_ITER, hash: 'SHA-256' },
          km, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
        );
      });
  }

  function encryptBackup(obj, pass) {
    if (!canEncrypt()) return Promise.reject(new Error('no-crypto'));
    var salt = crypto.getRandomValues(new Uint8Array(16));
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var data = new TextEncoder().encode(JSON.stringify(obj));
    return deriveKey(pass, salt).then(function (key) {
      return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, data);
    }).then(function (ct) {
      return {
        fmt: ENC_FMT, v: 1, alg: 'AES-GCM-256', kdf: 'PBKDF2-SHA256',
        iter: ENC_ITER, salt: b64(salt), iv: b64(iv), data: b64(ct),
        createdAt: nowISO()
      };
    });
  }

  function decryptBackup(env, pass) {
    if (!canEncrypt()) return Promise.reject(new Error('no-crypto'));
    if (!env || env.fmt !== ENC_FMT) return Promise.reject(new Error('bad-format'));
    var salt = ub64(env.salt), iv = ub64(env.iv);
    return deriveKey(pass, salt, env.iter).then(function (key) {
      return crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv }, key, ub64(env.data));
    }).then(function (pt) {
      return JSON.parse(new TextDecoder().decode(pt));
    });
  }

  function downloadText(text, name, mime) {
    var blob = new Blob([text], { type: mime || 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1500);
  }

  function markBackup(kind) {
    S.st.settings.lastBackup = nowISO();
    addLog('导出' + kind + '备份');
    save();
    render();
  }

  function exportSheet() {
    openSheet(
      '<h3>导出备份</h3>' +
      '<p class="small muted" style="margin:-6px 0 12px">数据只在这台手机上。加个密码，文件就算发给别人、存进网盘也打不开。</p>' +
      '<div class="field"><label>备份密码（至少 6 位）</label>' +
        '<input id="bk-pass" type="password" autocomplete="new-password" placeholder="想一个只有你记得的"></div>' +
      '<div class="field"><label>再输一次</label>' +
        '<input id="bk-pass2" type="password" autocomplete="new-password"></div>' +
      '<button class="primary" data-act="export-enc">加密导出</button>' +
      '<div style="height:10px"></div>' +
      '<button class="ghost" style="width:100%" data-act="export-plain">不加密导出（不推荐）</button>' +
      '<p class="footnote">密码不上传、不保存。忘了就再也打不开这个文件。</p>'
    );
  }

  function exportEncrypted() {
    var pass = document.getElementById('bk-pass').value;
    var pass2 = document.getElementById('bk-pass2').value;
    if (!canEncrypt()) { toast('加密需要 https 环境'); return; }
    if (pass.length < 6) { toast('密码至少 6 位'); return; }
    if (pass !== pass2) { toast('两次输入不一致'); return; }
    toast('加密中…');
    encryptBackup(S.st, pass).then(function (env) {
      downloadText(JSON.stringify(env), 'jiadi-backup-' + todayISO() + '.enc.json');
      closeSheet();
      markBackup('加密');
      toast('已导出加密备份，密码别丢');
    }).catch(function () { toast('加密失败，请重试'); });
  }

  function exportPlain() {
    downloadText(JSON.stringify(S.st, null, 2), 'jiadi-backup-' + todayISO() + '.json');
    closeSheet();
    markBackup('');
    toast('已导出到「文件」App');
  }

  function decryptSheet(env) {
    S.pendingEnv = env;
    openSheet(
      '<h3>加密备份</h3>' +
      '<p class="small muted" style="margin:-6px 0 12px">这个文件用密码加密过，输入当时设置的密码。</p>' +
      '<div class="field"><label>备份密码</label><input id="dc-pass" type="password" autocomplete="current-password"></div>' +
      '<button class="primary" data-act="do-decrypt">解密并恢复</button>' +
      '<p class="footnote">备份创建于 ' + esc(String(env.createdAt || '').slice(0, 10)) + ' · 只在本机解密</p>'
    );
  }

  function doDecrypt() {
    var pass = document.getElementById('dc-pass').value;
    if (!pass) { toast('输入密码'); return; }
    toast('解密中…');
    decryptBackup(S.pendingEnv, pass).then(function (obj) {
      if (!obj || !Array.isArray(obj.holdings)) throw new Error('bad');
      if (!confirm('解密成功。用这个备份覆盖当前数据？')) return;
      S.st = normalize(obj);
      S.pendingEnv = null;
      addLog('从加密备份恢复');
      S.view = 'overview';
      save(); closeSheet(); render();
      toast('已恢复');
    }).catch(function () { toast('密码不对，或文件损坏'); });
  }

  function importFile(file) {
    var reader = new FileReader();
    reader.onload = function () {
      var o;
      try { o = JSON.parse(reader.result); } catch (e) { toast('不是有效的备份文件'); return; }
      if (o && o.fmt === ENC_FMT) { decryptSheet(o); return; }
      if (!o || !Array.isArray(o.holdings)) { toast('不是有效的备份文件'); return; }
      if (!confirm('用备份覆盖当前数据？当前数据会丢失。')) return;
      S.st = normalize(o);
      addLog('从备份恢复');
      S.view = 'overview';
      save(); render();
      toast('已恢复');
    };
    reader.readAsText(file);
  }

  // ---------------------------------------------------------------- 示例

  // 演示数据：覆盖基金 / A 股 / 港股 / 美股 / 黄金 / 现金
  function demoV3State() {
    var st = {
      v: 2, baseline: null, settings: { fx: { USD: 7.15, HKD: 0.92 } },
      groups: [
        { id: 'g_cn_eq', name: '国内权益', kind: 'equity', color: '#3B82F6' },
        { id: 'g_cn_bond', name: '国内债券', kind: 'bond', color: '#22C1B4' },
        { id: 'g_os_eq', name: '海外权益', kind: 'equity', color: '#8B5CF6' },
        { id: 'g_os_bond', name: '海外债券', kind: 'bond', color: '#60C8E8' },
        { id: 'g_gold', name: '黄金', kind: 'gold', color: '#F2B33D' },
        { id: 'g_cash', name: '现金', kind: 'cash', color: '#A7B5B1' }
      ],
      accounts: [
        { id: 'a1', name: '招商银行', color: '#C8102E' },
        { id: 'a2', name: '支付宝', color: '#1677FF' },
        { id: 'a3', name: '富途牛牛', color: '#F5A623' },
        { id: 'a4', name: '京东金融', color: '#E1251B' },
        { id: 'a5', name: '汇丰投资', color: '#DB0011' }
      ],
      holdings: [
        { id: 'h1', name: '沪深300指数增强A', type: 'fund', code: '110020', accountId: 'a1', groupId: 'g_cn_eq', ccy: 'CNY', cost: 48000, costDate: '2024-03-05', archived: false },
        { id: 'h2', name: '招商产业债券A', type: 'fund', code: '217022', accountId: 'a1', groupId: 'g_cn_bond', ccy: 'CNY', cost: 60000, costDate: '2023-06-12', archived: false },
        { id: 'h3', name: '易方达蓝筹精选', type: 'fund', code: '005827', accountId: 'a2', groupId: 'g_cn_eq', ccy: 'CNY', cost: 30000, costDate: '2024-01-15', archived: false },
        { id: 'h4', name: '余额宝', type: 'cash', code: '', accountId: 'a2', groupId: 'g_cash', ccy: 'CNY', cost: 20000, costDate: '2023-01-01', archived: false },
        { id: 'h5', name: '贵州茅台', type: 'stock', code: '600519', accountId: 'a1', groupId: 'g_cn_eq', ccy: 'CNY', cost: 120000, costDate: '2024-02-01', archived: false, units: 100, price: 1545.46 },
        { id: 'h6', name: '腾讯控股', type: 'hk', code: '00700', accountId: 'a3', groupId: 'g_os_eq', ccy: 'HKD', cost: 52000, costDate: '2024-04-01', archived: false, units: 200, price: 351.6 },
        { id: 'h7', name: 'QQQ 纳指100ETF', type: 'us', code: 'QQQ', accountId: 'a3', groupId: 'g_os_eq', ccy: 'USD', cost: 12000, costDate: '2024-05-01', archived: false, units: 40, price: 640.57 },
        { id: 'h8', name: '积存金', type: 'gold', code: '', accountId: 'a4', groupId: 'g_gold', ccy: 'CNY', cost: 8500, costDate: '2024-06-01', archived: false, units: 12.5, price: 796.85 },
        { id: 'h9', name: '环球股票基金', type: 'fund', code: '', accountId: 'a5', groupId: 'g_os_eq', ccy: 'CNY', cost: 50000, costDate: '2023-11-20', archived: false },
        { id: 'h10', name: '香港储蓄险', type: 'insurance', code: '', accountId: 'a5', groupId: 'g_ins', ccy: 'USD', cost: 30000, costDate: '2024-01-15', archived: false }
      ],
      rules: [
        { id: 'r1', holdingId: 'h1', amount: 500, freq: 'weekly', day: 3, start: '2026-01-05', active: true },
        { id: 'r2', holdingId: 'h3', amount: 300, freq: 'daily', day: 0, start: '2026-10-01', active: true }
      ],
      flows: [], skipped: [],
      cashflow: {
        months: [
          { month: '2026-10', income: 58000, expense: 32000, note: '' },
          { month: '2026-11', income: 58000, expense: 35000, note: '' },
          { month: '2026-12', income: 60000, expense: 30000, note: '年终奖预发' }
        ],
        items: [
          { id: 'b1', date: '2026-11-08', amount: 18000, categoryId: 'c_home', note: '换空调' },
          { id: 'b2', date: '2026-10-20', amount: 12000, categoryId: 'c_travel', note: '三亚' },
          { id: 'b3', date: '2026-12-05', amount: 8000, categoryId: 'c_gift', note: '婚礼礼金' }
        ]
      },
      log: [{ t: nowISO(), text: '载入 v3 演示数据' }],
      snapshots: [
        { id: 's1', date: '2026-06-30', items: { h1: 52000, h2: 61500, h3: 31500, h4: 20300, h5: 150000, h6: 68000, h7: 24000, h8: 9750, h9: 54000, h10: 30000 }, prices: { h5: { price: 1500 }, h6: { price: 340 }, h7: { price: 600 }, h8: { price: 780 } }, nav: {} },
        { id: 's2', date: '2026-09-30', items: { h1: 55000, h2: 62000, h3: 30000, h4: 20400, h5: 154546, h6: 70320, h7: 25622.8, h8: 9960.6, h9: 56000, h10: 30000 }, prices: { h5: { price: 1545.46 }, h6: { price: 351.6 }, h7: { price: 640.57 }, h8: { price: 796.85 } }, nav: {} }
      ]
    };
    return normalize(st);
  }

  function sampleState() {
    var st = seedState();
    var acc = {}; st.accounts.forEach(function (a) { acc[a.name] = a.id; });

    var specs = [
      ['沪深300指数增强A', '招商银行', 'g_cn_eq', 'CNY', 48000, '2024-03-05', 2000, 0.0082, '110020'],
      ['招商产业债券A', '招商银行', 'g_cn_bond', 'CNY', 60000, '2023-06-12', 0, 0.0031, '217022'],
      ['易方达蓝筹精选', '支付宝', 'g_cn_eq', 'CNY', 30000, '2024-01-15', 1000, 0.0045, '005827'],
      ['余额宝', '支付宝', 'g_cash', 'CNY', 20000, '2023-01-01', 0, 0.0014, ''],
      ['理财通 · 货币基金', '微信', 'g_cash', 'CNY', 8000, '2023-08-01', 0, 0.0013, ''],
      ['黄金ETF联接A', '京东金融', 'g_gold', 'CNY', 15000, '2024-05-10', 0, 0.0155, '000217'],
      ['AAPL 苹果', '富途牛牛', 'g_os_eq', 'USD', 12000, '2024-02-20', 0, 0.0118, ''],
      ['QQQ 纳指100ETF', '富途牛牛', 'g_os_eq', 'USD', 8000, '2024-06-03', 200, 0.0095, ''],
      ['环球股票基金', '汇丰投资', 'g_os_eq', 'HKD', 50000, '2023-11-20', 0, 0.0062, ''],
      ['十年国债ETF', '东方财富', 'g_cn_bond', 'CNY', 25000, '2024-09-02', 0, 0.0028, '']
    ];

    var holdings = specs.map(function (sp) {
      var h = {
        id: uid(), name: sp[0], accountId: acc[sp[1]], groupId: sp[2], ccy: sp[3],
        cost: sp[4], costDate: sp[5], code: sp[8] || '', dividend: 'cash',
        archived: false, createdAt: nowISO()
      };
      h._monthly = sp[7]; h._contrib = sp[6];
      st.holdings.push(h);
      return h;
    });

    holdings.forEach(function (h, i) {
      if (!(h._contrib > 0)) return;
      st.rules.push({
        id: uid(), holdingId: h.id, amount: h._contrib,
        day: [5, 10, 15][i % 3], start: '2026-01-' + pad([5, 10, 15][i % 3]), active: true
      });
    });

    var snapDates = { '03': '2026-03-31', '06': '2026-06-30', '09': '2026-09-30' };
    var mv = {};
    holdings.forEach(function (h) { mv[h.id] = h.cost * 1.12; });

    for (var m = 1; m <= 9; m++) {
      holdings.forEach(function (h) {
        mv[h.id] = mv[h.id] * (1 + h._monthly) + (h._contrib || 0);
      });
      var key = pad(m);
      if (snapDates[key]) {
        var items = {};
        holdings.forEach(function (h) { items[h.id] = Math.round(mv[h.id]); });
        st.snapshots.push({ id: uid(), date: snapDates[key], items: items, nav: {}, createdAt: nowISO() });
      }
    }

    var TYPE_MAP = { '余额宝': 'cash', '理财通 · 货币基金': 'cash', 'AAPL 苹果': 'us', 'QQQ 纳指100ETF': 'us', '黄金ETF联接A': 'gold' };
    holdings.forEach(function (h) {
      h.type = TYPE_MAP[h.name] || 'fund';
      if (h.type === 'us') h.code = h.name.indexOf('AAPL') === 0 ? 'AAPL' : 'QQQ';
    });
    holdings.forEach(function (h) { delete h._monthly; delete h._contrib; });
    st.settings.lastBackup = null;
    st.log.unshift({ t: nowISO(), text: '载入示例数据' });
    return normalize(st);
  }

  function loadSample() {
    if (!confirm('载入示例数据会覆盖当前内容，继续？')) return;
    S.st = sampleState();
    S.view = 'overview';
    save(); render();
    toast('示例数据已载入');
  }

  // ---------------------------------------------------------------- 启动
  function bind() {
    document.addEventListener('click', onClick);
    document.addEventListener('input', function (e) {
      if (e.target.matches && e.target.matches('input[data-hid], input[data-units], input[data-price]')) updateEntrySum();
      if (e.target.matches && e.target.matches('input[data-fx]')) {
        S.st.settings.fx[e.target.dataset.fx] = num(e.target.value) || 1;
        save();
      }
    });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden && !S.privacy) {
        S.privacy = true;
        if (S.view === 'entry' && S.draft) {
          document.querySelectorAll('input[data-hid]').forEach(function (inp) { S.draft.values[inp.dataset.hid] = num(inp.value); });
          document.querySelectorAll('input[data-units]').forEach(function (inp) { S.draft.units[inp.dataset.units] = num(inp.value) || null; });
          document.querySelectorAll('input[data-price]').forEach(function (inp) { S.draft.prices[inp.dataset.price] = num(inp.value) || null; });
        }
        render();
      }
    });
    document.addEventListener('change', function (e) {
      if (e.target.id === 'file-import' && e.target.files && e.target.files[0]) {
        importFile(e.target.files[0]);
        e.target.value = '';
      }
      if (e.target.id === 'f-type') syncHoldingType(true);
      if (e.target.id === 'bg-cat') {
        var nw = document.getElementById('bg-newcat');
        if (nw) nw.style.display = e.target.value === '__new' ? '' : 'none';
      }
      if (e.target.hasAttribute && e.target.hasAttribute('data-threshold')) {
        S.st.settings.bigThreshold = num(e.target.value) || 5000;
        save();
      }
      if (e.target.id === 'fl-account') { fillFlowHoldings(e.target.value, null); syncFlowPrice(true); syncFlowSnapshotField(); }
      if (e.target.id === 'fl-holding') { syncFlowPrice(true); syncFlowSnapshotField(); }
      if (e.target.id === 'fl-date') syncFlowSnapshotField();
      if (e.target.id === 'cf-month-select') { S.cfMonth = e.target.value; render(); }
      if (e.target.id === 'f-rule-freq') {
        var v = e.target.value;
        var field = document.getElementById('f-rule-when-field');
        var dEl = document.getElementById('f-rule-day');
        var wEl = document.getElementById('f-rule-wd');
        var lab = document.getElementById('f-rule-when');
        var hint = document.getElementById('f-rule-daily-hint');
        if (field) field.style.display = v === 'daily' ? 'none' : '';
        var af = document.getElementById('f-rule-amount-field');
        if (af) af.style.gridColumn = v === 'daily' ? '1 / -1' : '';
        if (dEl) dEl.style.display = v === 'monthly' ? '' : 'none';
        if (wEl) wEl.style.display = (v === 'weekly' || v === 'biweekly') ? '' : 'none';
        if (lab) lab.textContent = v === 'monthly' ? '每月几号' : '星期几';
        if (hint) hint.style.display = v === 'daily' ? '' : 'none';
      }
    });
  }

  function registerSW() {
    if (!('serviceWorker' in navigator) || !navigator.serviceWorker) return;
    if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;
    navigator.serviceWorker.register('sw.js').catch(function () {});
  }

  function boot() {
    var st = load();
    if (!st && /(\?|&)demo=v3/.test(location.search)) st = demoV3State();
    else if (!st && /(\?|&)demo=1/.test(location.search)) st = sampleState();
    S.st = st || seedState();
    // 只有确认本地根本没有数据时才写入初始状态，避免覆盖读不出来的旧账本
    if (!st && !S.loadError) {
      var anyKey = false;
      try { anyKey = !!(localStorage.getItem(LS_KEY) || localStorage.getItem(OLD_KEY)); } catch (e) {}
      if (!anyKey) save();
    }
    materializeRules();
    var vm = /[?&]view=(overview|record|assets|more|flows|log)/.exec(location.search);
    if (vm) S.view = vm[1];
    bind();
    render();
    registerSW();
    if (navigator.storage && navigator.storage.persist) {
      navigator.storage.persist().catch(function () {});
    }
    if (S.loadError) {
      setTimeout(function () {
        alert('本地账本读取失败。原始数据没有被覆盖，已另存一份备份。\n\n请先不要录入新数据，把这条消息告诉开发者处理。');
      }, 400);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  window.__jiadi = {
    state: function () { return S.st; },
    analyze: analyze,
    parseImport: parseImport,
    sample: sampleState,
    enc: { encrypt: encryptBackup, decrypt: decryptBackup }
  };
})();
