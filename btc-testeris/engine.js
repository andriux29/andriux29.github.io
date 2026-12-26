// BTC strategijų ir istorinio patikrinimo variklis. Naudojamas ir naršyklėje, ir Node.
(function (root) {
  'use strict';

  function ema(src, n) {
    const out = new Float64Array(src.length), k = 2 / (n + 1);
    let v = src[0];
    for (let i = 0; i < src.length; i++) { v = i ? src[i] * k + v * (1 - k) : src[0]; out[i] = v; }
    return out;
  }
  function sma(src, n) {
    const out = new Float64Array(src.length); let s = 0;
    for (let i = 0; i < src.length; i++) { s += src[i]; if (i >= n) s -= src[i - n]; out[i] = i >= n - 1 ? s / n : NaN; }
    return out;
  }
  function stdev(src, n, mean) {
    const out = new Float64Array(src.length);
    for (let i = 0; i < src.length; i++) {
      if (i < n - 1) { out[i] = NaN; continue; }
      let s = 0; for (let j = i - n + 1; j <= i; j++) { const d = src[j] - mean[i]; s += d * d; }
      out[i] = Math.sqrt(s / n);
    }
    return out;
  }
  function rsi(c, n) {
    const out = new Float64Array(c.length); let up = 0, dn = 0;
    out[0] = 50;
    for (let i = 1; i < c.length; i++) {
      const d = c[i] - c[i - 1], u = d > 0 ? d : 0, w = d < 0 ? -d : 0;
      if (i <= n) { up += u / n; dn += w / n; } else { up = (up * (n - 1) + u) / n; dn = (dn * (n - 1) + w) / n; }
      out[i] = i < n ? 50 : dn === 0 ? 100 : 100 - 100 / (1 + up / dn);
    }
    return out;
  }
  function atr(h, l, c, n) {
    const out = new Float64Array(c.length); let v = h[0] - l[0];
    for (let i = 0; i < c.length; i++) {
      const tr = i ? Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])) : h[i] - l[i];
      v = i < n ? (v * i + tr) / (i + 1) : (v * (n - 1) + tr) / n; out[i] = v;
    }
    return out;
  }
  function rollMax(a, n) { const o = new Float64Array(a.length); for (let i = 0; i < a.length; i++) { let m = -Infinity; for (let j = Math.max(0, i - n + 1); j <= i; j++) if (a[j] > m) m = a[j]; o[i] = m; } return o; }
  function rollMin(a, n) { const o = new Float64Array(a.length); for (let i = 0; i < a.length; i++) { let m = Infinity; for (let j = Math.max(0, i - n + 1); j <= i; j++) if (a[j] < m) m = a[j]; o[i] = m; } return o; }

  // Kainų masyvai iš [t,o,h,l,c,v]
  function series(rows) {
    const n = rows.length, t = new Float64Array(n), o = new Float64Array(n), h = new Float64Array(n), l = new Float64Array(n), c = new Float64Array(n), v = new Float64Array(n);
    for (let i = 0; i < n; i++) { const r = rows[i]; t[i] = r[0]; o[i] = r[1]; h[i] = r[2]; l[i] = r[3]; c[i] = r[4]; v[i] = r[5]; }
    return { t, o, h, l, c, v, n };
  }

  const STRATS = {
    ema: {
      name: 'Trendo sekimas', short: 'EMA susikirtimas',
      about: 'Perka, kai greitas slankusis vidurkis kerta lėtą iš apačios, ir parduoda atvirkščiai. Su trendo filtru prekiauja tik ilgojo trendo kryptimi.',
      params: [['fast', 'Greitas EMA', 9, 3, 50, 1], ['slow', 'Lėtas EMA', 21, 10, 200, 1]],
    },
    rsi: {
      name: 'Kritimo pirkimas', short: 'RSI atšokimas',
      about: 'Perka, kai RSI nukrenta žemiau ribos ir vėl pakyla (kaina perparduota), parduoda atvirkščiai. Su trendo filtru perka tik kylant ilgajam trendui.',
      params: [['len', 'RSI ilgis', 14, 2, 50, 1], ['lo', 'Pirkimo riba', 30, 5, 45, 1], ['hi', 'Pardavimo riba', 70, 55, 95, 1]],
    },
    don: {
      name: 'Proveržis', short: 'Donchian kanalas',
      about: 'Perka, kai kaina uždaroma virš aukščiausios per N žvakių kainos, parduoda, kai žemiau žemiausios. Gaudo staigius judesius.',
      params: [['len', 'Kanalo ilgis', 20, 5, 200, 1]],
    },
    bb: {
      name: 'Grįžimas į vidurį', short: 'Bollinger juostos',
      about: 'Perka, kai kaina grįžta į vidų po kritimo žemiau apatinės juostos, parduoda po šuolio virš viršutinės.',
      params: [['len', 'Juostų ilgis', 20, 5, 100, 1], ['k', 'Plotis (σ)', 2, 1, 4, 0.1]],
    },
  };

  // Signalai: +1 pirkti, -1 parduoti (žvakės uždarymo metu)
  function signals(S, strat, p) {
    const { c, h, l, n } = S, sig = new Int8Array(n);
    const trend = p.trendLen > 0 ? ema(c, p.trendLen) : null;
    const up = i => !trend || c[i] > trend[i], dn = i => !trend || c[i] < trend[i];
    if (strat === 'ema') {
      const f = ema(c, p.fast), s = ema(c, p.slow);
      for (let i = Math.max(p.slow, 2); i < n; i++) {
        if (f[i - 1] <= s[i - 1] && f[i] > s[i] && up(i)) sig[i] = 1;
        else if (f[i - 1] >= s[i - 1] && f[i] < s[i] && dn(i)) sig[i] = -1;
      }
    } else if (strat === 'rsi') {
      const r = rsi(c, p.len);
      for (let i = p.len + 1; i < n; i++) {
        if (r[i - 1] < p.lo && r[i] >= p.lo && up(i)) sig[i] = 1;
        else if (r[i - 1] > p.hi && r[i] <= p.hi && dn(i)) sig[i] = -1;
      }
    } else if (strat === 'don') {
      const hh = rollMax(h, p.len), ll = rollMin(l, p.len);
      for (let i = p.len + 1; i < n; i++) {
        if (c[i] > hh[i - 1] && c[i - 1] <= hh[i - 2] && up(i)) sig[i] = 1;
        else if (c[i] < ll[i - 1] && c[i - 1] >= ll[i - 2] && dn(i)) sig[i] = -1;
      }
    } else if (strat === 'bb') {
      const m = sma(c, p.len), sd = stdev(c, p.len, m);
      for (let i = p.len + 1; i < n; i++) {
        const lo0 = m[i - 1] - p.k * sd[i - 1], lo1 = m[i] - p.k * sd[i], hi0 = m[i - 1] + p.k * sd[i - 1], hi1 = m[i] + p.k * sd[i];
        if (c[i - 1] < lo0 && c[i] >= lo1 && up(i)) sig[i] = 1;
        else if (c[i - 1] > hi0 && c[i] <= hi1 && dn(i)) sig[i] = -1;
      }
    }
    return sig;
  }

  /* Istorinis patikrinimas.
     Įėjimas: kitos žvakės atidarymo kaina + praslydimas. Išėjimas: TP/SL žvakės viduje
     (jei abu toje pačioje žvakėje, laikoma, kad pirma suveikė SL), priešingas signalas
     arba laiko limitas. Mokestis imamas nuo pozicijos vertės įeinant ir išeinant. */
  function backtest(S, sig, p, from, to) {
    const { t, o, h, l, c } = S, A = atr(h, l, c, 14);
    from = Math.max(from || 0, 1); to = Math.min(to == null ? S.n : to, S.n);
    const fee = p.fee / 100, slip = p.slip / 100, lev = p.lev, size = p.size / 100;
    let eq = p.capital, peak = eq, maxDD = 0, pos = null, feesPaid = 0;
    const trades = [], curve = [];
    const dirOk = d => p.side === 'both' || (p.side === 'long' && d > 0) || (p.side === 'short' && d < 0);
    function close(i, price, why) {
      const d = pos.dir, gross = pos.qty * (price - pos.entry) * d;
      const f = pos.qty * price * fee; feesPaid += f;
      const pnl = gross - f - pos.feeIn;
      eq += gross - f;
      trades.push({ dir: d, i0: pos.i, i1: i, t0: t[pos.i], t1: t[i], entry: pos.entry, exit: price, pnl, pct: pnl / pos.margin * 100, why, eqAfter: eq });
      pos = null;
    }
    for (let i = from; i < to; i++) {
      // 1) Įėjimas pagal ankstesnės žvakės signalą
      if (!pos && sig[i - 1] && dirOk(sig[i - 1]) && eq > 0) {
        const d = sig[i - 1], entry = o[i] * (1 + slip * d), margin = eq * size, qty = margin * lev / entry;
        const dist = p.stopMode === 'atr' ? A[i - 1] : entry;
        const tpD = p.stopMode === 'atr' ? p.tp * dist : entry * p.tp / 100;
        const slD = p.stopMode === 'atr' ? p.sl * dist : entry * p.sl / 100;
        const feeIn = qty * entry * fee; feesPaid += feeIn; eq -= feeIn;
        pos = { dir: d, i, entry, qty, margin, feeIn, tp: p.tp > 0 ? entry + d * tpD : null, sl: p.sl > 0 ? entry - d * slD : null, liq: entry * (1 - d / lev) };
      } else if (pos && p.flip && sig[i - 1] === -pos.dir) {
        close(i, o[i] * (1 - slip * pos.dir), 'flip');
        if (dirOk(sig[i - 1]) && eq > 0) { i--; continue; }
      }
      // 2) Išėjimai žvakės viduje
      if (pos) {
        const d = pos.dir, lo = l[i], hi = h[i];
        const slHit = pos.sl != null && (d > 0 ? lo <= pos.sl : hi >= pos.sl);
        const liqHit = d > 0 ? lo <= pos.liq : hi >= pos.liq;
        const tpHit = pos.tp != null && (d > 0 ? hi >= pos.tp : lo <= pos.tp);
        // Jei kaina „peršoko“ ribą žvakės atidaryme, išeinama atidarymo kaina
        const gapPast = lvl => (d > 0 ? o[i] <= lvl : o[i] >= lvl);
        const gapBeyond = lvl => (d > 0 ? o[i] >= lvl : o[i] <= lvl);
        if (liqHit && (!slHit || (d > 0 ? pos.liq > pos.sl : pos.liq < pos.sl))) close(i, pos.liq, 'liq');
        else if (slHit) close(i, (gapPast(pos.sl) ? o[i] : pos.sl) * (1 - slip * d), 'sl');
        else if (tpHit) close(i, gapBeyond(pos.tp) ? o[i] : pos.tp, 'tp');
        else if (p.maxBars > 0 && i - pos.i + 1 >= p.maxBars) close(i, c[i] * (1 - slip * d), 'time');
      }
      const open = pos ? pos.qty * (c[i] - pos.entry) * pos.dir : 0, cur = eq + open;
      if (cur > peak) peak = cur;
      const dd = peak > 0 ? (peak - cur) / peak : 0; if (dd > maxDD) maxDD = dd;
      curve.push(cur);
    }
    if (pos) close(to - 1, c[to - 1], 'end');
    const wins = trades.filter(x => x.pnl > 0), losses = trades.filter(x => x.pnl <= 0);
    const gw = wins.reduce((a, x) => a + x.pnl, 0), gl = -losses.reduce((a, x) => a + x.pnl, 0);
    const bh = (c[to - 1] / o[from] - 1) * 100;
    // Dienų grąžos Sharpe (metinis)
    const perDay = Math.max(1, Math.round(86400 / (t[1] - t[0]))), dr = [];
    for (let k = perDay; k < curve.length; k += perDay) dr.push(curve[k] / curve[k - perDay] - 1);
    const mu = dr.reduce((a, x) => a + x, 0) / (dr.length || 1), sdv = Math.sqrt(dr.reduce((a, x) => a + (x - mu) ** 2, 0) / (dr.length || 1));
    return {
      trades, curve, from, to,
      stats: {
        ret: (eq / p.capital - 1) * 100, end: eq, n: trades.length, win: trades.length ? wins.length / trades.length * 100 : 0,
        pf: gl > 0 ? gw / gl : gw > 0 ? Infinity : 0, maxDD: maxDD * 100, fees: feesPaid, bh,
        avg: trades.length ? trades.reduce((a, x) => a + x.pnl, 0) / trades.length : 0,
        sharpe: sdv > 0 ? mu / sdv * Math.sqrt(365) : 0,
        longs: trades.filter(x => x.dir > 0).length, shorts: trades.filter(x => x.dir < 0).length,
      },
    };
  }

  const api = { ema, sma, stdev, rsi, atr, rollMax, rollMin, series, signals, backtest, STRATS };
  if (typeof module !== 'undefined') module.exports = api; else root.BTE = api;
})(typeof self !== 'undefined' ? self : this);
