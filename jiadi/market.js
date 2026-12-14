/*!
 * 家底 · 行情引擎
 * - A 股 / 港股 / 美股：腾讯行情报价 + 不复权日 K
 * - 黄金：国际金价 × 美元兑人民币 ÷ 31.1035 = 元/克（卖出价近似）
 * 全部纯前端、无 key、CORS 开放；取不到就回退手填，不阻断记账。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Market = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var OZ_TO_G = 31.1035;
  var CACHE_MS = 10 * 60 * 1000;

  // ---------------------------------------------------------------- 代码
  function pad5(code) {
    var s = String(code || '').trim();
    if (!/^\d{1,5}$/.test(s)) return s;
    return ('00000' + s).slice(-5);
  }

  function normalizeCode(type, raw) {
    var s = String(raw == null ? '' : raw).trim();
    if (type === 'us') return s.toUpperCase().replace(/\s+/g, '');
    if (type === 'hk') return pad5(s.replace(/\D/g, ''));
    if (type === 'gold' || type === 'cash' || type === 'other') return '';
    return s.replace(/\D/g, '').slice(0, 6);
  }

  function validateCode(type, raw) {
    var s = normalizeCode(type, raw);
    if (type === 'fund' || type === 'stock') return /^\d{6}$/.test(s);
    if (type === 'hk') return /^\d{5}$/.test(s);
    if (type === 'us') return /^[A-Z]{1,6}(\.[A-Z]{1,2})?$/.test(s);
    return true;
  }

  /** A 股前缀 -> 交易所 */
  function stockMarket(code) {
    var c = String(code);
    if (/^(60|68|9)/.test(c)) return 'sh';
    if (/^(00|30|20)/.test(c)) return 'sz';
    if (/^(8|4|92)/.test(c)) return 'bj';
    return 'sh';
  }

  /** 报价用的代码（美股先不带后缀，拿到报价后再补） */
  function quoteSymbol(type, code) {
    if (type === 'stock') return stockMarket(code) + code;
    if (type === 'hk') return 'hk' + pad5(code);
    if (type === 'us') return 'us' + normalizeCode('us', code);
    return '';
  }

  // ---------------------------------------------------------------- 解析
  /** 腾讯报价：v_sh600519="1~贵州茅台~600519~1545.46~..." */
  function parseQuote(text, type) {
    if (!text) return null;
    var m = /="([^"]*)"/.exec(text);
    if (!m) return null;
    var f = m[1].split('~');
    if (f.length < 4) return null;
    var price = parseFloat(f[3]);
    if (!isFinite(price)) return null;
    return {
      name: f[1] || '',
      code: f[2] || '',
      price: price,
      prevClose: parseFloat(f[4]) || null,
      symbol: type === 'us' ? ('us' + (f[2] || '')) : ''
    };
  }

  /** 日 K：{data:{sh600519:{day:[[date,open,close,high,low,vol],...]}}} */
  function parseKline(json, symbol) {
    var node = json && json.data && json.data[symbol];
    if (!node) {
      // 美股带后缀时，key 可能与请求一致；再兜底扫一遍
      var keys = json && json.data ? Object.keys(json.data) : [];
      for (var i = 0; i < keys.length; i++) {
        if (json.data[keys[i]] && (json.data[keys[i]].day || json.data[keys[i]].qfqday)) { node = json.data[keys[i]]; break; }
      }
    }
    if (!node) return [];
    var rows = node.day || node.qfqday || [];
    return rows.map(function (r) {
      return { date: String(r[0]), close: parseFloat(r[2]) };
    }).filter(function (r) { return /^\d{4}-\d{2}-\d{2}$/.test(r.date) && isFinite(r.close); })
      .sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  }

  function closeOn(rows, date) {
    var found = null;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].date <= date) found = rows[i]; else break;
    }
    return found;
  }

  // ---------------------------------------------------------------- 网络
  function timeout(ms) {
    if (typeof AbortController === 'undefined') return { signal: null, clear: function () {} };
    var ctl = new AbortController();
    var t = setTimeout(function () { ctl.abort(); }, ms);
    return { signal: ctl.signal, clear: function () { clearTimeout(t); } };
  }

  function fetchText(url, fetchImpl) {
    var f = fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
    if (!f) return Promise.reject(new Error('no-fetch'));
    var t = timeout(6000);
    return f(url, { signal: t.signal, cache: 'no-store' }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.arrayBuffer();
    }).then(function (buf) {
      t.clear();
      try { return new TextDecoder('gbk').decode(buf); }
      catch (e) { return new TextDecoder('utf-8').decode(buf); }
    }, function (e) { t.clear(); throw e; });
  }

  function fetchJson(url, fetchImpl) {
    var f = fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
    if (!f) return Promise.reject(new Error('no-fetch'));
    var t = timeout(6000);
    return f(url, { signal: t.signal, cache: 'no-store' }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }).then(function (j) { t.clear(); return j; }, function (e) { t.clear(); throw e; });
  }

  var quoteCache = {};
  function quote(type, code, fetchImpl) {
    var sym = quoteSymbol(type, code);
    if (!sym) return Promise.reject(new Error('no-symbol'));
    var now = Date.now();
    if (quoteCache[sym] && now - quoteCache[sym].at < CACHE_MS) return Promise.resolve(quoteCache[sym].data);
    return fetchText('https://qt.gtimg.cn/q=' + sym, fetchImpl).then(function (text) {
      var q = parseQuote(text, type);
      if (!q) throw new Error('no-quote');
      quoteCache[sym] = { at: now, data: q };
      return q;
    });
  }

  var klineCache = {};
  function kline(symbol, fetchImpl) {
    var now = Date.now();
    if (klineCache[symbol] && now - klineCache[symbol].at < CACHE_MS) return Promise.resolve(klineCache[symbol].rows);
    var url = 'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=' + encodeURIComponent(symbol) + ',day,,,320,';
    return fetchJson(url, fetchImpl).then(function (json) {
      var rows = parseKline(json, symbol);
      klineCache[symbol] = { at: now, rows: rows };
      return rows;
    });
  }

  /** 指定日期的收盘价（当天或之前最近交易日） */
  function closePrice(type, code, date, fetchImpl) {
    if (type === 'us') {
      return quote('us', code, fetchImpl).then(function (q) {
        var sym = q.symbol || ('us' + normalizeCode('us', code));
        return kline(sym, fetchImpl).then(function (rows) {
          var hit = closeOn(rows, date);
          return { price: hit ? hit.close : q.price, date: hit ? hit.date : 'latest', name: q.name };
        }, function () {
          return { price: q.price, date: 'latest', name: q.name };
        });
      });
    }
    var sym = quoteSymbol(type, code);
    return kline(sym, fetchImpl).then(function (rows) {
      var hit = closeOn(rows, date);
      if (!hit) throw new Error('no-kline');
      return { price: hit.close, date: hit.date };
    }).catch(function () {
      // 日 K 取不到（网络拦截 / 接口变动）就退回实时报价
      return quote(type, code, fetchImpl).then(function (q) {
        return { price: q.price, date: 'latest', name: q.name };
      });
    });
  }

  // ---------------------------------------------------------------- 黄金
  function goldPrice(fetchImpl, fallbackFx) {
    var cached = null;
    try {
      var raw = localStorage.getItem('jiadi.gold');
      if (raw) cached = JSON.parse(raw);
    } catch (e) {}
    if (cached && Date.now() - cached.at < CACHE_MS) return Promise.resolve(cached);

    var gold = fetchJson('https://api.gold-api.com/price/XAU', fetchImpl).then(function (j) {
      return parseFloat(j.price);
    }, function () {
      return fetchText('https://qt.gtimg.cn/q=hf_XAU', fetchImpl).then(function (t) {
        var m = /="([^"]*)"/.exec(t);
        if (!m) throw new Error('no-gold');
        var f = m[1].split('~');
        var p = parseFloat(f[3]);
        if (!isFinite(p)) throw new Error('no-gold');
        return p;
      });
    });

    return gold.then(function (usdPerOz) {
      return fetchJson('https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json', fetchImpl).then(function (j) {
        var fx = j && j.usd && j.usd.cny;
        if (!(fx > 0)) throw new Error('no-fx');
        return { fx: fx, fallback: false };
      }).catch(function () {
        return fetchJson('https://open.er-api.com/v6/latest/USD', fetchImpl).then(function (j) {
          var fx = j && j.rates && j.rates.CNY;
          if (!(fx > 0)) throw new Error('no-fx');
          return { fx: fx, fallback: false };
        });
      }).catch(function () {
        if (fallbackFx > 0) return { fx: fallbackFx, fallback: true };
        if (cached && cached.usdCny > 0) return { fx: cached.usdCny, fallback: true };
        throw new Error('no-fx');
      }).then(function (r) {
        var out = {
          cnyPerGram: Math.round(usdPerOz * r.fx / OZ_TO_G * 100) / 100,
          usdPerOz: usdPerOz,
          usdCny: r.fx,
          source: r.fallback ? '国际金价 × 设置汇率' : '国际金价折算',
          at: Date.now()
        };
        try { localStorage.setItem('jiadi.gold', JSON.stringify(out)); } catch (e) {}
        return out;
      });
    });
  }

  return {
    OZ_TO_G: OZ_TO_G,
    pad5: pad5,
    normalizeCode: normalizeCode,
    validateCode: validateCode,
    stockMarket: stockMarket,
    quoteSymbol: quoteSymbol,
    parseQuote: parseQuote,
    parseKline: parseKline,
    closeOn: closeOn,
    quote: quote,
    kline: kline,
    closePrice: closePrice,
    goldPrice: goldPrice
  };
});
