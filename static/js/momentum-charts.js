/**
 * MomentumCharts Pro — World-Class TradingView-Grade Institutional Charting Terminal
 * Features: Multi-Chart Split Layouts (1/2V/2H/4 + MTF Sync), 7 Series Types, Log/%/Auto Scales,
 * Compare Overlay, Pro Indicators (EMA/SMA/BB/KC/Squeeze/Supertrend/VWAP/AVWAP/VPVR/Mansfield RS/RSI/MACD)
 * + Saveable Templates, Pro Drawings (Fib, Long/Short R:R, Parallel Channel, OHLC Magnet),
 * Interactive Bar Replay, Right-Click Price Alerts, TradingView 5-Drawer Right Icon Rail,
 * Type-Anywhere Quick Search, and On-Demand Gemini AI Chart Structure Analyst.
 */
(function () {
    'use strict';

    const PREFS_KEY = 'mc_pro_prefs_v1';
    const TEMPLATES_KEY = 'mc_pro_templates_v1';
    const AVWAP_KEY = 'mc_avwap_anchors_v1';
    const COMPARE_COLORS = ['#f59e0b', '#a855f7', '#06b6d4', '#ec4899', '#84cc16'];

    const INDICATOR_CATALOG = [
        { key: 'ema10', name: 'EMA 10', desc: 'Fast momentum exponential moving average', cat: 'overlay', color: '#fbbf24' },
        { key: 'ema21', name: 'EMA 21', desc: 'Short-term institutional swing trend', cat: 'overlay', color: '#06b6d4' },
        { key: 'ema50', name: 'EMA 50', desc: 'Intermediate trendline & institutional support', cat: 'overlay', color: '#a855f7' },
        { key: 'ema200', name: 'EMA 200', desc: 'Long-term secular baseline', cat: 'overlay', color: '#94a3b8' },
        { key: 'sma20', name: 'SMA 20', desc: '20-period simple moving average', cat: 'overlay', color: '#38bdf8' },
        { key: 'sma50', name: 'SMA 50', desc: '50-period Minervini/O\'Neil moving average', cat: 'overlay', color: '#c084fc' },
        { key: 'sma150', name: 'SMA 150', desc: '30-week Stage 2 trend template baseline', cat: 'overlay', color: '#fb923c' },
        { key: 'sma200', name: 'SMA 200', desc: '200-period secular trend baseline', cat: 'overlay', color: '#cbd5e1' },
        { key: 'bb', name: 'Bollinger Bands (20, 2)', desc: '20-period volatility bands (±2σ)', cat: 'overlay', color: '#60a5fa' },
        { key: 'kc', name: 'Keltner Channels + TTM Squeeze', desc: '20 EMA ± 1.5×ATR channel with volatility squeeze dots', cat: 'overlay', color: '#f472b6' },
        { key: 'supertrend', name: 'Supertrend (10, 3)', desc: 'ATR trailing trend flip overlay', cat: 'overlay', color: '#10b981' },
        { key: 'vwap', name: 'Session VWAP (Intraday)', desc: 'Intraday volume-weighted average price (5m/15m/1h)', cat: 'overlay', color: '#f97316' },
        { key: 'vpvr', name: 'Volume Profile Visible Range (VPVR)', desc: 'Horizontal buy/sell volume histogram + POC + 70% Value Area', cat: 'overlay', color: '#f59e0b' },
        { key: 'mansfieldRs', name: 'Mansfield RS (52P vs NIFTY 50)', desc: 'Relative strength outperformance oscillator vs NIFTY 50', cat: 'oscillator', color: '#38bdf8' },
        { key: 'rsi', name: 'RSI (14)', desc: 'Relative Strength Index with 70 / 30 overbought-oversold bands', cat: 'oscillator', color: '#a78bfa' },
        { key: 'macd', name: 'MACD (12, 26, 9)', desc: 'Moving Average Convergence Divergence + momentum histogram', cat: 'oscillator', color: '#34d399' },
        { key: 'signals', name: 'MomentumScan Signals (EP / Surge / PP)', desc: 'Episodic Pivot, Volume Surge & Pocket Pivot markers', cat: 'signals', color: '#10b981' },
        { key: 'levels', name: 'Key Levels (PDH / PDL / 52W / Journal)', desc: 'Prior day extremes, 52-week high & open trade lines', cat: 'signals', color: '#3b82f6' },
        { key: 'enhancedVolume', name: 'Simple Volume with Pocket Pivots (PP · 50D MA · VDU · HVE)', desc: 'Noise-muted bars with Blue Pocket Pivots, >MA Up/Down, Orange Dry-Ups, HVE/HV1 & Stats HUD', cat: 'signals', color: '#38bdf8' },
        { key: 'rsNewHigh', name: 'RS New High Before Price (RS-NH)', desc: '52W relative strength breakout dots on Mansfield RS + chart header alert', cat: 'signals', color: '#fbbf24' },
        { key: 'eventMarkers', name: 'Earnings & Splits Events (E / S)', desc: 'Time-axis Earnings/Splits badges, hover details & 3-day upcoming earnings warning', cat: 'signals', color: '#a78bfa' },
        { key: 'extensionMeter', name: 'ATR / EMA Extension Meter (HUD)', desc: 'Distance from 21/50 EMA in ATR multiples & ADR% inside chart HUD', cat: 'signals', color: '#10b981' }
    ];

    const BUILTIN_TEMPLATES = [
        {
            id: 'tpl_stage2',
            name: 'Minervini Stage 2 Swing',
            builtin: true,
            chartType: 'candles',
            indicators: { ema10: true, ema21: true, ema50: true, ema200: true, sma20: false, sma50: false, sma150: false, sma200: false, bb: false, kc: false, supertrend: false, vwap: false, vpvr: true, mansfieldRs: true, rsi: false, macd: false, signals: true, levels: true, enhancedVolume: true, rsNewHigh: true, eventMarkers: true, extensionMeter: true }
        },
        {
            id: 'tpl_intraday',
            name: 'Intraday VWAP + Squeeze',
            builtin: true,
            chartType: 'candles',
            indicators: { ema10: true, ema21: true, ema50: false, ema200: false, sma20: false, sma50: false, sma150: false, sma200: false, bb: true, kc: true, supertrend: true, vwap: true, vpvr: true, mansfieldRs: false, rsi: true, macd: false, signals: true, levels: true, enhancedVolume: true, rsNewHigh: false, eventMarkers: true, extensionMeter: true }
        },
        {
            id: 'tpl_fullpro',
            name: 'Full Institutional Stack',
            builtin: true,
            chartType: 'candles',
            indicators: { ema10: true, ema21: true, ema50: true, ema200: true, sma20: false, sma50: false, sma150: false, sma200: false, bb: false, kc: false, supertrend: true, vwap: false, vpvr: true, mansfieldRs: true, rsi: true, macd: true, signals: true, levels: true, enhancedVolume: true, rsNewHigh: true, eventMarkers: true, extensionMeter: true }
        },
        {
            id: 'tpl_clean',
            name: 'Clean Price Action',
            builtin: true,
            chartType: 'candles',
            indicators: { ema10: false, ema21: true, ema50: true, ema200: false, sma20: false, sma50: false, sma150: false, sma200: false, bb: false, kc: false, supertrend: false, vwap: false, vpvr: false, mansfieldRs: false, rsi: false, macd: false, signals: false, levels: true, enhancedVolume: false, rsNewHigh: false, eventMarkers: false, extensionMeter: false }
        }
    ];

    const DEFAULT_INDICATORS = { ...BUILTIN_TEMPLATES[0].indicators };

    const LAYOUT_DEFAULT_TFS = {
        '1': ['1d'],
        '2v': ['1d', '1wk'],
        '2h': ['15m', '1d'],
        '4': ['15m', '1h', '1d', '1wk']
    };

    const CHART_TYPE_LABELS = {
        candles: 'Candles',
        hollow: 'Hollow',
        heikin: 'Heikin Ashi',
        bars: 'Bars',
        line: 'Line',
        area: 'Area',
        volcandles: 'Vol Candles'
    };

    // ==================== PERSISTENCE HELPERS (localStorage ONLY) ====================
    function safeReadJson(key, fallback) {
        try {
            const raw = window.safeStorage ? window.safeStorage.getItem(key) : localStorage.getItem(key);
            if (!raw) return fallback;
            const parsed = JSON.parse(raw);
            return parsed != null ? parsed : fallback;
        } catch (_) {
            return fallback;
        }
    }

    function safeWriteJson(key, value) {
        try {
            const str = JSON.stringify(value);
            if (window.safeStorage) window.safeStorage.setItem(key, str);
            else localStorage.setItem(key, str);
        } catch (_) {}
    }

    function cleanSym(raw) {
        return String(raw || '').replace(/\.NS$/i, '').replace(/\.BO$/i, '').replace(/^NSE:/i, '').replace(/^BSE:/i, '').trim().toUpperCase();
    }

    function escapeHtml(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function isIntradayInterval(interval) {
        return interval === '5m' || interval === '15m' || interval === '75m' || interval === '1h';
    }

    const WL_FLAGS = [
        { key: 'red', label: 'Red', color: '#ef4444', digit: '1' },
        { key: 'blue', label: 'Blue', color: '#3b82f6', digit: '2' },
        { key: 'green', label: 'Green', color: '#10b981', digit: '3' },
        { key: 'amber', label: 'Amber', color: '#f59e0b', digit: '4' },
        { key: 'purple', label: 'Purple', color: '#a855f7', digit: '5' },
        { key: 'cyan', label: 'Cyan', color: '#06b6d4', digit: '6' }
    ];
    const WL_FLAGS_BY_KEY = Object.fromEntries(WL_FLAGS.map(f => [f.key, f]));
    const WL_FLAGS_KEY = 'mc_symbol_flags_v1';
    const WL_COLLAPSED_KEY = 'mc_wl_collapsed_v1';
    const CHART_LRU_MAX = 25;

    function loadJsonMapSafe(key, fallback) {
        try {
            const raw = window.safeStorage ? window.safeStorage.getItem(key) : localStorage.getItem(key);
            if (!raw) return fallback;
            const parsed = JSON.parse(raw);
            return parsed && typeof parsed === 'object' ? parsed : fallback;
        } catch (_) {
            return fallback;
        }
    }

    function saveJsonMapSafe(key, val) {
        try {
            const s = JSON.stringify(val);
            if (window.safeStorage) window.safeStorage.setItem(key, s);
            else localStorage.setItem(key, s);
        } catch (_) {}
    }

    function formatPrice(val) {
        const n = Number(val);
        if (!isFinite(n)) return '--';
        return '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function formatVolume(val) {
        const v = Number(val) || 0;
        if (v >= 1e7) return (v / 1e7).toFixed(2) + 'Cr';
        if (v >= 1e5) return (v / 1e5).toFixed(2) + 'L';
        if (v >= 1e3) return (v / 1e3).toFixed(1) + 'K';
        return String(Math.round(v));
    }

    function getTickerFromURL() {
        try {
            const params = new URLSearchParams(window.location.search);
            const sym = params.get('symbol') || params.get('ticker');
            if (sym) return cleanSym(sym);
            const parts = window.location.pathname.split('/').filter(Boolean);
            if (parts.length >= 2 && (parts[0] === 'chart' || parts[0] === 'charts')) {
                return cleanSym(decodeURIComponent(parts[1]));
            }
        } catch (_) {}
        return null;
    }

    // ==================== TECHNICAL INDICATOR MATH ====================
    function toHeikinAshi(candles) {
        if (!Array.isArray(candles) || candles.length === 0) return [];
        const out = [];
        let prevOpen = (candles[0].open + candles[0].close) / 2;
        let prevClose = (candles[0].open + candles[0].high + candles[0].low + candles[0].close) / 4;
        for (let i = 0; i < candles.length; i++) {
            const c = candles[i];
            const haClose = (c.open + c.high + c.low + c.close) / 4;
            const haOpen = i === 0 ? prevOpen : (prevOpen + prevClose) / 2;
            const haHigh = Math.max(c.high, haOpen, haClose);
            const haLow = Math.min(c.low, haOpen, haClose);
            out.push({
                time: c.time,
                open: +haOpen.toFixed(2),
                high: +haHigh.toFixed(2),
                low: +haLow.toFixed(2),
                close: +haClose.toFixed(2),
                volume: c.volume
            });
            prevOpen = haOpen;
            prevClose = haClose;
        }
        return out;
    }

    function calculateSMA(candles, period) {
        const res = [];
        if (!candles || candles.length < period) return res;
        let sum = 0;
        for (let i = 0; i < candles.length; i++) {
            sum += candles[i].close;
            if (i >= period) sum -= candles[i - period].close;
            if (i >= period - 1) {
                res.push({ time: candles[i].time, value: +(sum / period).toFixed(2) });
            }
        }
        return res;
    }

    function calculateEMA(candles, period) {
        const res = [];
        if (!candles || candles.length < period) return res;
        const k = 2 / (period + 1);
        let sum = 0;
        for (let i = 0; i < period; i++) sum += candles[i].close;
        let ema = sum / period;
        res.push({ time: candles[period - 1].time, value: +ema.toFixed(2) });
        for (let i = period; i < candles.length; i++) {
            ema = (candles[i].close - ema) * k + ema;
            res.push({ time: candles[i].time, value: +ema.toFixed(2) });
        }
        return res;
    }

    function calculateVolumeSMA(candles, period = 20) {
        const res = [];
        if (!candles || candles.length < period) return res;
        let sum = 0;
        for (let i = 0; i < candles.length; i++) {
            sum += (candles[i].volume || 0);
            if (i >= period) sum -= (candles[i - period].volume || 0);
            if (i >= period - 1) {
                res.push({ time: candles[i].time, value: Math.round(sum / period) });
            }
        }
        return res;
    }

    function calculateBollingerBands(candles, period = 20, mult = 2) {
        const upper = [], mid = [], lower = [];
        if (!candles || candles.length < period) return { upper, mid, lower };
        for (let i = period - 1; i < candles.length; i++) {
            let sum = 0;
            for (let j = i - period + 1; j <= i; j++) sum += candles[j].close;
            const mean = sum / period;
            let sq = 0;
            for (let j = i - period + 1; j <= i; j++) {
                const d = candles[j].close - mean;
                sq += d * d;
            }
            const sd = Math.sqrt(sq / period);
            const t = candles[i].time;
            mid.push({ time: t, value: +mean.toFixed(2) });
            upper.push({ time: t, value: +(mean + mult * sd).toFixed(2) });
            lower.push({ time: t, value: +(mean - mult * sd).toFixed(2) });
        }
        return { upper, mid, lower };
    }

    function calculateATRSeries(candles, period = 14) {
        const res = [];
        if (!candles || candles.length < period + 1) return res;
        const trs = [];
        for (let i = 0; i < candles.length; i++) {
            const c = candles[i];
            if (i === 0) trs.push(c.high - c.low);
            else {
                const pc = candles[i - 1].close;
                trs.push(Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc)));
            }
        }
        let atr = 0;
        for (let i = 0; i < period; i++) atr += trs[i];
        atr /= period;
        res.push({ time: candles[period - 1].time, value: atr });
        for (let i = period; i < candles.length; i++) {
            atr = ((atr * (period - 1)) + trs[i]) / period;
            res.push({ time: candles[i].time, value: atr });
        }
        return res;
    }

    function calculateKeltnerChannels(candles, period = 20, mult = 1.5) {
        const ema = calculateEMA(candles, period);
        const atr = calculateATRSeries(candles, period);
        const atrMap = new Map(atr.map(p => [String(p.time), p.value]));
        const upper = [], lower = [];
        for (let i = 0; i < ema.length; i++) {
            const a = atrMap.get(String(ema[i].time));
            if (a == null) continue;
            upper.push({ time: ema[i].time, value: +(ema[i].value + mult * a).toFixed(2) });
            lower.push({ time: ema[i].time, value: +(ema[i].value - mult * a).toFixed(2) });
        }
        return { upper, lower };
    }

    function calculateSupertrend(candles, period = 10, mult = 3) {
        const out = [];
        if (!candles || candles.length < period + 2) return out;
        const atrArr = calculateATRSeries(candles, period);
        const atrMap = new Map(atrArr.map(p => [String(p.time), p.value]));

        let finalUpper = 0, finalLower = 0, dir = 1;
        for (let i = period; i < candles.length; i++) {
            const c = candles[i];
            const prev = candles[i - 1];
            const atr = atrMap.get(String(c.time));
            if (atr == null) continue;

            const hl2 = (c.high + c.low) / 2;
            const basicUpper = hl2 + mult * atr;
            const basicLower = hl2 - mult * atr;

            if (i === period) {
                finalUpper = basicUpper;
                finalLower = basicLower;
                dir = c.close >= hl2 ? 1 : -1;
            } else {
                finalUpper = (basicUpper < finalUpper || prev.close > finalUpper) ? basicUpper : finalUpper;
                finalLower = (basicLower > finalLower || prev.close < finalLower) ? basicLower : finalLower;
                if (dir === -1 && c.close > finalUpper) dir = 1;
                else if (dir === 1 && c.close < finalLower) dir = -1;
            }
            const val = dir === 1 ? finalLower : finalUpper;
            out.push({
                time: c.time,
                value: +val.toFixed(2),
                color: dir === 1 ? '#10b981' : '#ef4444',
                dir
            });
        }
        return out;
    }

    function calculateVWAP(candles) {
        if (!candles || candles.length === 0) return [];
        const res = [];
        let cumPV = 0, cumV = 0, lastDayKey = null;
        for (let i = 0; i < candles.length; i++) {
            const c = candles[i];
            let dayKey = '';
            if (typeof c.time === 'number') {
                const d = new Date((c.time + 19800) * 1000);
                dayKey = `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}`;
            } else {
                dayKey = String(c.time).slice(0, 10);
            }
            if (dayKey !== lastDayKey) {
                cumPV = 0;
                cumV = 0;
                lastDayKey = dayKey;
            }
            const tp = (c.high + c.low + c.close) / 3;
            const vol = Math.max(0, Number(c.volume) || 0);
            cumPV += tp * vol;
            cumV += vol;
            res.push({ time: c.time, value: +(cumV > 0 ? cumPV / cumV : tp).toFixed(2) });
        }
        return res;
    }

    function calculateAnchoredVWAP(candles, anchorTime) {
        if (!candles || candles.length === 0 || anchorTime == null) return [];
        const target = String(anchorTime);
        let startIdx = candles.findIndex(c => String(c.time) === target);
        if (startIdx < 0 && typeof anchorTime === 'number') {
            startIdx = candles.findIndex(c => Number(c.time) >= anchorTime);
        }
        if (startIdx < 0) return [];
        const res = [];
        let cumPV = 0, cumV = 0;
        for (let i = startIdx; i < candles.length; i++) {
            const c = candles[i];
            const tp = (c.high + c.low + c.close) / 3;
            const vol = Math.max(0, Number(c.volume) || 0);
            cumPV += tp * vol;
            cumV += vol;
            res.push({ time: c.time, value: +(cumV > 0 ? cumPV / cumV : tp).toFixed(2) });
        }
        return res;
    }

    function calculateRSI(candles, period = 14) {
        const out = [];
        if (!candles || candles.length <= period) return out;
        let gains = 0, losses = 0;
        for (let i = 1; i <= period; i++) {
            const chg = candles[i].close - candles[i - 1].close;
            if (chg >= 0) gains += chg;
            else losses -= chg;
        }
        let avgGain = gains / period;
        let avgLoss = losses / period;
        let rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
        out.push({ time: candles[period].time, value: +(100 - 100 / (1 + rs)).toFixed(2) });

        for (let i = period + 1; i < candles.length; i++) {
            const chg = candles[i].close - candles[i - 1].close;
            const g = chg > 0 ? chg : 0;
            const l = chg < 0 ? -chg : 0;
            avgGain = (avgGain * (period - 1) + g) / period;
            avgLoss = (avgLoss * (period - 1) + l) / period;
            const rsiVal = avgLoss === 0 ? 100 : (100 - 100 / (1 + avgGain / avgLoss));
            out.push({ time: candles[i].time, value: +rsiVal.toFixed(2) });
        }
        return out;
    }

    function calculateMACD(candles, fast = 12, slow = 26, signalP = 9) {
        const macdLine = [], signalLine = [], hist = [];
        if (!candles || candles.length < slow + signalP) return { macdLine, signalLine, hist };
        const emaFast = calculateEMA(candles, fast);
        const emaSlow = calculateEMA(candles, slow);
        const fastMap = new Map(emaFast.map(p => [String(p.time), p.value]));
        const rawMacd = [];
        for (let i = 0; i < emaSlow.length; i++) {
            const fv = fastMap.get(String(emaSlow[i].time));
            if (fv == null) continue;
            rawMacd.push({ time: emaSlow[i].time, close: fv - emaSlow[i].value });
        }
        const sig = calculateEMA(rawMacd, signalP);
        const sigMap = new Map(sig.map(p => [String(p.time), p.value]));
        for (let i = 0; i < rawMacd.length; i++) {
            const t = rawMacd[i].time;
            const mv = +rawMacd[i].close.toFixed(2);
            macdLine.push({ time: t, value: mv });
            const sv = sigMap.get(String(t));
            if (sv != null) {
                signalLine.push({ time: t, value: +sv.toFixed(2) });
                const hv = +(mv - sv).toFixed(2);
                hist.push({
                    time: t,
                    value: hv,
                    color: hv >= 0 ? 'rgba(16, 185, 129, 0.72)' : 'rgba(239, 68, 68, 0.72)'
                });
            }
        }
        return { macdLine, signalLine, hist };
    }

    function calculateMansfieldRS(stockCandles, benchmarkCandles, period = 52) {
        if (!stockCandles || !benchmarkCandles || stockCandles.length < 10 || benchmarkCandles.length < 10) return [];
        const benchMap = new Map();
        benchmarkCandles.forEach(b => {
            const k = typeof b.time === 'number' ? String(b.time) : String(b.time).slice(0, 10);
            benchMap.set(k, b.close);
        });
        const ratios = [];
        let lastBench = benchmarkCandles[0].close;
        for (let i = 0; i < stockCandles.length; i++) {
            const c = stockCandles[i];
            const k = typeof c.time === 'number' ? String(c.time) : String(c.time).slice(0, 10);
            const bv = benchMap.get(k);
            if (bv && bv > 0) lastBench = bv;
            if (lastBench > 0) {
                ratios.push({ time: c.time, ratio: (c.close / lastBench) * 100 });
            }
        }
        const effP = Math.min(period, Math.max(10, Math.floor(ratios.length / 2)));
        const out = [];
        let sum = 0;
        for (let i = 0; i < ratios.length; i++) {
            sum += ratios[i].ratio;
            if (i >= effP) sum -= ratios[i - effP].ratio;
            if (i >= effP - 1) {
                const sma = sum / effP;
                const mrs = sma > 0 ? ((ratios[i].ratio / sma) - 1) * 100 : 0;
                out.push({ time: ratios[i].time, value: +mrs.toFixed(2) });
            }
        }
        return out;
    }

    // ---- Institutional Upgrade Analytics: Enhanced Volume, RS-NH Before Price, ATR/EMA Extension ----
    function getNseIntradayElapsedFraction() {
        if (window.MomentumSimpleVolume && typeof window.MomentumSimpleVolume.getNseIntradayElapsedFraction === 'function') {
            return window.MomentumSimpleVolume.getNseIntradayElapsedFraction();
        }
        const ist = new Date(Date.now() + 5.5 * 3600_000);
        const day = ist.getUTCDay();
        const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
        const dateStr = ist.toISOString().slice(0, 10);
        const isWeekday = day >= 1 && day <= 5;
        const minsFromOpen = mins - 555;
        const isLive = isWeekday && minsFromOpen >= 10 && minsFromOpen < 372;
        if (!isLive) {
            return { isLive: false, elapsedFrac: 1, elapsedMins: 375, dateStr };
        }
        const curve = [
            [0, 0.0],
            [30, 0.21],
            [135, 0.45],
            [285, 0.71],
            [345, 0.86],
            [375, 1.0]
        ];
        let frac = 1.0;
        for (let i = 1; i < curve.length; i++) {
            if (minsFromOpen <= curve[i][0]) {
                const [t0, v0] = curve[i - 1];
                const [t1, v1] = curve[i];
                frac = v0 + ((minsFromOpen - t0) / (t1 - t0)) * (v1 - v0);
                break;
            }
        }
        return { isLive: true, elapsedFrac: Math.max(0.07, Math.min(0.99, frac)), elapsedMins: minsFromOpen, dateStr };
    }

    function computeEnhancedVolumeProfile(candles, interval, enhancedEnabled, isReplayActive) {
        const sv = window.MomentumSimpleVolume;
        if (sv && typeof sv.computeProfile === 'function') {
            const prof = sv.computeProfile(candles, {
                interval,
                forceMode: enhancedEnabled ? 'simple_pp' : 'standard',
                isReplayActive: !!isReplayActive
            });
            return {
                bars: prof.bars,
                maPoints: prof.maPoints,
                sigMap: prof.sigMap,
                projected: prof.projected,
                maPeriod: prof.summary ? prof.summary.maLength : 50,
                maLabel: prof.maLabel,
                summary: prof.summary,
                palette: prof.palette,
                settings: prof.settings
            };
        }
        const bars = (candles || []).map(c => ({
            time: c.time,
            value: Math.max(0, Number(c.volume) || 0),
            color: c.close >= c.open ? 'rgba(16, 185, 129, 0.40)' : 'rgba(239, 68, 68, 0.40)'
        }));
        return { bars, maPoints: [], sigMap: new Map(), projected: null, maPeriod: 50, maLabel: '50D MA', summary: null, palette: null, settings: null };
    }

    function computeRsNewHighBeforePrice(stockCandles, benchmarkCandles, mrsData, interval) {
        const empty = { markers: [], recentActive: false, latestDate: null, latestPricePctFromHigh: null };
        if (!Array.isArray(stockCandles) || !Array.isArray(benchmarkCandles) || !Array.isArray(mrsData) || mrsData.length < 15) {
            return empty;
        }
        const benchMap = new Map();
        benchmarkCandles.forEach(b => {
            const k = typeof b.time === 'number' ? String(b.time) : String(b.time).slice(0, 10);
            benchMap.set(k, b.close);
        });
        const mrsMap = new Map(mrsData.map(p => [String(p.time), p.value]));

        const rows = [];
        let lastBench = benchmarkCandles[0].close;
        for (let i = 0; i < stockCandles.length; i++) {
            const c = stockCandles[i];
            const k = typeof c.time === 'number' ? String(c.time) : String(c.time).slice(0, 10);
            const bv = benchMap.get(k);
            if (bv && bv > 0) lastBench = bv;
            if (lastBench > 0) {
                rows.push({ time: c.time, close: c.close, high: c.high, ratio: (c.close / lastBench) * 100 });
            }
        }
        if (rows.length < 45) return empty;

        const targetLb = interval === '1wk' ? 52 : (interval === '1mo' ? 12 : 252);
        const effLb = Math.min(targetLb, Math.max(40, Math.floor(rows.length * 0.65)));

        const markers = [];
        let lastHitIdx = -99;
        let latestHit = null;

        for (let i = effLb; i < rows.length; i++) {
            const r = rows[i];
            if (!mrsMap.has(String(r.time))) continue;
            let priorRsHigh = -Infinity;
            let priorPriceHigh = -Infinity;
            for (let j = i - effLb; j < i; j++) {
                if (rows[j].ratio > priorRsHigh) priorRsHigh = rows[j].ratio;
                if (rows[j].high > priorPriceHigh) priorPriceHigh = rows[j].high;
            }
            if (priorPriceHigh <= 0 || priorRsHigh <= 0) continue;
            const pctFromPriceHigh = ((r.close - priorPriceHigh) / priorPriceHigh) * 100;
            // RS ratio breaks out to a new 52W high while price is still ≥2% below its 52W high
            if (r.ratio > priorRsHigh && pctFromPriceHigh <= -2.0) {
                if (i - lastHitIdx >= 5) {
                    markers.push({
                        time: r.time,
                        position: 'inBar',
                        color: '#fbbf24',
                        shape: 'circle',
                        text: 'NH',
                        size: 1
                    });
                    lastHitIdx = i;
                }
                latestHit = { idx: i, time: r.time, pctFromPriceHigh: +pctFromPriceHigh.toFixed(1) };
            }
        }

        // Active header alert if RS-NH triggered within last 5 bars and latest close is still below 52W high
        const recentActive = Boolean(latestHit && (rows.length - 1 - latestHit.idx) <= 5);
        return {
            markers,
            recentActive,
            latestDate: latestHit ? String(latestHit.time).slice(0, 10) : null,
            latestPricePctFromHigh: latestHit ? latestHit.pctFromPriceHigh : null
        };
    }

    function computeExtensionSeries(candles, stockInfo, interval) {
        const map = new Map();
        if (!Array.isArray(candles) || candles.length === 0) return map;

        const isIntra = isIntradayInterval(interval);
        if (isIntra) {
            // Anchor intraday extension meter to daily ATR14 & EMA21/SMA50 from stock_info
            const atr14 = Number(stockInfo?.daily_atr || stockInfo?.ATR || 0);
            const ema21 = Number(stockInfo?.SMA21 || 0);
            const ema50 = Number(stockInfo?.SMA50 || 0);
            const ema10 = Number(stockInfo?.SMA10 || 0);
            for (let i = 0; i < candles.length; i++) {
                const c = candles[i];
                if (c.close > 0 && atr14 > 0 && ema21 > 0) {
                    const dist21Atr = (c.close - ema21) / atr14;
                    const dist50Atr = ema50 > 0 ? (c.close - ema50) / atr14 : null;
                    const dist21Pct = ((c.close - ema21) / ema21) * 100;
                    const dist50Pct = ema50 > 0 ? ((c.close - ema50) / ema50) * 100 : null;
                    const dist10Atr = ema10 > 0 ? (c.close - ema10) / atr14 : null;
                    const status = dist21Atr < 0 ? 'pullback' : (dist21Atr <= 1.5 ? 'normal' : (dist21Atr <= 3.0 ? 'extended' : 'parabolic'));
                    map.set(String(c.time), {
                        atr14: +atr14.toFixed(2),
                        atrPct: +((atr14 / c.close) * 100).toFixed(2),
                        adr20Pct: null,
                        dist10Atr: dist10Atr != null ? +dist10Atr.toFixed(2) : null,
                        dist21Atr: +dist21Atr.toFixed(2),
                        dist50Atr: dist50Atr != null ? +dist50Atr.toFixed(2) : null,
                        dist21Pct: +dist21Pct.toFixed(1),
                        dist50Pct: dist50Pct != null ? +dist50Pct.toFixed(1) : null,
                        status,
                        anchoredDaily: true
                    });
                }
            }
            return map;
        }

        // Daily / Weekly: Wilder ATR(14), EMA(10/21/50), ADR(20)%
        const e10Map = new Map(calculateEMA(candles, 10).map(p => [String(p.time), p.value]));
        const e21Map = new Map(calculateEMA(candles, 21).map(p => [String(p.time), p.value]));
        const e50Map = new Map(calculateEMA(candles, 50).map(p => [String(p.time), p.value]));

        let atr = null;
        let trSum = 0;
        const rangePcts = [];
        let adrSum = 0;

        for (let i = 0; i < candles.length; i++) {
            const c = candles[i];
            const prevClose = i > 0 ? candles[i - 1].close : c.open;
            const tr = Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
            if (i < 14) {
                trSum += tr;
                if (i === 13) atr = trSum / 14;
            } else {
                atr = ((atr * 13) + tr) / 14;
            }
            const rp = c.low > 0 ? ((c.high - c.low) / c.low) * 100 : 0;
            rangePcts.push(rp);
            adrSum += rp;
            if (rangePcts.length > 20) adrSum -= rangePcts[rangePcts.length - 21];
            const adr20 = rangePcts.length >= 10 ? adrSum / Math.min(20, rangePcts.length) : null;

            const k = String(c.time);
            const ema21 = e21Map.get(k);
            const ema50 = e50Map.get(k);
            const ema10 = e10Map.get(k);
            if (atr && atr > 0 && ema21 && ema21 > 0 && c.close > 0) {
                const dist21Atr = (c.close - ema21) / atr;
                const dist50Atr = ema50 && ema50 > 0 ? (c.close - ema50) / atr : null;
                const dist10Atr = ema10 && ema10 > 0 ? (c.close - ema10) / atr : null;
                const dist21Pct = ((c.close - ema21) / ema21) * 100;
                const dist50Pct = ema50 && ema50 > 0 ? ((c.close - ema50) / ema50) * 100 : null;
                const status = dist21Atr < 0 ? 'pullback' : (dist21Atr <= 1.5 ? 'normal' : (dist21Atr <= 3.0 ? 'extended' : 'parabolic'));
                map.set(k, {
                    atr14: +atr.toFixed(2),
                    atrPct: +((atr / c.close) * 100).toFixed(2),
                    adr20Pct: adr20 != null ? +adr20.toFixed(1) : null,
                    dist10Atr: dist10Atr != null ? +dist10Atr.toFixed(2) : null,
                    dist21Atr: +dist21Atr.toFixed(2),
                    dist50Atr: dist50Atr != null ? +dist50Atr.toFixed(2) : null,
                    dist21Pct: +dist21Pct.toFixed(1),
                    dist50Pct: dist50Pct != null ? +dist50Pct.toFixed(1) : null,
                    status,
                    anchoredDaily: false
                });
            }
        }
        return map;
    }

    function calculateVPVR(candles, bins = 30) {
        if (!candles || candles.length < 5) return null;
        let minP = Infinity, maxP = -Infinity;
        for (let i = 0; i < candles.length; i++) {
            if (candles[i].low < minP) minP = candles[i].low;
            if (candles[i].high > maxP) maxP = candles[i].high;
        }
        if (!isFinite(minP) || !isFinite(maxP) || maxP <= minP) return null;
        const step = (maxP - minP) / bins;
        const rows = Array.from({ length: bins }, (_, idx) => ({
            low: minP + idx * step,
            high: minP + (idx + 1) * step,
            mid: minP + (idx + 0.5) * step,
            upVol: 0,
            downVol: 0,
            totalVol: 0
        }));

        let totalVolume = 0;
        for (let i = 0; i < candles.length; i++) {
            const c = candles[i];
            const vol = Math.max(0, Number(c.volume) || 0);
            if (vol <= 0) continue;
            const isUp = c.close >= c.open;
            const loIdx = Math.max(0, Math.min(bins - 1, Math.floor((c.low - minP) / step)));
            const hiIdx = Math.max(0, Math.min(bins - 1, Math.floor((c.high - minP) / step)));
            const span = Math.max(1, hiIdx - loIdx + 1);
            const sliceVol = vol / span;
            for (let b = loIdx; b <= hiIdx; b++) {
                if (isUp) rows[b].upVol += sliceVol;
                else rows[b].downVol += sliceVol;
                rows[b].totalVol += sliceVol;
            }
            totalVolume += vol;
        }

        let pocIdx = 0, maxVol = 0;
        for (let i = 0; i < rows.length; i++) {
            if (rows[i].totalVol > maxVol) {
                maxVol = rows[i].totalVol;
                pocIdx = i;
            }
        }
        if (maxVol <= 0) return null;

        // 70% Value Area expansion around POC
        let vaVol = rows[pocIdx].totalVol;
        let loVa = pocIdx, hiVa = pocIdx;
        const targetVa = totalVolume * 0.70;
        while (vaVol < targetVa && (loVa > 0 || hiVa < bins - 1)) {
            const below = loVa > 0 ? rows[loVa - 1].totalVol : -1;
            const above = hiVa < bins - 1 ? rows[hiVa + 1].totalVol : -1;
            if (above >= below && hiVa < bins - 1) {
                hiVa++;
                vaVol += rows[hiVa].totalVol;
            } else if (loVa > 0) {
                loVa--;
                vaVol += rows[loVa].totalVol;
            } else break;
        }

        return {
            rows,
            maxVol,
            poc: +rows[pocIdx].mid.toFixed(2),
            vah: +rows[hiVa].high.toFixed(2),
            val: +rows[loVa].low.toFixed(2),
            pocIdx,
            loVa,
            hiVa
        };
    }

    // ==================== NATIVE CANVAS SERIES PRIMITIVES ====================
    class VPVRPrimitive {
        constructor(getStateFn) {
            this._getState = getStateFn;
            this._chart = null;
            this._series = null;
            this._requestUpdate = null;
            this._paneViews = [{
                zOrder: () => 'bottom',
                renderer: () => ({
                    draw: (target) => {
                        if (!target || typeof target.useMediaCoordinateSpace !== 'function') return;
                        target.useMediaCoordinateSpace(scope => this._render(scope.context, scope.mediaSize));
                    }
                })
            }];
        }
        attached({ chart, series, requestUpdate }) {
            this._chart = chart;
            this._series = series;
            this._requestUpdate = requestUpdate;
        }
        detached() {
            this._chart = null;
            this._series = null;
            this._requestUpdate = null;
        }
        paneViews() { return this._paneViews; }
        updateAllViews() {}
        requestRedraw() { if (typeof this._requestUpdate === 'function') this._requestUpdate(); }

        _render(ctx, mediaSize) {
            if (!ctx || !this._chart || !this._series) return;
            const st = this._getState ? this._getState() : null;
            if (!st || !st.enabled || !st.profile) return;

            const profile = st.profile;
            const W = mediaSize?.width || 900;
            const maxBarW = Math.min(130, W * 0.22);

            ctx.save();
            for (let i = 0; i < profile.rows.length; i++) {
                const r = profile.rows[i];
                const yTop = this._series.priceToCoordinate(r.high);
                const yBot = this._series.priceToCoordinate(r.low);
                if (yTop === null || yBot === null) continue;
                const h = Math.max(1.5, Math.abs(yBot - yTop) - 1);
                const top = Math.min(yTop, yBot);
                const totalW = (r.totalVol / profile.maxVol) * maxBarW;
                if (totalW < 1) continue;

                const upW = totalW * (r.upVol / Math.max(1e-6, r.totalVol));
                const dnW = totalW - upW;
                const inVA = i >= profile.loVa && i <= profile.hiVa;
                const alpha = inVA ? 0.34 : 0.16;

                ctx.fillStyle = `rgba(16, 185, 129, ${alpha})`;
                ctx.fillRect(W - totalW, top, upW, h);
                ctx.fillStyle = `rgba(239, 68, 68, ${alpha})`;
                ctx.fillRect(W - dnW, top, dnW, h);
            }

            // POC dashed line
            const pocY = this._series.priceToCoordinate(profile.poc);
            if (pocY !== null && isFinite(pocY)) {
                ctx.beginPath();
                ctx.strokeStyle = 'rgba(245, 158, 11, 0.85)';
                ctx.lineWidth = 1.25;
                ctx.setLineDash([5, 4]);
                ctx.moveTo(0, pocY);
                ctx.lineTo(W, pocY);
                ctx.stroke();

                ctx.setLineDash([]);
                ctx.font = '600 10px "IBM Plex Mono", monospace';
                ctx.fillStyle = 'rgba(245, 158, 11, 0.92)';
                ctx.fillText(`POC ₹${profile.poc.toFixed(2)}`, 10, pocY - 4);
            }

            // VAH / VAL faint guides
            [
                { p: profile.vah, lbl: 'VAH' },
                { p: profile.val, lbl: 'VAL' }
            ].forEach(item => {
                const yy = this._series.priceToCoordinate(item.p);
                if (yy === null || !isFinite(yy)) return;
                ctx.beginPath();
                ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
                ctx.lineWidth = 1;
                ctx.setLineDash([2, 4]);
                ctx.moveTo(0, yy);
                ctx.lineTo(W, yy);
                ctx.stroke();
            });
            ctx.restore();
        }
    }

    // Translucent Intraday Projected Volume "Ghost Bar" Primitive (attached to volumeSeries)
    class ProjectedVolumePrimitive {
        constructor(getStateFn) {
            this._getState = getStateFn;
            this._chart = null;
            this._series = null;
            this._requestUpdate = null;
            this._paneViews = [{
                zOrder: () => 'top',
                renderer: () => ({
                    draw: (target) => {
                        if (!target || typeof target.useMediaCoordinateSpace !== 'function') return;
                        target.useMediaCoordinateSpace(scope => this._render(scope.context, scope.mediaSize));
                    }
                })
            }];
        }
        attached({ chart, series, requestUpdate }) {
            this._chart = chart;
            this._series = series;
            this._requestUpdate = requestUpdate;
        }
        detached() {
            this._chart = null;
            this._series = null;
            this._requestUpdate = null;
        }
        paneViews() { return this._paneViews; }
        updateAllViews() {}
        requestRedraw() { if (typeof this._requestUpdate === 'function') this._requestUpdate(); }

        _render(ctx, mediaSize) {
            if (!ctx || !this._chart || !this._series) return;
            const st = this._getState ? this._getState() : null;
            if (!st || !st.enabled || !st.projected) return;
            const proj = st.projected;
            const ts = this._chart.timeScale();
            const x = ts.timeToCoordinate(proj.time);
            if (x === null || !isFinite(x)) return;

            const yActual = this._series.priceToCoordinate(proj.actualVol);
            const yProj = this._series.priceToCoordinate(proj.projectedVol);
            const yZero = this._series.priceToCoordinate(0);
            if (yProj === null || yZero === null || !isFinite(yProj) || !isFinite(yZero)) return;

            // Clamp ghost bar top inside the bottom 22% volume band so it never invades price candles
            // Keep at least a 6px visual cap above actual volume so projections remain legible next to HVE spikes
            const minTopY = Math.max(20, (mediaSize?.height || 400) * 0.72);
            const baseY = yActual != null && isFinite(yActual) ? yActual : yZero;
            const topY = Math.max(minTopY, Math.min(yProj, baseY - 6));
            const h = baseY - topY;
            if (h <= 1) return;

            const spacing = typeof ts.options === 'function' ? (ts.options().barSpacing || 6) : 6;
            const barW = Math.max(3, Math.min(18, spacing * 0.72));
            const left = x - barW / 2;

            const isLight = typeof isChartLightTheme === 'function' ? isChartLightTheme() : false;
            ctx.save();
            ctx.fillStyle = isLight ? 'rgba(2, 132, 199, 0.16)' : 'rgba(56, 189, 248, 0.22)';
            ctx.fillRect(left, topY, barW, h);

            ctx.strokeStyle = isLight ? 'rgba(2, 132, 199, 0.85)' : 'rgba(56, 189, 248, 0.80)';
            ctx.lineWidth = 1;
            ctx.setLineDash([2, 2]);
            ctx.strokeRect(left + 0.5, topY + 0.5, Math.max(1, barW - 1), Math.max(1, h - 1));

            // Crisp horizontal projection cap
            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.strokeStyle = isLight ? '#0369a1' : '#7dd3fc';
            ctx.lineWidth = 1.75;
            ctx.moveTo(left - 1, topY);
            ctx.lineTo(left + barW + 1, topY);
            ctx.stroke();
            ctx.restore();
        }
    }

    class VolumeCandlesPrimitive {
        constructor(getDataFn) {
            this._getData = getDataFn;
            this._chart = null;
            this._series = null;
            this._requestUpdate = null;
            this._paneViews = [{
                zOrder: () => 'normal',
                renderer: () => ({
                    draw: (target) => {
                        if (!target || typeof target.useMediaCoordinateSpace !== 'function') return;
                        target.useMediaCoordinateSpace(scope => this._render(scope.context));
                    }
                })
            }];
        }
        attached({ chart, series, requestUpdate }) {
            this._chart = chart;
            this._series = series;
            this._requestUpdate = requestUpdate;
        }
        detached() { this._chart = null; this._series = null; this._requestUpdate = null; }
        paneViews() { return this._paneViews; }
        updateAllViews() {}
        requestRedraw() { if (typeof this._requestUpdate === 'function') this._requestUpdate(); }

        _render(ctx) {
            if (!ctx || !this._chart || !this._series) return;
            const info = this._getData ? this._getData() : null;
            if (!info || !info.active || !Array.isArray(info.candles) || info.candles.length === 0) return;

            const candles = info.candles;
            const ts = this._chart.timeScale();
            const range = ts.getVisibleLogicalRange();
            if (!range) return;
            const startIdx = Math.max(0, Math.floor(range.from) - 2);
            const endIdx = Math.min(candles.length - 1, Math.ceil(range.to) + 2);

            let barSpacing = 8;
            if (endIdx > startIdx) {
                const x1 = ts.timeToCoordinate(candles[startIdx].time);
                const x2 = ts.timeToCoordinate(candles[startIdx + 1].time);
                if (x1 !== null && x2 !== null) barSpacing = Math.max(3, Math.abs(x2 - x1));
            }

            ctx.save();
            for (let i = startIdx; i <= endIdx; i++) {
                const c = candles[i];
                const x = ts.timeToCoordinate(c.time);
                const yO = this._series.priceToCoordinate(c.open);
                const yH = this._series.priceToCoordinate(c.high);
                const yL = this._series.priceToCoordinate(c.low);
                const yC = this._series.priceToCoordinate(c.close);
                if (x === null || yO === null || yH === null || yL === null || yC === null) continue;

                // 20-bar prior avg volume
                let avgV = 0, cnt = 0;
                for (let j = Math.max(0, i - 20); j < i; j++) { avgV += (candles[j].volume || 0); cnt++; }
                avgV = cnt > 0 ? avgV / cnt : (c.volume || 1);
                const rvol = avgV > 0 ? (c.volume || 0) / avgV : 1;

                const isUp = c.close >= c.open;
                let maxDownVol = 0;
                for (let j = Math.max(0, i - 10); j < i; j++) {
                    if (candles[j].close < candles[j].open) maxDownVol = Math.max(maxDownVol, candles[j].volume || 0);
                }
                const isPocketPivot = isUp && maxDownVol > 0 && (c.volume || 0) > maxDownVol && rvol >= 1.1;
                const isVdu = rvol < 0.55;
                const isSurge = rvol >= 2.0;

                let color = isUp ? '#10b981' : '#ef4444';
                if (isPocketPivot) color = '#38bdf8';
                else if (isSurge && isUp) color = '#22c55e';
                else if (isVdu) color = '#64748b';

                const scaleFactor = Math.max(0.28, Math.min(1.15, 0.35 + rvol * 0.38));
                const bodyW = Math.max(2, Math.min(barSpacing * 0.92, barSpacing * scaleFactor));

                // Wick
                ctx.beginPath();
                ctx.strokeStyle = color;
                ctx.lineWidth = 1;
                ctx.moveTo(x, yH);
                ctx.lineTo(x, yL);
                ctx.stroke();

                // Body
                const top = Math.min(yO, yC);
                const h = Math.max(1.5, Math.abs(yC - yO));
                ctx.fillStyle = color;
                ctx.fillRect(x - bodyW / 2, top, bodyW, h);
            }
            ctx.restore();
        }
    }

    // ==================== COMPATIBILITY HELPER FOR LIGHTWEIGHT CHARTS ====================
    function createSeriesSafe(chart, type, options) {
        const lc = window.LightweightCharts;
        if (lc && lc[type + 'Series'] && typeof chart.addSeries === 'function') {
            return chart.addSeries(lc[type + 'Series'], options);
        }
        const legacy = 'add' + type + 'Series';
        if (typeof chart[legacy] === 'function') {
            return chart[legacy](options);
        }
        return null;
    }

    function setMarkersSafe(series, existingPlugin, markers) {
        try {
            if (existingPlugin && typeof existingPlugin.setMarkers === 'function') {
                existingPlugin.setMarkers(markers);
                return existingPlugin;
            }
            if (window.LightweightCharts && typeof window.LightweightCharts.createSeriesMarkers === 'function') {
                return window.LightweightCharts.createSeriesMarkers(series, markers);
            }
            if (typeof series.setMarkers === 'function') {
                series.setMarkers(markers);
                return null;
            }
        } catch (_) {}
        return existingPlugin;
    }

    // ==================== GLOBAL WORKSPACE STATE ====================
    const savedPrefs = safeReadJson(PREFS_KEY, {});
    const state = {
        isInitialized: false,
        ticker: cleanSym(getTickerFromURL() || savedPrefs.ticker || 'RELIANCE'),
        interval: savedPrefs.interval || '1d',
        range: savedPrefs.range || '5y',
        chartType: savedPrefs.chartType || 'candles',
        scaleMode: savedPrefs.scaleMode || 'normal', // 'normal' | 'log' | 'percent'
        layoutMode: savedPrefs.layoutMode || '1',    // '1' | '2v' | '2h' | '4'
        activePaneIndex: 0,
        sync: {
            symbol: savedPrefs.sync?.symbol !== false,
            crosshair: savedPrefs.sync?.crosshair !== false,
            time: !!savedPrefs.sync?.time
        },
        activeDrawer: savedPrefs.activeDrawer !== undefined ? savedPrefs.activeDrawer : 'watchlist',
        indicators: { ...DEFAULT_INDICATORS, ...(savedPrefs.indicators || {}) },
        compareSymbols: [],
        panes: [],
        dataCache: new Map(), // bounded LRU (CHART_LRU_MAX = 25)
        inFlightPrefetch: new Set(),
        prefetchTimer: null,
        drawingManager: null,
        avwapPickMode: false,
        replay: {
            active: false,
            pickingBar: false,
            playing: false,
            timer: null,
            speedMs: 650,
            cutIndex: 0,
            fullData: null
        },
        // Right drawer & shared data
        watchlistLists: [],
        wlListsFetchedAt: 0,
        activeWatchlistId: null,
        watchlistSections: [], // [{ id, name, tickers: string[] }]
        watchlistItems: [], // { ticker, close, change_pct, ... }
        watchlistTickers: [],
        wlStrongStartOnly: false,
        wlFlagFilter: 'all', // 'all' | 'red' | 'blue' | 'green' | 'amber' | 'purple' | 'cyan'
        wlColorFlags: loadJsonMapSafe(WL_FLAGS_KEY, {}), // sym -> flagKey
        wlCollapsedSections: new Set(Array.isArray(loadJsonMapSafe(WL_COLLAPSED_KEY, [])) ? loadJsonMapSafe(WL_COLLAPSED_KEY, []) : []),
        wlLoadSeq: 0,
        wlAbortCtrl: null,
        wlQuoteAbortCtrl: null,
        wlQuoteCache: new Map(), // sym -> { close, open, high, low, prev_close, prev_high, volume, avg_vol_20d, gap_pct, change_pct, _ts }
        wlItemsCache: new Map(), // wlId -> { tickers: string[], ts: number }
        open15mCache: new Map(), // sym -> { open15mVol, avgVol20d, open15mVolPct, source, tradeDate, ts }
        lastStrongStartEval: null,
        rsBenchmarkMode: savedPrefs.rsBenchmarkMode || 'auto', // 'auto' | 'nifty50' | 'midcap150' | 'smallcap250' | 'nifty500' | 'sector'
        adjusted: savedPrefs.adjusted !== false, // Default true: split/bonus/demerger adjusted prices (read-time; drawings never mutated)
        alerts: [],
        openJournalTrades: [],
        sizerPreviewLines: [],
        sizerPreviewActive: false,
        intelCache: new Map(),
        eventsCache: new Map(), // sym -> { ts, data }
        aiCache: new Map(),
        // Live polling
        pollTimer: null,
        isPolling: false,
        fullSyncCounter: 0,
        lastPrice: null,
        clockTimer: null,
        // Context menu target
        ctxState: { price: null, time: null, paneIdx: 0 },
        // Search modal state
        searchItems: [],
        searchHighlight: 0,
        indCategory: 'all'
    };

    function savePrefs() {
        safeWriteJson(PREFS_KEY, {
            ticker: state.ticker,
            interval: state.interval,
            range: state.range,
            chartType: state.chartType,
            scaleMode: state.scaleMode,
            layoutMode: state.layoutMode,
            sync: state.sync,
            activeDrawer: state.activeDrawer,
            indicators: state.indicators,
            rsBenchmarkMode: state.rsBenchmarkMode,
            adjusted: state.adjusted !== false
        });
    }

    function getActivePane() {
        return state.panes[state.activePaneIndex] || state.panes[0] || null;
    }

    // ==================== TOAST NOTIFICATIONS ====================
    function showToast(msg, type = 'info') {
        const existing = document.querySelector('.mc-toast');
        if (existing) existing.remove();
        const el = document.createElement('div');
        el.className = `mc-toast ${type}`;
        el.textContent = msg;
        document.body.appendChild(el);
        setTimeout(() => { if (el.parentNode) el.remove(); }, 2800);
    }

    // ==================== AVWAP STORAGE HELPERS ====================
    function getAvwapKey(sym, tf) { return `${cleanSym(sym)}__${tf}`; }
    function getAvwapAnchors(sym, tf) {
        const all = safeReadJson(AVWAP_KEY, {});
        const list = all[getAvwapKey(sym, tf)];
        return Array.isArray(list) ? list : [];
    }
    function setAvwapAnchors(sym, tf, anchors) {
        const all = safeReadJson(AVWAP_KEY, {});
        all[getAvwapKey(sym, tf)] = anchors;
        safeWriteJson(AVWAP_KEY, all);
    }

    // ==================== PANE CONTROLLER (Supports 1 / 2V / 2H / 4 Multi-Chart) ====================
    class PaneController {
        constructor(index, symbol, interval, range) {
            this.index = index;
            this.symbol = cleanSym(symbol);
            this.interval = interval;
            this.range = range;
            this.data = null;
            this.displayCandles = [];
            this.vpvrProfile = null;
            this.latestMetrics = {};

            this.el = null;
            this.mainWrap = null;
            this.mainTarget = null;
            this.legendRow1 = null;
            this.legendInds = null;
            this.loadingEl = null;
            this.subpanesWrap = null;

            this.mainChart = null;
            this.mainSeries = null;
            this.volumeSeries = null;
            this.volumeSmaSeries = null;
            this.overlaySeries = {};
            this.avwapSeries = [];
            this.compareSeries = new Map();
            this.markersPlugin = null;
            this.vpvrPrimitive = null;
            this.volCandlesPrimitive = null;
            this.projectedVolPrimitive = null;
            this.rsNhMarkersPlugin = null;
            this.volSigMap = new Map();
            this.volSummary = null;
            this.projectedVolInfo = null;
            this.rsNhState = null;
            this.extensionSeries = new Map();
            this.eventsData = null;
            this.eventRail = null;
            this.eventPopover = null;
            this.legendExt = null;
            this.volHudEl = null;
            this._eventRaf = null;
            this.keyPriceLines = [];
            this.alertPriceLines = [];
            this.sizerPriceLines = [];

            // Subpane charts
            this.subCharts = {}; // key: 'mansfieldRs' | 'rsi' | 'macd' -> { el, chart, series, valEl }
            this._isSyncingRange = false;
            this._resizeObserver = null;
        }

        mount(gridEl) {
            const pane = document.createElement('div');
            pane.className = 'mc-pane' + (this.index === state.activePaneIndex ? ' is-active' : '');
            pane.dataset.paneIndex = String(this.index);
            pane.innerHTML = `
                <div class="mc-pane-main">
                    <div class="mc-chart-render-target"></div>
                    <div class="mc-canvas-legend">
                        <div class="mc-canvas-legend-row1"></div>
                        <div class="mc-canvas-legend-indicators"></div>
                        <div class="mc-canvas-legend-ext mc-ext-hud hidden"></div>
                    </div>
                    <div class="mc-event-rail hidden" aria-label="Earnings and Splits Events"></div>
                    <div class="mc-event-popover" role="tooltip"></div>
                    <div class="mc-loading-overlay hidden">
                        <div class="mc-spinner"></div>
                        <span class="mc-loading-label">Loading ${escapeHtml(this.symbol)} (${escapeHtml(String(this.interval || '1d').toUpperCase())})...</span>
                    </div>
                </div>
                <div class="mc-canvas-vol-hud svpp-hud svpp-hud-docked hidden"></div>
                <div class="mc-subpanes-wrap"></div>
            `;
            gridEl.appendChild(pane);

            this.el = pane;
            this.mainWrap = pane.querySelector('.mc-pane-main');
            this.mainTarget = pane.querySelector('.mc-chart-render-target');
            this.legendRow1 = pane.querySelector('.mc-canvas-legend-row1');
            this.legendInds = pane.querySelector('.mc-canvas-legend-indicators');
            this.legendExt = pane.querySelector('.mc-canvas-legend-ext');
            this.volHudEl = pane.querySelector('.mc-canvas-vol-hud');
            this.eventRail = pane.querySelector('.mc-event-rail');
            this.eventPopover = pane.querySelector('.mc-event-popover');
            this.loadingEl = pane.querySelector('.mc-loading-overlay');
            this.subpanesWrap = pane.querySelector('.mc-subpanes-wrap');

            pane.addEventListener('mousedown', () => {
                if (this.index !== state.activePaneIndex) {
                    setActivePane(this.index);
                }
            });

            // Right-click TradingView context menu
            this.mainWrap.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                if (this.index !== state.activePaneIndex) {
                    setActivePane(this.index);
                }
                openChartContextMenu(e, this);
            });

            this._initMainChart();
            this._setupResize();
        }

        _initMainChart() {
            if (!window.LightweightCharts || !this.mainTarget) return;
            const rect = this.mainTarget.getBoundingClientRect();
            const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
            const pad2 = (n) => String(n).padStart(2, '0');
            const parseBusinessParts = (t) => {
                if (typeof t === 'string') {
                    const m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
                    if (m) return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
                } else if (t && typeof t === 'object' && t.year != null) {
                    return { year: Number(t.year), month: Number(t.month), day: Number(t.day) };
                }
                return null;
            };
            const formatIstCrosshairTime = (time) => {
                if (typeof time === 'number' && Number.isFinite(time)) {
                    const d = new Date(time * 1000 + 19800000); // UTC+5:30 (IST)
                    const dd = pad2(d.getUTCDate());
                    const mon = MONTHS[d.getUTCMonth()];
                    const yy = String(d.getUTCFullYear()).slice(-2);
                    const hh = pad2(d.getUTCHours());
                    const mm = pad2(d.getUTCMinutes());
                    return `${dd} ${mon} '${yy}  ${hh}:${mm} IST`;
                }
                const bp = parseBusinessParts(time);
                if (bp) {
                    return `${pad2(bp.day)} ${MONTHS[(bp.month - 1) % 12] || ''} '${String(bp.year).slice(-2)}`;
                }
                return String(time ?? '');
            };
            const formatIstTickMark = (time, tickMarkType) => {
                if (typeof time === 'number' && Number.isFinite(time)) {
                    const d = new Date(time * 1000 + 19800000); // UTC+5:30 (IST)
                    if (tickMarkType === 0) return String(d.getUTCFullYear());
                    if (tickMarkType === 1) return MONTHS[d.getUTCMonth()];
                    if (tickMarkType === 2) return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
                    if (tickMarkType === 4) return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`;
                    return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
                }
                const bp = parseBusinessParts(time);
                if (bp) {
                    if (tickMarkType === 0) return String(bp.year);
                    if (tickMarkType === 1) return MONTHS[(bp.month - 1) % 12] || '';
                    return String(bp.day);
                }
                return '';
            };

            const themeOpts = getChartThemeOptions(false);
            this.mainChart = window.LightweightCharts.createChart(this.mainTarget, {
                width: Math.max(200, rect.width || 600),
                height: Math.max(160, rect.height || 400),
                layout: themeOpts.layout,
                localization: {
                    timeFormatter: formatIstCrosshairTime
                },
                grid: themeOpts.grid,
                crosshair: {
                    mode: window.LightweightCharts.CrosshairMode ? window.LightweightCharts.CrosshairMode.Normal : 0,
                    vertLine: themeOpts.crosshair.vertLine,
                    horzLine: themeOpts.crosshair.horzLine
                },
                rightPriceScale: {
                    borderColor: themeOpts.borderColor,
                    scaleMargins: { top: 0.13, bottom: 0.20 },
                    mode: this._getPriceScaleModeNum()
                },
                timeScale: {
                    borderColor: themeOpts.borderColor,
                    timeVisible: isIntradayInterval(this.interval),
                    secondsVisible: false,
                    rightOffset: 8,
                    tickMarkFormatter: formatIstTickMark
                }
            });

            this._buildMainSeries();

            // Volume histogram at bottom 20%
            this.volumeSeries = createSeriesSafe(this.mainChart, 'Histogram', {
                priceFormat: { type: 'volume' },
                priceScaleId: 'volume',
                lastValueVisible: false,
                priceLineVisible: false
            });
            if (this.volumeSeries) {
                try {
                    this.mainChart.priceScale('volume').applyOptions({
                        scaleMargins: { top: 0.80, bottom: 0 }
                    });
                } catch (_) {}
                if (typeof this.volumeSeries.attachPrimitive === 'function') {
                    this.projectedVolPrimitive = new ProjectedVolumePrimitive(() => ({
                        enabled: !!state.indicators.enhancedVolume && !state.replay.active,
                        projected: this.projectedVolInfo
                    }));
                    this.volumeSeries.attachPrimitive(this.projectedVolPrimitive);
                }
            }

            this.volumeSmaSeries = createSeriesSafe(this.mainChart, 'Line', {
                color: themeOpts.volumeSmaColor,
                lineWidth: 1.5,
                priceScaleId: 'volume',
                lastValueVisible: false,
                priceLineVisible: false,
                crosshairMarkerVisible: false
            });

            // Crosshair scrub -> update in-canvas legend + sync across panes
            this.mainChart.subscribeCrosshairMove((param) => {
                this._handleCrosshair(param);
                if (state.sync.crosshair && param && param.time != null) {
                    syncCrosshairFrom(this.index, param.time);
                }
                if (this.index === state.activePaneIndex && window.__mcProHooks?.onCrosshairMove) {
                    try { window.__mcProHooks.onCrosshairMove(this, param); } catch (_) {}
                }
            });

            // Visible range change -> refresh VPVR + sync subpanes + re-project Event Rail + optional multi-pane time sync
            this.mainChart.timeScale().subscribeVisibleLogicalRangeChange((logicalRange) => {
                if (!logicalRange) return;
                this._syncSubpanesRange(logicalRange);
                this._scheduleEventRailUpdate();
                if (state.indicators.vpvr) this._recomputeVisibleVPVR();
                if (state.sync.time && !this._isSyncingRange) {
                    syncTimeRangeFrom(this.index, logicalRange);
                }
                if (this.index === state.activePaneIndex && window.__mcProHooks?.onVisibleRangeChange) {
                    try { window.__mcProHooks.onVisibleRangeChange(this, logicalRange); } catch (_) {}
                }
            });

            // Chart Click -> AVWAP bar-pick or Replay cut-bar selection
            this.mainChart.subscribeClick((param) => {
                if (!param || param.time == null) return;
                if (state.avwapPickMode && this.index === state.activePaneIndex) {
                    addAnchoredVWAP(param.time, `Bar ${formatShortTime(param.time)}`);
                    setPickBanner(false);
                    state.avwapPickMode = false;
                } else if (state.replay.pickingBar && this.index === state.activePaneIndex) {
                    startReplayAtTime(param.time);
                }
            });
        }

        _getPriceScaleModeNum() {
            const pm = window.LightweightCharts?.PriceScaleMode;
            if (state.compareSymbols.length > 0 || state.scaleMode === 'percent') return pm ? pm.Percentage : 2;
            if (state.scaleMode === 'log') return pm ? pm.Logarithmic : 1;
            return pm ? pm.Normal : 0;
        }

        applyScaleMode() {
            if (!this.mainChart) return;
            try {
                this.mainChart.priceScale('right').applyOptions({
                    mode: this._getPriceScaleModeNum()
                });
            } catch (_) {}
        }

        resetPriceScale() {
            if (!this.mainChart) return;
            try {
                const rightScale = this.mainChart.priceScale('right');
                if (rightScale) {
                    // Toggle autoScale to force LightweightCharts to discard any prior manual/stale Y-axis range
                    rightScale.applyOptions({ autoScale: false });
                    rightScale.applyOptions({
                        autoScale: true,
                        mode: this._getPriceScaleModeNum(),
                        scaleMargins: { top: 0.13, bottom: 0.20 }
                    });
                    if (typeof rightScale.setAutoScale === 'function') {
                        rightScale.setAutoScale(true);
                    }
                }
                const volScale = this.mainChart.priceScale('volume');
                if (volScale) {
                    volScale.applyOptions({
                        autoScale: true,
                        scaleMargins: { top: 0.80, bottom: 0 }
                    });
                }
                Object.values(this.subCharts || {}).forEach(sc => {
                    try {
                        sc?.chart?.priceScale('right')?.applyOptions({ autoScale: true });
                    } catch (_) {}
                });
            } catch (_) {}
        }

        _buildMainSeries() {
            if (!this.mainChart) return;
            if (this.mainSeries) {
                try { this.mainChart.removeSeries(this.mainSeries); } catch (_) {}
                this.mainSeries = null;
                this.markersPlugin = null;
                this.vpvrPrimitive = null;
                this.volCandlesPrimitive = null;
                this.keyPriceLines = [];
                this.alertPriceLines = [];
                this.sizerPriceLines = [];
            }

            const t = state.chartType;
            if (t === 'bars') {
                this.mainSeries = createSeriesSafe(this.mainChart, 'Bar', {
                    upColor: '#10b981',
                    downColor: '#ef4444',
                    thinBars: false
                });
            } else if (t === 'line') {
                this.mainSeries = createSeriesSafe(this.mainChart, 'Line', {
                    color: '#38bdf8',
                    lineWidth: 2
                });
            } else if (t === 'area') {
                this.mainSeries = createSeriesSafe(this.mainChart, 'Area', {
                    lineColor: '#3b82f6',
                    topColor: 'rgba(59, 130, 246, 0.28)',
                    bottomColor: 'rgba(59, 130, 246, 0.02)',
                    lineWidth: 2
                });
            } else if (t === 'hollow') {
                this.mainSeries = createSeriesSafe(this.mainChart, 'Candlestick', {
                    upColor: 'rgba(9, 13, 22, 0.01)',
                    downColor: '#ef4444',
                    borderUpColor: '#10b981',
                    borderDownColor: '#ef4444',
                    wickUpColor: '#10b981',
                    wickDownColor: '#ef4444'
                });
            } else if (t === 'volcandles') {
                // Transparent native candles so our VolumeCandlesPrimitive draws RVOL-scaled bodies cleanly while keeping price scale + crosshair
                this.mainSeries = createSeriesSafe(this.mainChart, 'Candlestick', {
                    upColor: 'rgba(16,185,129,0.01)',
                    downColor: 'rgba(239,68,68,0.01)',
                    borderVisible: false,
                    wickVisible: false
                });
            } else {
                // Standard Candles & Heikin Ashi
                this.mainSeries = createSeriesSafe(this.mainChart, 'Candlestick', {
                    upColor: '#10b981',
                    downColor: '#ef4444',
                    borderUpColor: '#10b981',
                    borderDownColor: '#ef4444',
                    wickUpColor: '#10b981',
                    wickDownColor: '#ef4444'
                });
            }

            if (this.mainSeries && typeof this.mainSeries.attachPrimitive === 'function') {
                this.vpvrPrimitive = new VPVRPrimitive(() => ({
                    enabled: !!state.indicators.vpvr,
                    profile: this.vpvrProfile
                }));
                this.mainSeries.attachPrimitive(this.vpvrPrimitive);

                this.volCandlesPrimitive = new VolumeCandlesPrimitive(() => ({
                    active: state.chartType === 'volcandles',
                    candles: this.displayCandles
                }));
                this.mainSeries.attachPrimitive(this.volCandlesPrimitive);
            }

            // Re-bind DrawingManager if this is the active primary pane
            if (this.index === state.activePaneIndex && state.drawingManager && this.mainSeries) {
                state.drawingManager.attachToSeries(this.mainSeries);
            }
        }

        _setupResize() {
            if (typeof ResizeObserver === 'undefined' || !this.el) return;
            this._resizeObserver = new ResizeObserver(() => this.resize());
            this._resizeObserver.observe(this.el);
        }

        resize() {
            if (this.mainChart && this.mainTarget) {
                const r = this.mainTarget.getBoundingClientRect();
                if (r.width > 10 && r.height > 10) {
                    this.mainChart.applyOptions({ width: Math.floor(r.width), height: Math.floor(r.height) });
                }
            }
            Object.values(this.subCharts).forEach(sc => {
                if (sc && sc.chart && sc.target) {
                    const sr = sc.target.getBoundingClientRect();
                    if (sr.width > 10 && sr.height > 10) {
                        sc.chart.applyOptions({ width: Math.floor(sr.width), height: Math.floor(sr.height) });
                    }
                }
            });
            if (this.index === state.activePaneIndex && state.drawingManager) {
                state.drawingManager.requestRedraw();
            }
            this._scheduleEventRailUpdate();
        }

        setLoading(isLoading) {
            if (!this.loadingEl) return;
            const text = `Loading ${this.symbol} (${String(this.interval || '1d').toUpperCase()})...`;
            const labelEl = this.loadingEl.querySelector('.mc-loading-label') || this.loadingEl.querySelector(':scope > span');
            if (labelEl) labelEl.textContent = text;
            const srEl = this.loadingEl.querySelector('.sk-orbit__sr');
            if (srEl) srEl.textContent = text;
            this.loadingEl.classList.toggle('hidden', !isLoading);
        }

        renderData(data, options = {}) {
            this.data = data;
            if (!data || !Array.isArray(data.candles) || data.candles.length === 0) {
                this.displayCandles = [];
                this._renderLegend(null);
                return;
            }

            const rawCandles = data.candles;
            this.displayCandles = rawCandles;

            if (this.mainChart) {
                this.mainChart.timeScale().applyOptions({
                    timeVisible: isIntradayInterval(this.interval)
                });
            }

            // 1. Feed Main Series
            const t = state.chartType;
            const feed = t === 'heikin' ? toHeikinAshi(rawCandles) : rawCandles;
            if (this.mainSeries) {
                if (t === 'line' || t === 'area') {
                    this.mainSeries.setData(feed.map(c => ({ time: c.time, value: c.close })));
                } else {
                    this.mainSeries.setData(feed);
                }
            }

            // 2. Feed Simple Volume with Pocket Pivots (Vol MA + PP / VDU / HVE / HV1 + Intraday Projected Ghost Bar + Stats HUD)
            this._refreshVolumeLayer(rawCandles);

            // 2b. Compute ATR / EMA Extension series for HUD
            this.extensionSeries = computeExtensionSeries(rawCandles, data.stock_info, this.interval);

            // 3. Overlays (EMA, SMA, BB, KC, Supertrend, VWAP, AVWAP, VPVR)
            this._renderOverlays(rawCandles);

            // 4. Signal Markers (EP / Surge / PP / TTM Squeeze)
            this._renderSignals(rawCandles, data);

            // 5. Key Price Levels + Live Alerts + 1R Sizer Lines
            this._renderKeyLevels(rawCandles, data);
            this.renderAlerts();
            if (this.index === state.activePaneIndex && state.sizerPreviewActive) {
                renderSizerPreviewLines();
            }

            // 6. Synced Subpanes (Mansfield RS + RS-NH Before Price, RSI 14, MACD 12/26/9)
            this._renderSubpanes(rawCandles, data);

            // 7. Symbol Comparison Overlays
            this.renderCompareOverlays();

            // 8. Scale + Fit (always re-enable autoScale when loading a new symbol/timeframe/range)
            this.applyScaleMode();
            if (!options.preserveRange && this.mainChart) {
                this.resetPriceScale();
                const count = rawCandles.length;
                const defaultBars = this.interval === '1d' ? 140 : (this.interval === '1wk' ? 110 : 120);
                if (count > defaultBars) {
                    this.mainChart.timeScale().setVisibleLogicalRange({ from: count - defaultBars, to: count + 6 });
                } else {
                    this.mainChart.timeScale().fitContent();
                }
                this.resetPriceScale();
                const symSnap = this.symbol;
                requestAnimationFrame(() => {
                    if (this.symbol !== symSnap || !this.mainChart) return;
                    this.resetPriceScale();
                    if (this.volCandlesPrimitive) this.volCandlesPrimitive.requestRedraw();
                });
            }

            this._recomputeVisibleVPVR();
            this._renderLegend(null);
            this._scheduleEventRailUpdate();
            if (this.volCandlesPrimitive) this.volCandlesPrimitive.requestRedraw();
            if (this.index === state.activePaneIndex && window.__mcProHooks?.onPaneRendered) {
                try { window.__mcProHooks.onPaneRendered(this, data); } catch (_) {}
            }
        }

        _refreshVolumeLayer(candlesArg) {
            const rawCandles = candlesArg || this.displayCandles;
            if (!Array.isArray(rawCandles) || !rawCandles.length) return;
            const volProfile = computeEnhancedVolumeProfile(rawCandles, this.interval, !!state.indicators.enhancedVolume, !!state.replay.active);
            this.volSigMap = volProfile.sigMap;
            this.volSummary = volProfile.summary || null;
            this.projectedVolInfo = volProfile.projected;
            if (this.volumeSeries) {
                this.volumeSeries.setData(volProfile.bars);
            }
            if (this.volumeSmaSeries) {
                const pal = volProfile.palette;
                const lineColor = pal
                    ? (state.indicators.enhancedVolume ? pal.maLine : pal.maLineStd)
                    : (state.indicators.enhancedVolume ? 'rgba(226, 232, 240, 0.74)' : 'rgba(148, 163, 184, 0.44)');
                this.volumeSmaSeries.applyOptions({
                    color: lineColor,
                    lineWidth: state.indicators.enhancedVolume ? 1.5 : 1
                });
                this.volumeSmaSeries.setData(volProfile.maPoints);
            }
            if (this.projectedVolPrimitive) {
                this.projectedVolPrimitive.requestRedraw();
            }
            this._renderVolumeHud(null);
        }

        _renderVolumeHud(bar) {
            if (!this.volHudEl) return;
            const sv = window.MomentumSimpleVolume;
            if (!sv || !this.volSummary) {
                this.volHudEl.classList.add('hidden');
                this.volHudEl.innerHTML = '';
                return;
            }
            const cfg = sv.getSettings();
            if (!cfg.showStatsHud) {
                this.volHudEl.classList.add('hidden');
                this.volHudEl.innerHTML = '';
                return;
            }
            const barSig = bar ? this.volSigMap.get(String(bar.time)) : null;
            const html = sv.renderHudHtml(this.volSummary, barSig, { compact: false, settings: cfg });
            if (!html) {
                this.volHudEl.classList.add('hidden');
                this.volHudEl.innerHTML = '';
                return;
            }
            this.volHudEl.innerHTML = html;
            this.volHudEl.classList.remove('hidden');
        }

        _clearOverlays() {
            Object.values(this.overlaySeries).forEach(s => {
                try { if (s && this.mainChart) this.mainChart.removeSeries(s); } catch (_) {}
            });
            this.overlaySeries = {};
            this.avwapSeries.forEach(s => {
                try { if (s && this.mainChart) this.mainChart.removeSeries(s); } catch (_) {}
            });
            this.avwapSeries = [];
        }

        _addOverlayLine(key, points, opts) {
            if (!this.mainChart || !points || points.length === 0) return null;
            const s = createSeriesSafe(this.mainChart, 'Line', {
                lineWidth: 1.5,
                lastValueVisible: false,
                priceLineVisible: false,
                crosshairMarkerVisible: false,
                ...opts
            });
            if (s) {
                s.setData(points);
                this.overlaySeries[key] = s;
                this.latestMetrics[key] = points[points.length - 1].value;
            }
            return s;
        }

        _renderOverlays(candles) {
            this._clearOverlays();
            this.latestMetrics = {};
            const ind = state.indicators;

            if (ind.ema10) this._addOverlayLine('ema10', calculateEMA(candles, 10), { color: '#fbbf24', lineWidth: 1.25 });
            if (ind.ema21) this._addOverlayLine('ema21', calculateEMA(candles, 21), { color: '#06b6d4', lineWidth: 1.5 });
            if (ind.ema50) this._addOverlayLine('ema50', calculateEMA(candles, 50), { color: '#a855f7', lineWidth: 1.6 });
            if (ind.ema200) this._addOverlayLine('ema200', calculateEMA(candles, 200), { color: '#94a3b8', lineWidth: 1.8 });

            if (ind.sma20) this._addOverlayLine('sma20', calculateSMA(candles, 20), { color: '#38bdf8', lineWidth: 1.25, lineStyle: 2 });
            if (ind.sma50) this._addOverlayLine('sma50', calculateSMA(candles, 50), { color: '#c084fc', lineWidth: 1.5, lineStyle: 2 });
            if (ind.sma150) this._addOverlayLine('sma150', calculateSMA(candles, 150), { color: '#fb923c', lineWidth: 1.5 });
            if (ind.sma200) this._addOverlayLine('sma200', calculateSMA(candles, 200), { color: '#cbd5e1', lineWidth: 1.8 });

            if (ind.bb) {
                const bb = calculateBollingerBands(candles, 20, 2);
                this._addOverlayLine('bb_up', bb.upper, { color: 'rgba(96, 165, 250, 0.72)', lineWidth: 1 });
                this._addOverlayLine('bb_mid', bb.mid, { color: 'rgba(96, 165, 250, 0.45)', lineWidth: 1, lineStyle: 2 });
                this._addOverlayLine('bb_lo', bb.lower, { color: 'rgba(96, 165, 250, 0.72)', lineWidth: 1 });
            }

            if (ind.kc) {
                const kc = calculateKeltnerChannels(candles, 20, 1.5);
                this._addOverlayLine('kc_up', kc.upper, { color: 'rgba(244, 114, 182, 0.65)', lineWidth: 1, lineStyle: 2 });
                this._addOverlayLine('kc_lo', kc.lower, { color: 'rgba(244, 114, 182, 0.65)', lineWidth: 1, lineStyle: 2 });
            }

            if (ind.supertrend) {
                const st = calculateSupertrend(candles, 10, 3);
                if (st.length > 0) {
                    this._addOverlayLine('supertrend', st.map(p => ({ time: p.time, value: p.value, color: p.color })), { lineWidth: 2 });
                    const last = st[st.length - 1];
                    this.latestMetrics.supertrend = last.value;
                    this.latestMetrics.supertrendDir = last.dir === 1 ? 'BULLISH' : 'BEARISH';
                }
            }

            if (ind.vwap && isIntradayInterval(this.interval)) {
                this._addOverlayLine('vwap', calculateVWAP(candles), { color: '#f97316', lineWidth: 1.75 });
            }

            // Anchored VWAPs for this symbol & interval
            const anchors = getAvwapAnchors(this.symbol, this.interval);
            const avColors = ['#f59e0b', '#ec4899', '#22d3ee', '#a3e635'];
            anchors.forEach((anc, idx) => {
                const pts = calculateAnchoredVWAP(candles, anc.anchorTime);
                if (pts.length > 0 && this.mainChart) {
                    const s = createSeriesSafe(this.mainChart, 'Line', {
                        color: avColors[idx % avColors.length],
                        lineWidth: 1.75,
                        lineStyle: 0,
                        lastValueVisible: true,
                        priceLineVisible: false,
                        crosshairMarkerVisible: false
                    });
                    if (s) {
                        s.setData(pts);
                        this.avwapSeries.push(s);
                        anc.latestValue = pts[pts.length - 1].value;
                    }
                }
            });
            if (this.index === state.activePaneIndex) updateAvwapBarUI(anchors);
        }

        _recomputeVisibleVPVR() {
            if (!state.indicators.vpvr || !this.mainChart || !this.displayCandles.length) {
                this.vpvrProfile = null;
                if (this.vpvrPrimitive) this.vpvrPrimitive.requestRedraw();
                return;
            }
            const lr = this.mainChart.timeScale().getVisibleLogicalRange();
            let slice = this.displayCandles;
            if (lr) {
                const from = Math.max(0, Math.floor(lr.from));
                const to = Math.min(this.displayCandles.length - 1, Math.ceil(lr.to));
                if (to - from >= 5) slice = this.displayCandles.slice(from, to + 1);
            }
            this.vpvrProfile = calculateVPVR(slice, 30);
            if (this.vpvrPrimitive) this.vpvrPrimitive.requestRedraw();
        }

        _renderSignals(candles, data) {
            if (!this.mainSeries) return;
            if (!state.indicators.signals) {
                this.markersPlugin = setMarkersSafe(this.mainSeries, this.markersPlugin, []);
                return;
            }
            const markers = [];
            const candleTimeSet = new Set(candles.map(c => String(c.time)));

            // Server EP markers
            if (Array.isArray(data?.ep_markers)) {
                data.ep_markers.forEach(m => {
                    if (candleTimeSet.has(String(m.time))) {
                        markers.push({
                            time: m.time,
                            position: 'belowBar',
                            color: '#10b981',
                            shape: 'arrowUp',
                            text: m.label || 'EP'
                        });
                    }
                });
            }

            // Detect Pocket Pivots & Volume Surges on recent 120 bars
            const start = Math.max(20, candles.length - 120);
            for (let i = start; i < candles.length; i++) {
                const c = candles[i];
                const prev = candles[i - 1];
                let avgVol = 0;
                for (let j = i - 20; j < i; j++) avgVol += (candles[j].volume || 0);
                avgVol /= 20;
                const rvol = avgVol > 0 ? (c.volume || 0) / avgVol : 0;
                const chg = prev && prev.close > 0 ? ((c.close - prev.close) / prev.close) * 100 : 0;

                if (rvol >= 2.5 && chg >= 3.5 && c.close > c.open) {
                    markers.push({
                        time: c.time,
                        position: 'belowBar',
                        color: '#22c55e',
                        shape: 'arrowUp',
                        text: `SURGE ${rvol.toFixed(1)}×`
                    });
                }
            }

            // TTM Squeeze dots when both BB and KC are active
            if (state.indicators.bb && state.indicators.kc) {
                const bb = calculateBollingerBands(candles, 20, 2);
                const kc = calculateKeltnerChannels(candles, 20, 1.5);
                const kcUpMap = new Map(kc.upper.map(p => [String(p.time), p.value]));
                const kcLoMap = new Map(kc.lower.map(p => [String(p.time), p.value]));
                for (let i = Math.max(0, bb.upper.length - 60); i < bb.upper.length; i++) {
                    const t = bb.upper[i].time;
                    const ku = kcUpMap.get(String(t));
                    const kl = kcLoMap.get(String(t));
                    if (ku != null && kl != null && bb.upper[i].value < ku && bb.lower[i].value > kl) {
                        markers.push({
                            time: t,
                            position: 'aboveBar',
                            color: '#f472b6',
                            shape: 'circle',
                            text: 'SQZ'
                        });
                    }
                }
            }

            // Sort markers chronologically & deduplicate by time
            const byTime = new Map();
            markers.forEach(m => { if (!byTime.has(String(m.time))) byTime.set(String(m.time), m); });
            const sorted = Array.from(byTime.values()).sort((a, b) => {
                if (typeof a.time === 'number' && typeof b.time === 'number') return a.time - b.time;
                return String(a.time).localeCompare(String(b.time));
            });
            this.markersPlugin = setMarkersSafe(this.mainSeries, this.markersPlugin, sorted);
        }

        _clearKeyLevels() {
            if (!this.mainSeries) return;
            this.keyPriceLines.forEach(l => { try { this.mainSeries.removePriceLine(l); } catch (_) {} });
            this.keyPriceLines = [];
        }

        _renderKeyLevels(candles, data) {
            this._clearKeyLevels();
            if (!this.mainSeries || !state.indicators.levels || !candles.length) return;

            const addLine = (price, title, color, style = 2) => {
                if (!price || !isFinite(price)) return;
                try {
                    const line = this.mainSeries.createPriceLine({
                        price: +Number(price).toFixed(2),
                        color,
                        lineWidth: 1,
                        lineStyle: style,
                        axisLabelVisible: true,
                        title
                    });
                    this.keyPriceLines.push(line);
                } catch (_) {}
            };

            // 52W High
            const slice252 = candles.slice(-252);
            const hi52 = Math.max(...slice252.map(c => c.high));
            addLine(hi52, '52W High', 'rgba(59, 130, 246, 0.7)', 2);

            // True Session PDH / PDL / LoD (accurate on 5m, 15m, 1h, and 1D charts)
            const sess = extractSessionMetrics(candles, isIntradayInterval(this.interval));
            if (sess.prior && sess.prior.high > 0) {
                addLine(sess.prior.high, 'PDH', 'rgba(16, 185, 129, 0.62)', 3);
                addLine(sess.prior.low, 'PDL', 'rgba(239, 68, 68, 0.52)', 3);
            }
            if (isIntradayInterval(this.interval) && sess.today && sess.today.low > 0) {
                addLine(sess.today.low, 'LoD (SL)', 'rgba(245, 158, 11, 0.68)', 2);
            }

            // Open Trade Journal lines for this symbol
            const openTrades = state.openJournalTrades.filter(t => cleanSym(t.symbol || t.ticker) === this.symbol);
            openTrades.forEach(tr => {
                const entry = Number(tr.entry_price || tr.entryPrice);
                const sl = Number(tr.stop_loss || tr.stopLoss);
                const tgt = Number(tr.target_price || tr.targetPrice);
                if (entry > 0) addLine(entry, `OPEN ENTRY`, '#38bdf8', 0);
                if (sl > 0) addLine(sl, `OPEN SL`, '#ef4444', 2);
                if (tgt > 0) addLine(tgt, `OPEN TGT`, '#10b981', 2);
            });
        }

        renderAlerts() {
            if (!this.mainSeries) return;
            this.alertPriceLines.forEach(l => { try { this.mainSeries.removePriceLine(l); } catch (_) {} });
            this.alertPriceLines = [];

            const symAlerts = state.alerts.filter(a => cleanSym(a.symbol) === this.symbol && Number(a.isActive) === 1);
            symAlerts.forEach(a => {
                const price = Number(a.threshold);
                if (!isFinite(price) || price <= 0) return;
                const isUp = String(a.conditionType || '').toUpperCase().includes('ABOVE');
                try {
                    const line = this.mainSeries.createPriceLine({
                        price,
                        color: isUp ? '#f59e0b' : '#f97316',
                        lineWidth: 1.5,
                        lineStyle: 2,
                        axisLabelVisible: true,
                        title: `🔔 ${isUp ? '≥' : '≤'} ₹${price.toFixed(2)}`
                    });
                    this.alertPriceLines.push(line);
                } catch (_) {}
            });
        }

        async renderCompareOverlays() {
            // Remove stale compare series
            for (const [sym, ser] of this.compareSeries.entries()) {
                if (!state.compareSymbols.includes(sym)) {
                    try { if (this.mainChart) this.mainChart.removeSeries(ser); } catch (_) {}
                    this.compareSeries.delete(sym);
                }
            }
            if (state.compareSymbols.length === 0) {
                this.applyScaleMode();
                return;
            }
            this.applyScaleMode();
            for (let idx = 0; idx < state.compareSymbols.length; idx++) {
                const sym = state.compareSymbols[idx];
                const cmpData = await fetchChartDataCached(sym, this.interval, this.range);
                if (!cmpData || !Array.isArray(cmpData.candles) || cmpData.candles.length === 0) continue;
                let ser = this.compareSeries.get(sym);
                if (!ser && this.mainChart) {
                    ser = createSeriesSafe(this.mainChart, 'Line', {
                        color: COMPARE_COLORS[idx % COMPARE_COLORS.length],
                        lineWidth: 1.75,
                        lastValueVisible: true,
                        priceLineVisible: false,
                        title: sym
                    });
                    if (ser) this.compareSeries.set(sym, ser);
                }
                if (ser) {
                    ser.setData(cmpData.candles.map(c => ({ time: c.time, value: c.close })));
                }
            }
        }

        // ---- Synced Subpanes (Mansfield RS, RSI 14, MACD) ----
        _ensureSubpane(key, titleText) {
            if (this.subCharts[key]) {
                const existing = this.subCharts[key];
                if (existing.titleEl) existing.titleEl.textContent = titleText;
                return existing;
            }
            const el = document.createElement('div');
            el.className = 'mc-subpane';
            el.dataset.subpane = key;
            const benchSwitcherHtml = key === 'mansfieldRs'
                ? `<select class="mc-rs-bench-select" title="Switch Mansfield RS Benchmark Index (Auto uses 3-tier cap: Large → Nifty 50, Mid → Midcap 150, Small → Smallcap 250)">
                        <option value="auto">Auto (3-Tier)</option>
                        <option value="nifty50">Nifty 50</option>
                        <option value="midcap150">Midcap 150</option>
                        <option value="smallcap250">Smallcap 250</option>
                        <option value="nifty500">Nifty 500</option>
                        <option value="sector">Sector Index</option>
                   </select>`
                : '';
            el.innerHTML = `
                <div class="mc-subpane-hdr">
                    <span class="mc-subpane-title">
                        <span class="mc-subpane-label">${escapeHtml(titleText)}</span>
                        <span class="mc-subpane-val">--</span>
                        ${benchSwitcherHtml}
                    </span>
                    <button type="button" class="mc-subpane-close" title="Remove ${escapeHtml(titleText)}">×</button>
                </div>
                <div class="mc-subpane-target"></div>
            `;
            this.subpanesWrap.appendChild(el);
            const target = el.querySelector('.mc-subpane-target');
            const titleEl = el.querySelector('.mc-subpane-label');
            const valEl = el.querySelector('.mc-subpane-val');
            const benchSelect = el.querySelector('.mc-rs-bench-select');
            if (benchSelect) {
                benchSelect.value = state.rsBenchmarkMode || 'auto';
                benchSelect.addEventListener('change', (e) => {
                    e.stopPropagation();
                    setRsBenchmarkMode(e.target.value);
                });
                benchSelect.addEventListener('mousedown', (e) => e.stopPropagation());
                benchSelect.addEventListener('click', (e) => e.stopPropagation());
            }
            el.querySelector('.mc-subpane-close').addEventListener('click', () => toggleIndicator(key));

            const rect = target.getBoundingClientRect();
            const subThemeOpts = getChartThemeOptions(true);
            const chart = window.LightweightCharts.createChart(target, {
                width: Math.max(200, rect.width || 600),
                height: Math.max(85, rect.height || 110),
                layout: subThemeOpts.layout,
                grid: subThemeOpts.grid,
                rightPriceScale: { borderColor: subThemeOpts.borderColor },
                timeScale: { visible: false, borderColor: subThemeOpts.borderColor }
            });

            const entry = { el, target, titleEl, valEl, benchSelect, chart, series: {} };
            this.subCharts[key] = entry;
            return entry;
        }

        _removeSubpane(key) {
            const sc = this.subCharts[key];
            if (!sc) return;
            try { sc.chart.remove(); } catch (_) {}
            if (sc.el && sc.el.parentNode) sc.el.remove();
            delete this.subCharts[key];
        }

        _renderSubpanes(candles, data) {
            // Only show subpanes on active/primary pane when in 4-up quad mode to preserve vertical space, or on all panes in 1/2V/2H
            const allowSubpanes = state.layoutMode !== '4' || this.index === 0;

            // 1. Mansfield RS (3-Tier Market-Cap Auto Benchmark + Manual Switcher)
            if (allowSubpanes && state.indicators.mansfieldRs && Array.isArray(data?.benchmark) && data.benchmark.length > 10) {
                const mrs = calculateMansfieldRS(candles, data.benchmark, 52);
                const bm = data?.benchmark_meta || {};
                const benchLabel = bm.label || 'NIFTY 50';
                const tierTxt = bm.mode === 'auto' && bm.cap_tier
                    ? (bm.cap_tier === 'LARGE' ? ' · Large Cap' : (bm.cap_tier === 'MID' ? ' · Mid Cap' : ' · Small Cap'))
                    : '';
                const rsTitle = `Mansfield RS (52P vs ${benchLabel}${tierTxt})`;
                const sc = this._ensureSubpane('mansfieldRs', rsTitle);
                if (sc.benchSelect) {
                    sc.benchSelect.value = state.rsBenchmarkMode || 'auto';
                    const secOpt = sc.benchSelect.querySelector('option[value="sector"]');
                    if (secOpt) {
                        secOpt.textContent = bm.sector_label ? `Sector (${bm.sector_label})` : 'Sector Index';
                    }
                }
                if (!sc.series.line) {
                    sc.series.line = createSeriesSafe(sc.chart, 'Area', {
                        lineColor: '#38bdf8',
                        topColor: 'rgba(56, 189, 248, 0.24)',
                        bottomColor: 'rgba(56, 189, 248, 0.0)',
                        lineWidth: 1.75
                    });
                    try {
                        sc.series.line.createPriceLine({ price: 0, color: 'rgba(148, 163, 184, 0.45)', lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: '' });
                    } catch (_) {}
                }
                sc.series.line.setData(mrs);
                // RS New High Before Price dot markers on Mansfield RS curve
                const rsNh = state.indicators.rsNewHigh
                    ? computeRsNewHighBeforePrice(candles, data.benchmark, mrs, this.interval)
                    : { markers: [], recentActive: false, latestDate: null, latestPricePctFromHigh: null };
                this.rsNhState = rsNh;
                this.rsNhMarkersPlugin = setMarkersSafe(sc.series.line, this.rsNhMarkersPlugin, rsNh.markers);
                if (this.index === state.activePaneIndex) {
                    updateRsNhHeaderBadge(rsNh);
                }
                if (mrs.length) {
                    const lv = mrs[mrs.length - 1].value;
                    this.latestMetrics.mansfieldRs = lv;
                    sc.valEl.textContent = (lv >= 0 ? '+' : '') + lv.toFixed(2) + (rsNh.recentActive ? ' · RS-NH' : '');
                    sc.valEl.style.color = lv >= 0 ? '#10b981' : '#ef4444';
                }
            } else {
                this._removeSubpane('mansfieldRs');
                this.rsNhMarkersPlugin = null;
                this.rsNhState = null;
                if (this.index === state.activePaneIndex) {
                    updateRsNhHeaderBadge(null);
                }
            }

            // 2. RSI (14)
            if (allowSubpanes && state.indicators.rsi) {
                const rsi = calculateRSI(candles, 14);
                const sc = this._ensureSubpane('rsi', 'RSI (14)');
                if (!sc.series.line) {
                    sc.series.line = createSeriesSafe(sc.chart, 'Line', { color: '#a78bfa', lineWidth: 1.75 });
                    try {
                        sc.series.line.createPriceLine({ price: 70, color: 'rgba(239, 68, 68, 0.45)', lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: '70' });
                        sc.series.line.createPriceLine({ price: 30, color: 'rgba(16, 185, 129, 0.45)', lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: '30' });
                    } catch (_) {}
                }
                sc.series.line.setData(rsi);
                if (rsi.length) {
                    const lv = rsi[rsi.length - 1].value;
                    this.latestMetrics.rsi14 = lv;
                    sc.valEl.textContent = lv.toFixed(1);
                    sc.valEl.style.color = lv >= 70 ? '#ef4444' : (lv <= 30 ? '#10b981' : '#a78bfa');
                }
            } else {
                this._removeSubpane('rsi');
            }

            // 3. MACD (12, 26, 9)
            if (allowSubpanes && state.indicators.macd) {
                const macd = calculateMACD(candles, 12, 26, 9);
                const sc = this._ensureSubpane('macd', 'MACD (12, 26, 9)');
                if (!sc.series.hist) {
                    sc.series.hist = createSeriesSafe(sc.chart, 'Histogram', { priceLineVisible: false, lastValueVisible: false });
                    sc.series.macd = createSeriesSafe(sc.chart, 'Line', { color: '#38bdf8', lineWidth: 1.5, priceLineVisible: false, lastValueVisible: false });
                    sc.series.sig = createSeriesSafe(sc.chart, 'Line', { color: '#f59e0b', lineWidth: 1.4, priceLineVisible: false, lastValueVisible: false });
                }
                sc.series.hist.setData(macd.hist);
                sc.series.macd.setData(macd.macdLine);
                sc.series.sig.setData(macd.signalLine);
                if (macd.macdLine.length) {
                    const mv = macd.macdLine[macd.macdLine.length - 1].value;
                    const sv = macd.signalLine.length ? macd.signalLine[macd.signalLine.length - 1].value : null;
                    this.latestMetrics.macd = mv;
                    this.latestMetrics.macdSignal = sv;
                    sc.valEl.textContent = `${mv.toFixed(2)} / ${sv != null ? sv.toFixed(2) : '--'}`;
                    sc.valEl.style.color = mv >= (sv ?? 0) ? '#10b981' : '#ef4444';
                }
            } else {
                this._removeSubpane('macd');
            }

            requestAnimationFrame(() => {
                this.resize();
                if (this.mainChart) {
                    const lr = this.mainChart.timeScale().getVisibleLogicalRange();
                    if (lr) this._syncSubpanesRange(lr);
                }
            });
        }

        _syncSubpanesRange(logicalRange) {
            Object.values(this.subCharts).forEach(sc => {
                try { if (sc && sc.chart) sc.chart.timeScale().setVisibleLogicalRange(logicalRange); } catch (_) {}
            });
        }

        // ---- In-Canvas TradingView Floating Legend ----
        _handleCrosshair(param) {
            if (!param || !param.time || !this.displayCandles.length) {
                this._renderLegend(null);
                return;
            }
            const tKey = String(param.time);
            const bar = this.displayCandles.find(c => String(c.time) === tKey);
            this._renderLegend(bar || null);
        }

        _renderLegend(bar) {
            if (!this.legendRow1 || !this.legendInds) return;
            const c = bar || (this.displayCandles.length ? this.displayCandles[this.displayCandles.length - 1] : null);
            const tfLabel = this.interval.toUpperCase();
            const rsMeta = getRsTierMeta(this.data?.stock_info?.rs_rating, this.data?.stock_info?.rs_blue_dot);
            const rsHtml = `<span class="mc-leg-rs ${rsMeta.tierClass}" title="${escapeHtml(rsMeta.title)}">${escapeHtml(rsMeta.text)}</span>`;
            if (!c) {
                this.legendRow1.innerHTML = `<span class="mc-leg-sym">${escapeHtml(this.symbol)}</span><span class="mc-leg-tf">${tfLabel}</span>${rsHtml}`;
                this.legendInds.innerHTML = '';
                return;
            }
            const isUp = c.close >= c.open;
            const cls = isUp ? 'up' : 'dn';
            const chg = c.open > 0 ? ((c.close - c.open) / c.open) * 100 : 0;

            // Enhanced Volume inline telemetry (signature tags + Vol vs 50D MA + live projected run-rate)
            let volSigHtml = '';
            const vs = this.volSigMap.get(String(c.time));
            if (vs) {
                const tagBits = [];
                if (state.indicators.enhancedVolume && Array.isArray(vs.tags) && vs.tags.length) {
                    const tagTitles = {
                        HVE: 'Highest Volume Ever (Institutional Climax / Accumulation)',
                        HV1: 'Highest Volume in 1 Year',
                        PP: 'Pocket Pivot (Up-day volume > any down-day in prior 10 sessions)',
                        VDU: 'Volume Dry-Up (Lowest 10D volume on tight pullback)'
                    };
                    vs.tags.forEach(tg => {
                        tagBits.push(`<span class="mc-vol-sig-tag sig-${tg.toLowerCase()}" title="${tagTitles[tg] || tg}">${tg}</span>`);
                    });
                }
                if (vs.rvol != null) {
                    tagBits.push(`<span class="mc-vol-sig-tag sig-rvol" title="${escapeHtml(vs.maLabel)}: ${formatVolume(vs.volMa)}">${vs.rvol.toFixed(1)}x</span>`);
                }
                if (state.indicators.enhancedVolume && vs.projectedVol && vs.projectedVol > (c.volume || 0)) {
                    const prTxt = vs.projectedRvol != null ? ` (${vs.projectedRvol.toFixed(1)}x)` : '';
                    tagBits.push(`<span class="mc-vol-sig-tag sig-proj" title="Projected full-day NSE run-rate volume: ${formatVolume(vs.projectedVol)}${prTxt}">Proj ${formatVolume(vs.projectedVol)}${prTxt}</span>`);
                }
                if (tagBits.length) {
                    volSigHtml = `<span class="mc-leg-vol-sigs">${tagBits.join('')}</span>`;
                }
            }

            this.legendRow1.innerHTML = `
                <span class="mc-leg-sym">${escapeHtml(this.symbol)}</span>
                <span class="mc-leg-tf">${tfLabel} · NSE</span>
                ${rsHtml}
                <span class="mc-leg-ohlc">
                    <span><span class="mc-leg-k">O</span><span class="mc-leg-v ${cls}">${c.open.toFixed(2)}</span></span>
                    <span><span class="mc-leg-k">H</span><span class="mc-leg-v ${cls}">${c.high.toFixed(2)}</span></span>
                    <span><span class="mc-leg-k">L</span><span class="mc-leg-v ${cls}">${c.low.toFixed(2)}</span></span>
                    <span><span class="mc-leg-k">C</span><span class="mc-leg-v ${cls}">${c.close.toFixed(2)} (${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%)</span></span>
                    <span><span class="mc-leg-k">V</span><span class="mc-leg-v">${formatVolume(c.volume)}</span>${volSigHtml}</span>
                </span>
            `;
            this._renderVolumeHud(bar || null);

            // Active overlay legend items (unboxed typographic telemetry with hover × remove)
            const parts = [];
            INDICATOR_CATALOG.forEach(item => {
                if (item.cat !== 'overlay') return;
                if (!state.indicators[item.key]) return;
                let valStr = '';
                if (item.key === 'vpvr' && this.vpvrProfile) valStr = `POC ₹${this.vpvrProfile.poc.toFixed(1)}`;
                else if (item.key === 'bb' && this.latestMetrics.bb_mid != null) valStr = `₹${this.latestMetrics.bb_mid.toFixed(1)}`;
                else if (item.key === 'kc' && this.latestMetrics.kc_up != null) valStr = `₹${this.latestMetrics.kc_up.toFixed(1)}`;
                else if (this.latestMetrics[item.key] != null) valStr = `₹${Number(this.latestMetrics[item.key]).toFixed(1)}`;
                parts.push(`
                    <span class="mc-leg-ind-item">
                        <span style="color:${item.color};">${escapeHtml(item.name.split(' ')[0] + (item.name.split(' ')[1] ? ' ' + item.name.split(' ')[1] : ''))}</span>
                        <span>${valStr}</span>
                        <button type="button" class="mc-leg-ind-btn" data-rm-ind="${item.key}" title="Hide ${escapeHtml(item.name)}">×</button>
                    </span>
                `);
            });
            state.compareSymbols.forEach((sym, i) => {
                parts.push(`
                    <span class="mc-leg-ind-item">
                        <span style="color:${COMPARE_COLORS[i % COMPARE_COLORS.length]};">vs ${escapeHtml(sym)}</span>
                        <button type="button" class="mc-leg-ind-btn" data-rm-cmp="${escapeHtml(sym)}" title="Remove ${escapeHtml(sym)}">×</button>
                    </span>
                `);
            });
            this.legendInds.innerHTML = parts.join('');
            this.legendInds.querySelectorAll('[data-rm-ind]').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    toggleIndicator(btn.getAttribute('data-rm-ind'));
                });
            });
            this.legendInds.querySelectorAll('[data-rm-cmp]').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    removeCompareSymbol(btn.getAttribute('data-rm-cmp'));
                });
            });

            // ATR / EMA Extension Meter Row inside Chart HUD
            if (this.legendExt) {
                const ext = state.indicators.extensionMeter ? this.extensionSeries.get(String(c.time)) : null;
                if (!ext) {
                    this.legendExt.classList.add('hidden');
                    this.legendExt.innerHTML = '';
                } else {
                    const statusMeta = {
                        pullback: { label: 'Below 21E', color: '#38bdf8' },
                        normal: { label: 'Actionable', color: '#10b981' },
                        extended: { label: 'Extended', color: '#f59e0b' },
                        parabolic: { label: 'Overextended', color: '#ef4444' }
                    }[ext.status] || { label: 'Actionable', color: '#10b981' };
                    const gaugePct = Math.max(6, Math.min(100, Math.round((Math.max(0, ext.dist21Atr) / 4.0) * 100)));
                    const sign = (v) => (v >= 0 ? `+${v}` : `${v}`);
                    const tip = [
                        `ATR(14): ₹${ext.atr14} (${ext.atrPct}%)${ext.anchoredDaily ? ' · Daily anchored' : ''}`,
                        ext.adr20Pct != null ? `20D ADR: ${ext.adr20Pct}%` : null,
                        ext.dist10Atr != null ? `From 10 EMA: ${sign(ext.dist10Atr)} ATR` : null,
                        `From 21 EMA: ${sign(ext.dist21Atr)} ATR (${sign(ext.dist21Pct)}%)`,
                        ext.dist50Atr != null ? `From 50 EMA: ${sign(ext.dist50Atr)} ATR (${sign(ext.dist50Pct)}%)` : null
                    ].filter(Boolean).join(' · ');
                    this.legendExt.classList.remove('hidden');
                    this.legendExt.title = tip;
                    this.legendExt.innerHTML = `
                        <span class="mc-ext-item">
                            <span class="mc-ext-lbl">21E</span>
                            <span class="mc-ext-val ext-${ext.status}">${sign(ext.dist21Atr)} ATR</span>
                            <span class="mc-ext-lbl">(${sign(ext.dist21Pct)}%)</span>
                        </span>
                        <span class="mc-ext-gauge" aria-hidden="true"><span class="mc-ext-gauge-fill" style="width:${gaugePct}%;background:${statusMeta.color};"></span></span>
                        <span class="mc-ext-status ext-${ext.status}">${statusMeta.label}</span>
                        ${ext.dist50Atr != null ? `<span class="mc-ext-sep" aria-hidden="true">·</span><span class="mc-ext-item"><span class="mc-ext-lbl">50E</span><span class="mc-ext-val">${sign(ext.dist50Atr)} ATR</span></span>` : ''}
                        <span class="mc-ext-sep" aria-hidden="true">·</span>
                        <span class="mc-ext-item"><span class="mc-ext-lbl">ATR</span><span class="mc-ext-val">${ext.atrPct}%</span></span>
                        ${ext.adr20Pct != null ? `<span class="mc-ext-sep" aria-hidden="true">·</span><span class="mc-ext-item"><span class="mc-ext-lbl">ADR</span><span class="mc-ext-val">${ext.adr20Pct}%</span></span>` : ''}
                    `;
                }
            }
        }

        // ---- Synced Earnings ('E') & Splits ('S') Time-Axis Event Rail ----
        setEventsData(evData) {
            this.eventsData = evData || null;
            this._scheduleEventRailUpdate();
        }

        _hideEventPopover() {
            if (this.eventPopover) {
                this.eventPopover.classList.remove('open');
            }
        }

        _scheduleEventRailUpdate() {
            if (this._eventRaf) cancelAnimationFrame(this._eventRaf);
            this._eventRaf = requestAnimationFrame(() => {
                this._eventRaf = null;
                this._renderEventRail();
            });
        }

        _renderEventRail() {
            if (!this.eventRail || !this.mainChart) return;
            this._hideEventPopover();
            if (!state.indicators.eventMarkers || !this.eventsData || !this.displayCandles.length) {
                this.eventRail.classList.add('hidden');
                this.eventRail.innerHTML = '';
                return;
            }
            if (isIntradayInterval(this.interval)) {
                this.eventRail.classList.add('hidden');
                this.eventRail.innerHTML = '';
                return;
            }

            const candles = this.displayCandles;
            const lastBarDate = String(candles[candles.length - 1].time).slice(0, 10);
            const firstBarDate = String(candles[0].time).slice(0, 10);
            const railW = this.eventRail.clientWidth || (this.mainTarget?.clientWidth ? this.mainTarget.clientWidth - 64 : 600);
            const ts = this.mainChart.timeScale();

            // Helper: map YYYY-MM-DD event date to nearest trading candle within ±5 calendar days
            const findNearestBar = (dateStr) => {
                const targetMs = Date.parse(`${dateStr}T00:00:00Z`);
                if (!Number.isFinite(targetMs)) return null;
                let bestIdx = -1;
                let bestDiff = Infinity;
                for (let i = 0; i < candles.length; i++) {
                    const bStr = String(candles[i].time).slice(0, 10);
                    const bMs = Date.parse(`${bStr}T00:00:00Z`);
                    if (!Number.isFinite(bMs)) continue;
                    const diff = Math.abs(bMs - targetMs);
                    if (diff < bestDiff) {
                        bestDiff = diff;
                        bestIdx = i;
                    }
                }
                const maxTolerance = this.interval === '1wk' ? 8 * 86400_000 : (this.interval === '1mo' ? 32 * 86400_000 : 5 * 86400_000);
                return bestIdx >= 0 && bestDiff <= maxTolerance ? { bar: candles[bestIdx], idx: bestIdx } : null;
            };

            const plotted = [];
            const rawEarnings = Array.isArray(this.eventsData.earnings) ? this.eventsData.earnings : [];
            const rawSplits = Array.isArray(this.eventsData.splits) ? this.eventsData.splits : [];
            const rawDemergers = Array.isArray(this.eventsData.demergers) ? this.eventsData.demergers : [];

            rawEarnings.forEach(ev => {
                if (!ev?.date) return;
                // Strictly prevent future look-ahead in Bar Replay mode
                if (state.replay.active && ev.date > lastBarDate) return;
                if (ev.date < firstBarDate) return;
                const match = findNearestBar(ev.date);
                if (!match) return;
                const x = ts.timeToCoordinate(match.bar.time);
                if (x === null || !isFinite(x) || x < 10 || x > railW - 10) return;

                const prevBar = match.idx > 0 ? candles[match.idx - 1] : null;
                const rxChg = prevBar && prevBar.close > 0 ? ((match.bar.close - prevBar.close) / prevBar.close) * 100 : null;
                const vs = this.volSigMap.get(String(match.bar.time));
                let tone = '';
                if (ev.isUpcoming) tone = 'ev-upcoming';
                else if (ev.surpriseType === 'BLOWOUT' || ev.surpriseType === 'BEAT' || (rxChg != null && rxChg >= 2)) tone = 'ev-beat';
                else if (ev.surpriseType === 'MISS' || (rxChg != null && rxChg <= -2)) tone = 'ev-miss';

                plotted.push({
                    kind: 'E',
                    tone,
                    x,
                    bar: match.bar,
                    rxChg,
                    rvol: vs?.rvol ?? null,
                    ev
                });
            });

            rawSplits.forEach(sp => {
                if (!sp?.date) return;
                if (state.replay.active && sp.date > lastBarDate) return;
                if (sp.date < firstBarDate) return;
                const match = findNearestBar(sp.date);
                if (!match) return;
                const x = ts.timeToCoordinate(match.bar.time);
                if (x === null || !isFinite(x) || x < 10 || x > railW - 10) return;
                plotted.push({
                    kind: 'S',
                    tone: '',
                    x,
                    bar: match.bar,
                    rxChg: null,
                    rvol: null,
                    ev: sp
                });
            });

            rawDemergers.forEach(dm => {
                if (!dm?.date) return;
                if (state.replay.active && dm.date > lastBarDate) return;
                if (dm.date < firstBarDate) return;
                const match = findNearestBar(dm.date);
                if (!match) return;
                const x = ts.timeToCoordinate(match.bar.time);
                if (x === null || !isFinite(x) || x < 10 || x > railW - 10) return;
                plotted.push({
                    kind: 'D',
                    tone: '',
                    x,
                    bar: match.bar,
                    rxChg: null,
                    rvol: null,
                    ev: dm
                });
            });

            // Merge Pro Filing ('N'), Insider ('I'), and Pocket Pivot ('PP') markers if provided
            if (this.index === state.activePaneIndex && window.__mcProHooks?.getExtraEventDots) {
                try {
                    const extras = window.__mcProHooks.getExtraEventDots(this, findNearestBar, ts, railW, firstBarDate, lastBarDate, !!state.replay.active) || [];
                    extras.forEach(ex => plotted.push(ex));
                } catch (_) {}
            }

            if (!plotted.length) {
                this.eventRail.classList.add('hidden');
                this.eventRail.innerHTML = '';
                return;
            }

            // De-overlap badges horizontally if two events fall within 18px
            plotted.sort((a, b) => a.x - b.x);
            for (let i = 1; i < plotted.length; i++) {
                if (plotted[i].x - plotted[i - 1].x < 18) {
                    plotted[i].x = Math.min(railW - 10, plotted[i - 1].x + 19);
                }
            }

            this.eventRail.classList.remove('hidden');
            this.eventRail.innerHTML = plotted.map((p, i) => {
                const kindCls = p.kind === 'E' ? 'ev-e' : (p.kind === 'N' ? 'ev-n' : (p.kind === 'I' ? 'ev-i' : (p.kind === 'PP' ? 'ev-pp' : (p.kind === 'D' ? 'ev-d' : 'ev-s'))));
                const factorTxt = p.kind === 'D' ? (p.ev?.ratio || (p.ev?.factor ? `${Number(p.ev.factor).toFixed(3)}×` : '')) : '';
                const labelTxt = p.kind === 'E' ? 'Earnings'
                    : (p.kind === 'N' ? 'Filing'
                        : (p.kind === 'I' ? 'Insider'
                            : (p.kind === 'PP' ? 'Pocket Pivot'
                                : (p.kind === 'D' ? `Demerger · ${p.ev?.date || ''} · Historical OHLC ÷ ${factorTxt} (Vol unscaled)` : 'Split'))));
                return `<button type="button" class="mc-event-dot ${kindCls} ${p.tone || ''}" data-ev-idx="${i}" style="left:${p.x.toFixed(1)}px;" aria-label="${escapeHtml(labelTxt)} on ${escapeHtml(p.ev?.date || '')}">${escapeHtml(p.kind)}</button>`;
            }).join('');

            const showPopover = (item) => {
                if (!this.eventPopover) return;
                const ev = item.ev || {};
                let rowsHtml = '';
                let titleTxt = item.kind === 'E'
                    ? (ev.quarter ? `Earnings · ${ev.quarter}` : (ev.isUpcoming ? 'Upcoming Earnings' : 'Quarterly Earnings'))
                    : (item.kind === 'N' ? (ev.category || 'Exchange Filing')
                        : (item.kind === 'I' ? (ev.category || 'SAST / Insider Filing')
                            : (item.kind === 'PP' ? 'Pocket Pivot Bar'
                                : (item.kind === 'D' ? 'Demerger'
                                    : (ev.kind === 'BONUS' ? 'Bonus Issue' : 'Stock Split')))));

                if (item.kind === 'E') {
                    if (ev.epsActual != null) rowsHtml += `<span class="mc-evp-k">EPS Actual</span><span class="mc-evp-v">₹${ev.epsActual}</span>`;
                    if (ev.epsEstimate != null) rowsHtml += `<span class="mc-evp-k">EPS Est</span><span class="mc-evp-v">₹${ev.epsEstimate}</span>`;
                    if (ev.epsSurprisePct != null) {
                        const sCls = ev.epsSurprisePct >= 0 ? 'up' : 'dn';
                        rowsHtml += `<span class="mc-evp-k">Surprise</span><span class="mc-evp-v ${sCls}">${ev.epsSurprisePct >= 0 ? '+' : ''}${ev.epsSurprisePct}%</span>`;
                    }
                    if (ev.epsYoyPct != null) {
                        const yCls = ev.epsYoyPct >= 0 ? 'up' : 'dn';
                        rowsHtml += `<span class="mc-evp-k">EPS YoY</span><span class="mc-evp-v ${yCls}">${ev.epsYoyPct >= 0 ? '+' : ''}${ev.epsYoyPct}%</span>`;
                    }
                    if (ev.revYoyPct != null) {
                        const rCls = ev.revYoyPct >= 0 ? 'up' : 'dn';
                        rowsHtml += `<span class="mc-evp-k">Rev YoY</span><span class="mc-evp-v ${rCls}">${ev.revYoyPct >= 0 ? '+' : ''}${ev.revYoyPct}%</span>`;
                    }
                    if (ev.netProfitYoyPct != null && ev.epsYoyPct == null) {
                        const pCls = ev.netProfitYoyPct >= 0 ? 'up' : 'dn';
                        rowsHtml += `<span class="mc-evp-k">PAT YoY</span><span class="mc-evp-v ${pCls}">${ev.netProfitYoyPct >= 0 ? '+' : ''}${ev.netProfitYoyPct}%</span>`;
                    }
                    if (item.rxChg != null) {
                        const rxCls = item.rxChg >= 0 ? 'up' : 'dn';
                        rowsHtml += `<span class="mc-evp-k">Day Move</span><span class="mc-evp-v ${rxCls}">${item.rxChg >= 0 ? '+' : ''}${item.rxChg.toFixed(2)}%</span>`;
                    }
                    if (item.rvol != null) {
                        rowsHtml += `<span class="mc-evp-k">Vol vs 50D</span><span class="mc-evp-v ${item.rvol >= 2 ? 'warn' : ''}">${item.rvol.toFixed(1)}x</span>`;
                    }
                    if (!rowsHtml) {
                        rowsHtml = `<span class="mc-evp-k">Status</span><span class="mc-evp-v">${ev.isUpcoming ? 'Scheduled' : 'Reported'}</span>`;
                    }
                } else if (item.kind === 'N' || item.kind === 'I') {
                    rowsHtml = `<span class="mc-evp-k" style="grid-column:1 / -1;white-space:normal;line-height:1.4;color:var(--mc-text-primary);">${escapeHtml(ev.title || 'Exchange Filing')}</span>`;
                    if (ev.source) rowsHtml += `<span class="mc-evp-k">Source</span><span class="mc-evp-v">${escapeHtml(ev.source)}</span>`;
                    rowsHtml += `<span class="mc-evp-k">Action</span><span class="mc-evp-v" style="color:var(--mc-accent);">Click to view in Triggers</span>`;
                } else if (item.kind === 'PP') {
                    if (item.rxChg != null) {
                        const rxCls = item.rxChg >= 0 ? 'up' : 'dn';
                        rowsHtml += `<span class="mc-evp-k">Day Move</span><span class="mc-evp-v ${rxCls}">${item.rxChg >= 0 ? '+' : ''}${item.rxChg.toFixed(2)}%</span>`;
                    }
                    if (item.rvol != null) {
                        rowsHtml += `<span class="mc-evp-k">Vol vs 50D</span><span class="mc-evp-v up">${item.rvol.toFixed(1)}x</span>`;
                    }
                    rowsHtml += `<span class="mc-evp-k">Signal</span><span class="mc-evp-v">Up-bar Vol > 10D Down-Vol</span>`;
                } else if (item.kind === 'D') {
                    const factorStr = ev.ratio || (ev.factor ? `${Number(ev.factor).toFixed(3)}×` : 'Adjusted');
                    rowsHtml = `<span class="mc-evp-k" style="grid-column:1 / -1;white-space:normal;line-height:1.4;color:var(--mc-text-primary);">Demerger · ${escapeHtml(ev.date || '')} · Historical OHLC ÷ ${escapeHtml(factorStr)} (Vol unscaled)</span>`;
                    rowsHtml += `<span class="mc-evp-k">Volume</span><span class="mc-evp-v">Unscaled (shares unchanged)</span>`;
                    rowsHtml += `<span class="mc-evp-k">View</span><span class="mc-evp-v">${state.adjusted !== false ? 'Adjusted (Adj)' : 'Raw'}</span>`;
                } else {
                    rowsHtml = `<span class="mc-evp-k">Ratio</span><span class="mc-evp-v warn">${escapeHtml(ev.ratio || 'Split')}</span>`;
                }

                this.eventPopover.innerHTML = `
                    <div class="mc-evp-head">
                        <span class="mc-evp-title">${escapeHtml(titleTxt)}</span>
                        <span class="mc-evp-date">${escapeHtml(ev.date || '')}</span>
                    </div>
                    <div class="mc-evp-grid">${rowsHtml}</div>
                `;
                const clampedX = Math.max(115, Math.min(railW - 115, item.x));
                this.eventPopover.style.left = `${clampedX.toFixed(1)}px`;
                this.eventPopover.style.bottom = '54px';
                this.eventPopover.classList.add('open');
            };

            this.eventRail.querySelectorAll('.mc-event-dot').forEach(btn => {
                const idx = Number(btn.getAttribute('data-ev-idx'));
                const item = plotted[idx];
                if (!item) return;
                btn.addEventListener('mouseenter', () => showPopover(item));
                btn.addEventListener('focus', () => showPopover(item));
                btn.addEventListener('mouseleave', () => this._hideEventPopover());
                btn.addEventListener('blur', () => this._hideEventPopover());
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    showPopover(item);
                    if (item.bar) this._renderLegend(item.bar);
                    if ((item.kind === 'N' || item.kind === 'I') && window.__mcProHooks?.onFilingMarkerClick) {
                        try { window.__mcProHooks.onFilingMarkerClick(item.ev); } catch (_) {}
                    }
                });
            });
        }

        destroy() {
            if (this._eventRaf) cancelAnimationFrame(this._eventRaf);
            if (this._resizeObserver) { try { this._resizeObserver.disconnect(); } catch (_) {} }
            Object.keys(this.subCharts).forEach(k => this._removeSubpane(k));
            try { if (this.mainChart) this.mainChart.remove(); } catch (_) {}
            if (this.el && this.el.parentNode) this.el.remove();
        }
    }

    function formatShortTime(t) {
        if (typeof t === 'number') {
            const d = new Date(t * 1000);
            return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
        }
        return String(t).slice(0, 10);
    }

    // ==================== MULTI-PANE SYNC & LAYOUT MANAGEMENT ====================
    function syncCrosshairFrom(sourceIdx, timeVal) {
        state.panes.forEach((p, idx) => {
            if (idx === sourceIdx || !p.mainChart || !p.mainSeries) return;
            try {
                if (typeof p.mainChart.setCrosshairPosition === 'function') {
                    const bar = p.displayCandles.find(c => String(c.time) === String(timeVal));
                    if (bar) p.mainChart.setCrosshairPosition(bar.close, bar.time, p.mainSeries);
                }
            } catch (_) {}
        });
    }

    function syncTimeRangeFrom(sourceIdx, logicalRange) {
        state.panes.forEach((p, idx) => {
            if (idx === sourceIdx || !p.mainChart) return;
            p._isSyncingRange = true;
            try { p.mainChart.timeScale().setVisibleLogicalRange(logicalRange); } catch (_) {}
            setTimeout(() => { p._isSyncingRange = false; }, 16);
        });
    }

    function setActivePane(index) {
        if (index < 0 || index >= state.panes.length) return;
        state.activePaneIndex = index;
        state.panes.forEach((p, i) => {
            if (p.el) p.el.classList.toggle('is-active', i === index);
        });
        const ap = getActivePane();
        if (!ap) return;
        state.ticker = ap.symbol;
        state.interval = ap.interval;
        state.range = ap.range;
        syncTopbarToActivePane();

        // Bind DrawingManager to the newly active pane (without clearing selection/history if already bound)
        if (state.drawingManager && ap.mainChart && ap.mainSeries && ap.mainWrap) {
            state.drawingManager.chart = ap.mainChart;
            state.drawingManager.attachToSeries(ap.mainSeries);
            const targetSym = cleanSym(ap.symbol);
            if (state.drawingManager.store?.symbol !== targetSym || state.drawingManager.store?.timeframe !== ap.interval) {
                state.drawingManager.setSymbol(ap.symbol, ap.interval);
            }
            state.drawingManager.setCandlesProvider(() => ap.displayCandles);
        }
        if (ap.data) {
            updateQuoteHeader(ap.data);
            updateTradeCockpit(ap.data);
        } else {
            updateRsHeaderBadge(null, false);
        }
        updateRsNhHeaderBadge(ap.rsNhState || null);
        updateEarningsHeaderWarning(state.replay.active ? null : (ap.eventsData || null));
        renderAlertsDrawer();
        renderObjectTree();
        refreshWatchlistActiveHighlight();
        updateWatchlistButtonState();
        if (ap.data && window.__mcProHooks?.onPaneRendered) {
            try { window.__mcProHooks.onPaneRendered(ap, ap.data); } catch (_) {}
        }
    }

    function buildLayoutGrid(layoutMode) {
        if (state.replay.active) exitReplay(true);
        state.layoutMode = layoutMode || '1';
        const gridEl = document.getElementById('mc-pane-grid');
        if (!gridEl) return;

        // Destroy existing panes cleanly
        if (state.drawingManager) {
            try { state.drawingManager.destroy(); } catch (_) {}
            state.drawingManager = null;
        }
        state.panes.forEach(p => p.destroy());
        state.panes = [];
        gridEl.innerHTML = '';
        gridEl.setAttribute('data-layout', state.layoutMode);

        const tfs = LAYOUT_DEFAULT_TFS[state.layoutMode] || ['1d'];
        tfs.forEach((tf, idx) => {
            const effTf = (state.layoutMode === '1') ? state.interval : tf;
            const effRange = isIntradayInterval(effTf) ? '1mo' : state.range;
            const pane = new PaneController(idx, state.ticker, effTf, effRange);
            pane.mount(gridEl);
            state.panes.push(pane);
        });

        state.activePaneIndex = 0;
        const primary = state.panes[0];

        // Initialize DrawingManager on primary pane
        if (window.ChartDrawings && window.ChartDrawings.DrawingManager && primary && primary.mainChart && primary.mainSeries) {
            state.drawingManager = new window.ChartDrawings.DrawingManager();
            state.drawingManager.setCandlesProvider(() => (getActivePane()?.displayCandles || []));
            state.drawingManager.init(primary.mainChart, primary.mainSeries, primary.mainWrap, primary.symbol, primary.interval);
            window.dispatchEvent(new CustomEvent('mc-drawings-ui-sync'));
        }

        if (window.__mcProHooks?.onLayoutChange) {
            try { window.__mcProHooks.onLayoutChange(state.layoutMode); } catch (_) {}
        }

        // Update layout picker UI
        const lbl = document.getElementById('mc-layout-label');
        if (lbl) lbl.textContent = state.layoutMode.toUpperCase();
        document.querySelectorAll('.mc-layout-opt-btn').forEach(btn => {
            btn.classList.toggle('active', btn.getAttribute('data-layout') === state.layoutMode);
        });

        savePrefs();
        syncTopbarToActivePane();
        loadAllPanes();
    }

    // ==================== DATA FETCHING & CACHING ====================
    async function setRsBenchmarkMode(mode) {
        const valid = ['auto', 'nifty50', 'midcap150', 'smallcap250', 'nifty500', 'sector'];
        const next = valid.includes(mode) ? mode : 'auto';
        if (state.rsBenchmarkMode === next) return;
        state.rsBenchmarkMode = next;
        savePrefs();
        await loadAllPanes(false);
    }

    function setChartLruCache(key, data) {
        if (state.dataCache.has(key)) state.dataCache.delete(key);
        state.dataCache.set(key, { ts: Date.now(), data });
        while (state.dataCache.size > CHART_LRU_MAX) {
            const oldestKey = state.dataCache.keys().next().value;
            if (oldestKey === undefined) break;
            state.dataCache.delete(oldestKey);
        }
    }

    function getChartLruCache(key, ttl) {
        const cached = state.dataCache.get(key);
        if (!cached) return null;
        if (Date.now() - cached.ts >= ttl) {
            state.dataCache.delete(key);
            return null;
        }
        // Promote to most-recently-used
        state.dataCache.delete(key);
        state.dataCache.set(key, cached);
        return cached.data;
    }

    function scheduleAdjacentPrefetch(activeSymbol, interval, range) {
        if (state.prefetchTimer) clearTimeout(state.prefetchTimer);
        state.prefetchTimer = setTimeout(() => {
            const pool = getCyclePoolTickers();
            if (!pool || pool.length < 2) return;
            const cleanAct = cleanSym(activeSymbol);
            const idx = pool.indexOf(cleanAct);
            if (idx < 0) return;
            const bench = state.rsBenchmarkMode || 'auto';
            const ttl = isIntradayInterval(interval) ? 15000 : 60000;
            const candidateIdx = [
                (idx + 1) % pool.length,
                (idx + 2) % pool.length,
                (idx - 1 + pool.length) % pool.length
            ];
            const seen = new Set([cleanAct]);
            const queue = [];
            candidateIdx.forEach(i => {
                const s = cleanSym(pool[i]);
                if (!s || seen.has(s)) return;
                seen.add(s);
                const key = `${s}_${interval}_${range}_${bench}`;
                if (getChartLruCache(key, ttl) || state.inFlightPrefetch.has(key)) return;
                queue.push({ sym: s, key });
            });
            queue.forEach((item, pos) => {
                setTimeout(() => {
                    if (state.inFlightPrefetch.has(item.key)) return;
                    state.inFlightPrefetch.add(item.key);
                    const adjFlag = state.adjusted !== false ? 'true' : 'false';
                    const url = `/api/chart/candles/${encodeURIComponent(item.sym)}?interval=${encodeURIComponent(interval)}&range=${encodeURIComponent(range)}&benchmark=${encodeURIComponent(bench)}&adjusted=${adjFlag}`;
                    fetch(url)
                        .then(r => (r.ok ? r.json() : null))
                        .then(json => {
                            if (json && json.success && Array.isArray(json.candles)) {
                                setChartLruCache(item.key, json);
                            }
                        })
                        .catch(() => null)
                        .finally(() => {
                            state.inFlightPrefetch.delete(item.key);
                        });
                }, pos * 140);
            });
        }, 120);
    }

    async function fetchChartDataCached(symbol, interval, range, forceLive = false) {
        const sym = cleanSym(symbol);
        const bench = state.rsBenchmarkMode || 'auto';
        const adjFlag = state.adjusted !== false ? 'true' : 'false';
        const key = `${sym}_${interval}_${range}_${bench}_adj${adjFlag === 'true' ? '1' : '0'}`;
        const ttl = isIntradayInterval(interval) ? 15000 : 60000;
        if (!forceLive) {
            const hit = getChartLruCache(key, ttl);
            if (hit) return hit;
        }
        try {
            const url = `/api/chart/candles/${encodeURIComponent(sym)}?interval=${encodeURIComponent(interval)}&range=${encodeURIComponent(range)}&benchmark=${encodeURIComponent(bench)}&adjusted=${adjFlag}${forceLive ? '&live=true' : ''}`;
            const res = await fetch(url);
            if (!res.ok) return null;
            const json = await res.json();
            if (json && json.success && Array.isArray(json.candles)) {
                setChartLruCache(key, json);
                return json;
            }
        } catch (err) {
            console.warn('[MomentumCharts] Fetch candles error:', err);
        }
        return null;
    }

    async function fetchChartEventsCached(symbol) {
        const sym = cleanSym(symbol);
        if (!sym) return null;
        const cached = state.eventsCache.get(sym);
        if (cached && (Date.now() - cached.ts < 10 * 60_000)) {
            return cached.data;
        }
        try {
            const res = await fetch(`/api/chart/events/${encodeURIComponent(sym)}`);
            if (!res.ok) return null;
            const json = await res.json();
            if (json && json.success) {
                state.eventsCache.set(sym, { ts: Date.now(), data: json });
                return json;
            }
        } catch (_) {}
        return null;
    }

    function updateRsNhHeaderBadge(rsNhState) {
        const badge = document.getElementById('mc-rs-nh-badge');
        if (!badge) return;
        if (!state.indicators.rsNewHigh || !rsNhState || !rsNhState.recentActive) {
            badge.style.display = 'none';
            return;
        }
        badge.style.display = 'inline-flex';
        const distTxt = rsNhState.latestPricePctFromHigh != null ? ` (${rsNhState.latestPricePctFromHigh}% below 52W price high)` : '';
        badge.title = `RS New High Before Price on ${rsNhState.latestDate || 'recent bar'}${distTxt} — Relative Strength leading price out of consolidation`;
    }

    function updateEarningsHeaderWarning(eventsData, symbolHint) {
        const btn = document.getElementById('mc-earnings-warn');
        if (!btn) return;
        let days = (eventsData && eventsData.daysToEarnings != null) ? Number(eventsData.daysToEarnings) : null;
        let nextDate = (eventsData && eventsData.nextEarningsDate) ? eventsData.nextEarningsDate : '';
        if ((days === null || !Number.isFinite(days)) && window.EarningsGuard && symbolHint) {
            const g = window.EarningsGuard.get(symbolHint);
            if (g) {
                days = Number(g.daysUntil);
                nextDate = g.date || '';
            }
        }
        if (days === null || !Number.isFinite(days) || days < 0 || days > 14) {
            btn.style.display = 'none';
            btn.dataset.nextDate = '';
            btn.removeAttribute('data-er-tip-sym');
            return;
        }
        btn.style.display = 'inline-flex';
        btn.dataset.nextDate = nextDate;
        if (symbolHint) btn.setAttribute('data-er-tip-sym', cleanSym(symbolHint));
        btn.className = 'mc-earnings-warn ' + (days <= 3 ? 'urgent' : (days <= 7 ? '' : 'watch'));
        btn.textContent = days === 0 ? 'ER Today' : `ER ${days}d`;
        btn.title = days <= 3
            ? `Upcoming Earnings Warning: scheduled for ${nextDate} (${days === 0 ? 'today' : `in ${days} day${days > 1 ? 's' : ''}`}) — watch gap risk`
            : `Upcoming Earnings scheduled for ${nextDate} (in ${days} days)`;
    }

    async function loadPaneData(pane, forceLive = false) {
        if (!pane) return;
        const symAtReq = pane.symbol;
        const reqToken = `${symAtReq}|${pane.interval}|${pane.range}|${Date.now()}`;
        pane._latestReqToken = reqToken;
        pane.setLoading(true);
        if (pane.index === state.activePaneIndex) {
            updateEarningsHeaderWarning(null, symAtReq);
            if (window.__mcProHooks?.onSymbolRequested) {
                try { window.__mcProHooks.onSymbolRequested(pane); } catch (_) {}
            }
        }
        const eventsPromise = fetchChartEventsCached(symAtReq);
        const data = await fetchChartDataCached(pane.symbol, pane.interval, pane.range, forceLive);
        if (pane._latestReqToken !== reqToken) return;
        pane.setLoading(false);
        if (!data) {
            showToast(`Could not load candles for ${pane.symbol}`, 'error');
            return;
        }
        pane.renderData(data);
        if (pane.index === state.activePaneIndex) {
            syncTopbarToActivePane();
            updateQuoteHeader(data);
            updateTradeCockpit(data);
            seedSizerForTicker(data);
            updateWatchlistButtonState();
            loadCrossEngineIntel(pane.symbol);
            renderObjectTree();
            startLivePolling();
            // Non-blocking exact 15m opening volume hydration for Strong Start check
            ensureOpen15mForSymbol(pane.symbol, data);
            // Non-blocking LRU prefetch of adjacent watchlist symbols for 0ms J/K flipping
            scheduleAdjacentPrefetch(pane.symbol, pane.interval, pane.range);
        }
        // Hydrate Earnings & Splits axis markers + upcoming earnings warning asynchronously
        eventsPromise.then(evData => {
            if (pane.symbol !== symAtReq) return;
            pane.setEventsData(evData);
            if (pane.index === state.activePaneIndex) {
                updateEarningsHeaderWarning(evData, symAtReq);
            }
        });
    }

    async function loadAllPanes(forceLive = false) {
        await Promise.all(state.panes.map(p => loadPaneData(p, forceLive)));
    }

    async function switchSymbol(newTicker) {
        const sym = cleanSym(newTicker);
        if (!sym) return;
        if (state.replay.active) exitReplay(true);

        state.ticker = sym;
        state.lastPrice = null;
        state.sizerPreviewActive = false;
        clearSizerPreviewLines();

        if (state.sync.symbol) {
            state.panes.forEach(p => { p.symbol = sym; });
            if (state.drawingManager) state.drawingManager.setSymbol(sym, state.interval);
            savePrefs();
            syncTopbarToActivePane();
            refreshWatchlistActiveHighlight();
            updateCycleCounterUI();
            await loadAllPanes();
        } else {
            const ap = getActivePane();
            if (ap) {
                ap.symbol = sym;
                if (state.drawingManager) state.drawingManager.setSymbol(sym, ap.interval);
                savePrefs();
                syncTopbarToActivePane();
                refreshWatchlistActiveHighlight();
                updateCycleCounterUI();
                await loadPaneData(ap);
            }
        }
    }

    async function setIntervalForActivePane(tf) {
        if (state.replay.active) exitReplay(true);
        const ap = getActivePane();
        if (!ap) return;
        ap.interval = tf;
        state.interval = tf;
        if (isIntradayInterval(tf) && !['5d', '1mo', '3mo'].includes(ap.range)) {
            ap.range = '1mo';
            state.range = '1mo';
        }
        savePrefs();
        syncTopbarToActivePane();
        await loadPaneData(ap);
    }

    async function setRangeForActivePane(range) {
        if (state.replay.active) exitReplay(true);
        const ap = getActivePane();
        if (!ap) return;
        ap.range = range;
        state.range = range;
        savePrefs();
        syncTopbarToActivePane();
        await loadPaneData(ap);
    }

    function setChartType(type) {
        if (!CHART_TYPE_LABELS[type]) return;
        state.chartType = type;
        savePrefs();
        const lbl = document.getElementById('mc-chart-type-label');
        if (lbl) lbl.textContent = CHART_TYPE_LABELS[type];
        document.querySelectorAll('#mc-chart-type-menu [data-chart-type]').forEach(btn => {
            btn.classList.toggle('active', btn.getAttribute('data-chart-type') === type);
        });
        state.panes.forEach(p => {
            p._buildMainSeries();
            if (p.data) p.renderData(p.data, { preserveRange: true });
        });
    }

    function setScaleMode(mode) {
        state.scaleMode = mode;
        savePrefs();
        document.getElementById('mc-scale-log')?.classList.toggle('active', mode === 'log');
        document.getElementById('mc-scale-pct')?.classList.toggle('active', mode === 'percent' || state.compareSymbols.length > 0);
        state.panes.forEach(p => p.applyScaleMode());
    }

    function setAdjustedMode(isAdj) {
        const next = Boolean(isAdj);
        if (state.adjusted === next) return;
        state.adjusted = next;
        savePrefs();
        document.getElementById('mc-adj-on')?.classList.toggle('active', next);
        document.getElementById('mc-adj-off')?.classList.toggle('active', !next);
        // Strictly reload candles from Adj/Raw cache keys; saved user drawings are NEVER modified or re-scaled
        loadAllPanes(false);
        showToast(next ? 'Adjusted prices (Splits / Bonuses / Demergers)' : 'Raw unadjusted exchange prices', 'info');
    }

    function toggleIndicator(indKey) {
        if (!(indKey in state.indicators)) return;
        state.indicators[indKey] = !state.indicators[indKey];
        savePrefs();
        if (indKey === 'enhancedVolume' && window.MomentumSimpleVolume) {
            window.MomentumSimpleVolume.updateSettings({
                mode: state.indicators.enhancedVolume ? 'simple_pp' : 'standard'
            });
        }
        state.panes.forEach(p => {
            if (p.data) p.renderData(p.data, { preserveRange: true });
        });
        const ap = getActivePane();
        if (ap) {
            updateRsNhHeaderBadge(ap.rsNhState);
            updateEarningsHeaderWarning(ap.eventsData);
        }
        renderIndicatorsModalList();
        renderObjectTree();
    }

    function syncTopbarToActivePane() {
        const ap = getActivePane();
        const sym = ap ? ap.symbol : state.ticker;
        const tf = ap ? ap.interval : state.interval;
        const rng = ap ? ap.range : state.range;

        const tickerEl = document.getElementById('mc-display-ticker');
        if (tickerEl) tickerEl.textContent = sym;
        const riskSlot = document.getElementById('mc-nse-risk-slot');
        if (riskSlot) {
            riskSlot.innerHTML = (window.NseRisk && sym) ? window.NseRisk.renderChartHeaderStrip(sym) : '';
        }
        const taxSlot = document.getElementById('mc-taxonomy-slot');
        if (taxSlot) {
            taxSlot.innerHTML = (window.StockTaxonomy && sym) ? window.StockTaxonomy.renderBreadcrumb(sym) : '';
        }
        const view = document.getElementById('view-charts');
        if (sym && view && view.classList.contains('active')) {
            document.title = `${sym} · MomentumScan`;
        }

        document.querySelectorAll('#mc-tf-strip .mc-tf-btn').forEach(btn => {
            btn.classList.toggle('active', btn.getAttribute('data-tf') === tf);
        });
        document.querySelectorAll('.mc-bottom-bar .mc-range-btn').forEach(btn => {
            btn.classList.toggle('active', btn.getAttribute('data-range') === rng);
        });
        const lbl = document.getElementById('mc-chart-type-label');
        if (lbl) lbl.textContent = CHART_TYPE_LABELS[state.chartType] || 'Candles';

        document.getElementById('mc-scale-log')?.classList.toggle('active', state.scaleMode === 'log');
        document.getElementById('mc-scale-pct')?.classList.toggle('active', state.scaleMode === 'percent' || state.compareSymbols.length > 0);
        document.getElementById('mc-adj-on')?.classList.toggle('active', state.adjusted !== false);
        document.getElementById('mc-adj-off')?.classList.toggle('active', state.adjusted === false);
    }

    if (window.StockTaxonomy && typeof window.StockTaxonomy.onReady === 'function') {
        window.StockTaxonomy.onReady(() => {
            const taxSlot = document.getElementById('mc-taxonomy-slot');
            const ap = getActivePane();
            const sym = ap ? ap.symbol : state.ticker;
            if (taxSlot && sym) taxSlot.innerHTML = window.StockTaxonomy.renderBreadcrumb(sym);
        });
    }

    if (window.NseRisk && typeof window.NseRisk.onReady === 'function') {
        window.NseRisk.onReady(() => {
            const sym = state.ticker;
            const riskSlot = document.getElementById('mc-nse-risk-slot');
            if (riskSlot && sym) {
                riskSlot.innerHTML = window.NseRisk.renderChartHeaderStrip(sym);
            }
        });
    }

    function getRsTierMeta(rsRating, isBlueDot) {
        const val = rsRating != null && rsRating !== '' && Number.isFinite(Number(rsRating))
            ? Math.round(Number(rsRating))
            : null;
        if (val == null || val <= 0) {
            return {
                val: null,
                text: 'RS —',
                tierClass: 'muted',
                title: 'IBD Relative Strength Rating unavailable for benchmark indices or unranked tickers'
            };
        }
        const topPct = Math.max(1, 100 - val);
        const star = isBlueDot ? ' ★' : '';
        const tierClass = val >= 90 ? 'tier-elite' : val >= 80 ? 'tier-strong' : val >= 60 ? 'tier-mid' : 'muted';
        const blueNote = isBlueDot ? ' · RS Blue Dot (New Relative High)' : '';
        return {
            val,
            text: `RS ${val}${star}`,
            tierClass,
            title: `IBD Relative Strength Rating: ${val}/99 (Top ${topPct}% of NSE equities; 40% 3M · 30% 6M · 30% 12M)${blueNote}`
        };
    }

    function updateRsHeaderBadge(rsRating, isBlueDot) {
        const badge = document.getElementById('mc-rs-badge');
        if (!badge) return;
        const meta = getRsTierMeta(rsRating, isBlueDot);
        badge.textContent = meta.text;
        badge.className = `mc-rs-badge ${meta.tierClass}`;
        badge.title = `${meta.title} — click to open Cross-Engine Intel`;
    }

    function updateQuoteHeader(data) {
        const info = data?.stock_info || {};
        const candles = data?.candles || [];
        const last = candles.length ? candles[candles.length - 1] : null;
        const prev = candles.length > 1 ? candles[candles.length - 2] : null;

        const price = Number(info.close || last?.close || 0);
        let chgPct = info.change_pct != null ? Number(info.change_pct) : null;
        if (chgPct == null && last && prev && prev.close > 0) {
            chgPct = ((last.close - prev.close) / prev.close) * 100;
        }
        chgPct = chgPct || 0;

        const pEl = document.getElementById('mc-display-price');
        const cEl = document.getElementById('mc-display-change');
        const nEl = document.getElementById('mc-display-name');
        const sEl = document.getElementById('mc-display-sector');

        if (pEl) pEl.textContent = formatPrice(price);
        if (cEl) {
            cEl.textContent = `${chgPct >= 0 ? '+' : ''}${chgPct.toFixed(2)}%`;
            cEl.className = `mc-quote-change ${chgPct >= 0 ? 'positive' : 'negative'}`;
        }
        if (nEl && info.name) nEl.textContent = info.name;
        if (sEl && info.sector) sEl.textContent = info.sector;
        updateRsHeaderBadge(info.rs_rating, info.rs_blue_dot);
        state.lastPrice = price;

        const alertPriceInput = document.getElementById('mc-alert-price-input');
        if (alertPriceInput && !alertPriceInput.value && price > 0) {
            alertPriceInput.value = price.toFixed(2);
        }
    }

    // ==================== ANCHORED VWAP ====================
    function setPickBanner(show, text = '') {
        const banner = document.getElementById('mc-pick-banner');
        const span = document.getElementById('mc-pick-banner-text');
        if (!banner) return;
        if (text && span) span.textContent = text;
        banner.classList.toggle('hidden', !show);
    }

    function addAnchoredVWAP(anchorTime, label) {
        const ap = getActivePane();
        if (!ap) return;
        const list = getAvwapAnchors(ap.symbol, ap.interval);
        list.push({ id: 'av_' + Date.now(), anchorTime, label: label || formatShortTime(anchorTime) });
        setAvwapAnchors(ap.symbol, ap.interval, list);
        if (ap.data) ap.renderData(ap.data, { preserveRange: true });
        showToast(`Anchored VWAP added (${label})`, 'success');
    }

    function removeAnchoredVWAP(id) {
        const ap = getActivePane();
        if (!ap) return;
        const list = getAvwapAnchors(ap.symbol, ap.interval).filter(a => a.id !== id);
        setAvwapAnchors(ap.symbol, ap.interval, list);
        if (ap.data) ap.renderData(ap.data, { preserveRange: true });
    }

    function resolveAvwapPreset(preset) {
        const ap = getActivePane();
        if (!ap || !ap.displayCandles.length) return;
        const c = ap.displayCandles;
        const slice = c.slice(-252);
        if (preset === '52w_high') {
            let best = slice[0];
            slice.forEach(b => { if (b.high > best.high) best = b; });
            addAnchoredVWAP(best.time, '52W High');
        } else if (preset === '52w_low') {
            let best = slice[0];
            slice.forEach(b => { if (b.low < best.low) best = b; });
            addAnchoredVWAP(best.time, '52W Low');
        } else if (preset === 'last_ep') {
            const ep = Array.isArray(ap.data?.ep_markers) && ap.data.ep_markers.length
                ? ap.data.ep_markers[ap.data.ep_markers.length - 1]
                : null;
            if (ep) addAnchoredVWAP(ep.time, 'Latest EP');
            else {
                // Fallback to highest RVOL surge bar in last 90 bars
                const sub = c.slice(-90);
                let best = sub[sub.length - 1], maxV = 0;
                sub.forEach(b => { if ((b.volume || 0) > maxV) { maxV = b.volume; best = b; } });
                addAnchoredVWAP(best.time, 'Vol Surge');
            }
        }
    }

    function updateAvwapBarUI(anchors) {
        const bar = document.getElementById('mc-avwap-bar');
        if (!bar) return;
        if (!anchors || anchors.length === 0) {
            bar.classList.add('hidden');
            bar.innerHTML = '';
            return;
        }
        bar.classList.remove('hidden');
        bar.innerHTML = anchors.map(a => `
            <span class="mc-avwap-chip">
                <span>AVWAP · ${escapeHtml(a.label)}</span>
                <span style="color:#f59e0b;">${a.latestValue ? '₹' + Number(a.latestValue).toFixed(2) : '--'}</span>
                <button type="button" class="mc-avwap-chip-rm" data-rm-avwap="${escapeHtml(a.id)}" title="Remove Anchor">×</button>
            </span>
        `).join('');
        bar.querySelectorAll('[data-rm-avwap]').forEach(btn => {
            btn.addEventListener('click', () => removeAnchoredVWAP(btn.getAttribute('data-rm-avwap')));
        });
    }

    // ==================== INTERACTIVE BAR REPLAY ENGINE ====================
    function enterReplayPickMode() {
        const ap = getActivePane();
        if (!ap || !ap.data || !ap.data.candles || ap.data.candles.length < 30) {
            showToast('Need at least 30 candles to start Bar Replay', 'error');
            return;
        }
        stopReplayPlayback();
        state.replay.pickingBar = true;
        state.replay.fullData = JSON.parse(JSON.stringify(ap.data));
        document.getElementById('mc-btn-replay')?.classList.add('active');
        setPickBanner(true, 'Bar Replay: Click any historical candle on chart to cut and start playback');
    }

    function startReplayAtTime(timeVal) {
        const ap = getActivePane();
        const full = state.replay.fullData || ap?.data;
        if (!ap || !full || !Array.isArray(full.candles)) return;

        const idx = full.candles.findIndex(c => String(c.time) === String(timeVal));
        if (idx < 10) {
            showToast('Pick a bar with at least 10 prior candles for indicators', 'error');
            return;
        }
        state.replay.pickingBar = false;
        state.replay.active = true;
        state.replay.cutIndex = idx;
        setPickBanner(false);
        stopLivePolling();

        document.getElementById('mc-replay-bar')?.classList.remove('hidden');
        renderReplayFrame();
        showToast(`Replay cut at bar ${idx + 1} of ${full.candles.length}`, 'success');
    }

    function renderReplayFrame() {
        const ap = getActivePane();
        const full = state.replay.fullData;
        if (!ap || !full) return;
        const sliced = {
            ...full,
            candles: full.candles.slice(0, state.replay.cutIndex + 1)
        };
        ap.renderData(sliced, { preserveRange: true });
        updateEarningsHeaderWarning(null);
        const counter = document.getElementById('mc-replay-counter');
        if (counter) counter.textContent = `${state.replay.cutIndex + 1} / ${full.candles.length}`;
    }

    function stepReplayForward() {
        const full = state.replay.fullData;
        if (!state.replay.active || !full) return;
        if (state.replay.cutIndex >= full.candles.length - 1) {
            stopReplayPlayback();
            showToast('Reached latest bar in Replay', 'info');
            return;
        }
        state.replay.cutIndex++;
        renderReplayFrame();
    }

    function toggleReplayPlayback() {
        if (!state.replay.active) return;
        if (state.replay.playing) {
            stopReplayPlayback();
        } else {
            state.replay.playing = true;
            const playBtn = document.getElementById('mc-replay-play');
            if (playBtn) playBtn.textContent = 'Pause';
            state.replay.timer = setInterval(stepReplayForward, state.replay.speedMs);
        }
    }

    function stopReplayPlayback() {
        state.replay.playing = false;
        if (state.replay.timer) {
            clearInterval(state.replay.timer);
            state.replay.timer = null;
        }
        const playBtn = document.getElementById('mc-replay-play');
        if (playBtn) playBtn.textContent = 'Play';
    }

    function exitReplay(silent = false) {
        stopReplayPlayback();
        const wasActive = state.replay.active || state.replay.pickingBar;
        const full = state.replay.fullData;
        state.replay.active = false;
        state.replay.pickingBar = false;
        state.replay.fullData = null;

        document.getElementById('mc-replay-bar')?.classList.add('hidden');
        document.getElementById('mc-btn-replay')?.classList.remove('active');
        setPickBanner(false);

        const ap = getActivePane();
        if (wasActive && ap && full) {
            ap.renderData(full);
            updateRsNhHeaderBadge(ap.rsNhState || null);
            updateEarningsHeaderWarning(ap.eventsData || null);
            startLivePolling();
            if (!silent) showToast('Exited Bar Replay — Live feed resumed', 'info');
        }
    }

    // ==================== INDICATOR TEMPLATES ====================
    function getUserTemplates() {
        return safeReadJson(TEMPLATES_KEY, []);
    }

    function applyTemplate(tpl) {
        if (!tpl) return;
        state.indicators = { ...DEFAULT_INDICATORS, ...(tpl.indicators || {}) };
        if (tpl.chartType) state.chartType = tpl.chartType;
        savePrefs();
        setChartType(state.chartType);
        const ap = getActivePane();
        updateRsNhHeaderBadge(ap?.rsNhState || null);
        updateEarningsHeaderWarning(state.replay.active ? null : (ap?.eventsData || null));
        renderIndicatorsModalList();
        renderObjectTree();
        closeAllDropdowns();
        showToast(`Applied template: ${tpl.name}`, 'success');
    }

    function renderTemplatesMenu() {
        const listEl = document.getElementById('mc-templates-list');
        if (!listEl) return;
        const all = [...BUILTIN_TEMPLATES, ...getUserTemplates()];
        listEl.innerHTML = all.map(tpl => `
            <div style="display:flex;align-items:center;gap:2px;">
                <button type="button" class="mc-dropdown-item" data-tpl-id="${escapeHtml(tpl.id)}" style="flex:1;">
                    <span>${escapeHtml(tpl.name)}</span>
                    <span class="mc-dropdown-kbd">${tpl.builtin ? 'Preset' : 'Saved'}</span>
                </button>
                ${tpl.builtin ? '' : `<button type="button" class="mc-obj-act-btn danger" data-del-tpl="${escapeHtml(tpl.id)}" title="Delete template">×</button>`}
            </div>
        `).join('');

        listEl.querySelectorAll('[data-tpl-id]').forEach(btn => {
            btn.addEventListener('click', () => {
                const id = btn.getAttribute('data-tpl-id');
                const found = all.find(t => t.id === id);
                if (found) applyTemplate(found);
            });
        });
        listEl.querySelectorAll('[data-del-tpl]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const id = btn.getAttribute('data-del-tpl');
                const next = getUserTemplates().filter(t => t.id !== id);
                safeWriteJson(TEMPLATES_KEY, next);
                renderTemplatesMenu();
            });
        });
    }

    // ==================== STRONG START & SESSION METRICS ENGINE ====================
    function extractSessionMetrics(candles, isIntraday) {
        if (!Array.isArray(candles) || candles.length < 2) {
            return { today: null, prior: null, avgVol20d: null, atr14: null };
        }
        const atrSeries = calculateATRSeries(candles, 14);
        const atr14 = atrSeries.length ? atrSeries[atrSeries.length - 1].value : null;

        if (!isIntraday) {
            const last = candles[candles.length - 1];
            const prev = candles[candles.length - 2];
            const priorSlice = candles.slice(Math.max(0, candles.length - 21), candles.length - 1);
            const avgVol20d = priorSlice.length
                ? priorSlice.reduce((a, b) => a + (Number(b.volume) || 0), 0) / priorSlice.length
                : null;
            return {
                today: {
                    open: Number(last.open),
                    high: Number(last.high),
                    low: Number(last.low),
                    close: Number(last.close),
                    volume: Number(last.volume) || 0,
                    open15mVol: null
                },
                prior: {
                    open: Number(prev.open),
                    high: Number(prev.high),
                    low: Number(prev.low),
                    close: Number(prev.close),
                    volume: Number(prev.volume) || 0
                },
                avgVol20d,
                atr14: atr14 || (Number(last.high) - Number(last.low))
            };
        }

        // Group intraday Unix-epoch bars by IST trading date (UTC+5:30)
        const byDay = new Map();
        for (const c of candles) {
            if (typeof c.time !== 'number' || !Number.isFinite(c.time)) continue;
            const d = new Date(c.time * 1000 + 19800000);
            const day = d.toISOString().slice(0, 10);
            const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
            let g = byDay.get(day);
            if (!g) {
                g = { day, open: Number(c.open), high: Number(c.high), low: Number(c.low), close: Number(c.close), volume: 0, open15mVol: 0, hasOpen15m: false };
                byDay.set(day, g);
            }
            if (Number(c.high) > g.high) g.high = Number(c.high);
            if (Number(c.low) < g.low) g.low = Number(c.low);
            g.close = Number(c.close);
            const v = Number(c.volume) || 0;
            g.volume += v;
            if (mins >= 555 && mins < 585) {
                g.open15mVol += v;
                g.hasOpen15m = true;
            }
        }
        const days = Array.from(byDay.values());
        if (!days.length) return { today: null, prior: null, avgVol20d: null, atr14 };
        const today = days[days.length - 1];
        const prior = days.length >= 2 ? days[days.length - 2] : null;
        // Approximate daily ATR from multi-day intraday sessions if available
        let dailyAtr = atr14;
        if (days.length >= 2) {
            const trs = [];
            for (let i = 1; i < days.length; i++) {
                const cur = days[i];
                const prv = days[i - 1];
                trs.push(Math.max(cur.high - cur.low, Math.abs(cur.high - prv.close), Math.abs(cur.low - prv.close)));
            }
            if (trs.length) dailyAtr = trs.reduce((a, b) => a + b, 0) / trs.length;
        }
        return {
            today: { ...today, open15mVol: today.hasOpen15m ? today.open15mVol : null },
            prior,
            avgVol20d: null,
            atr14: dailyAtr || (today.high - today.low)
        };
    }

    function getOpen15mRec(sym) {
        const s = cleanSym(sym);
        if (!s) return null;
        const local = state.open15mCache.get(s);
        const shared = (typeof window.getOpen15mVolRecord === 'function')
            ? window.getOpen15mVolRecord(s)
            : (window.watchlistOpen15mVolMap ? window.watchlistOpen15mVolMap[s] : null);
        if (shared && (!local || (shared.ts || 0) >= (local.ts || 0))) {
            state.open15mCache.set(s, shared);
            return shared;
        }
        return local || shared || null;
    }

    function setOpen15mRec(sym, rec) {
        const s = cleanSym(sym);
        if (!s || !rec) return;
        const stamped = { ...rec, ts: rec.ts || Date.now() };
        state.open15mCache.set(s, stamped);
        if (typeof window.setOpen15mVolRecord === 'function') {
            window.setOpen15mVolRecord(s, stamped);
        } else {
            window.watchlistOpen15mVolMap = window.watchlistOpen15mVolMap || {};
            window.watchlistOpen15mVolMap[s] = stamped;
        }
    }

    async function fetchOpen15mBatch(symbols, force = false) {
        const cleanList = Array.from(new Set((symbols || []).map(cleanSym).filter(Boolean)))
            .filter(sym => force || !getOpen15mRec(sym))
            .slice(0, 120);
        if (!cleanList.length) return;
        try {
            const res = await fetch('/api/watchlist/open_15m_volume', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ symbols: cleanList, force })
            });
            if (!res.ok) return;
            const json = await res.json();
            const map = json?.data || {};
            const now = Date.now();
            Object.entries(map).forEach(([k, rec]) => {
                const sym = cleanSym(k);
                if (sym && rec) setOpen15mRec(sym, { ...rec, ts: now });
            });
        } catch (_) {}
    }

    async function ensureOpen15mForSymbol(symbol, paneData) {
        const sym = cleanSym(symbol);
        if (!sym) return;
        const hit = getOpen15mRec(sym);
        if (!hit || (Date.now() - (hit.ts || 0)) > 10 * 60_000) {
            await fetchOpen15mBatch([sym], false);
        }
        const ap = getActivePane();
        if (ap && cleanSym(ap.symbol) === sym) {
            updateTradeCockpit(paneData || ap.data);
        }
    }

    function updateStrongStartHeaderPill(ev) {
        const pill = document.getElementById('mc-strong-start-pill');
        if (!pill) return;
        if (!ev) {
            pill.style.display = 'none';
            return;
        }
        pill.style.display = 'inline-flex';
        pill.classList.remove('confirmed', 'forming', 'neutral');
        const slTxt = ev.lodStopPct != null ? ` · SL ${ev.lodStopPct.toFixed(1)}%` : '';
        if (ev.confirmed) {
            pill.classList.add('confirmed');
            pill.textContent = `⚡ Strong Start${slTxt}`;
        } else if (ev.extended) {
            pill.classList.add('forming');
            pill.textContent = `⚡ 3/3 · SL >6%`;
        } else if (ev.forming) {
            pill.classList.add('forming');
            pill.textContent = `⚡ Forming 2/3${slTxt}`;
        } else {
            pill.classList.add('neutral');
            pill.textContent = `SS ${ev.pillars}/3`;
        }
        const vStr = ev.vol15mPct != null ? `${Math.round(ev.vol15mPct)}%${ev.vol15mExact ? '' : '~'}` : '--';
        const vRule = ev.vol15mExact ? '≥20%' : `≥${ev.rvolThreshold || 100}% ${ev.rvolModeLabel || 'Pace'}`;
        const pdhStr = ev.pdh > 0 ? `₹${ev.pdh.toFixed(2)}` : '--';
        const pdhState = ev.abovePdh ? 'Above' : (ev.wickedAbovePdh ? 'Rejected (wicked >PDH)' : 'Below');
        const lodStr = ev.lod > 0 ? `₹${ev.lod.toFixed(2)}` : '--';
        const gapVal = ev.gapPct != null ? ev.gapPct : 0;
        pill.title = `Strong Start (${ev.pillars}/3${ev.extended ? ' · Extended SL >6%' : ''}) · Gap ${gapVal >= 0 ? '+' : ''}${gapVal.toFixed(2)}% (≥0.5%) · 30m Vol (09:15–09:45) ${vStr} (${vRule}) · ${pdhState} PDH ${pdhStr} · LoD Stop ${lodStr} (${ev.lodStopPct != null ? ev.lodStopPct.toFixed(2) + '%' : '--'}). Click to size with LoD Stop.`;
    }

    // ==================== TRADE COCKPIT & 1R POSITION SIZER ====================
    function updateTradeCockpit(data) {
        const candles = data?.candles || [];
        if (candles.length < 2) {
            updateStrongStartHeaderPill(null);
            return;
        }
        const ap = getActivePane();
        const sym = cleanSym(ap?.symbol || state.ticker);
        const interval = ap?.interval || state.interval || '1d';
        const isIntra = isIntradayInterval(interval);
        const isHigherTf = interval === '1wk' || interval === '1mo';
        const sess = extractSessionMetrics(candles, isIntra);
        if (!sess.today) {
            updateStrongStartHeaderPill(null);
            return;
        }

        const wlItem = state.watchlistItems.find(it => it.ticker === sym) || null;
        const wlMapRec = (window.watchlistDataMap && (window.watchlistDataMap[sym] || window.watchlistDataMap[`NSE:${sym}`])) || null;
        const rec15 = getOpen15mRec(sym);

        const dailySrc = isHigherTf ? (wlMapRec || wlItem || data?.stock_info || null) : null;
        const today = (isHigherTf && dailySrc && Number(dailySrc.close || dailySrc.price) > 0)
            ? {
                open: Number(dailySrc.open || sess.today.open),
                high: Number(dailySrc.high || sess.today.high),
                low: Number(dailySrc.low || sess.today.low),
                close: Number(dailySrc.close || dailySrc.price || sess.today.close),
                volume: Number(dailySrc.volume || 0),
                open15mVol: null
            }
            : sess.today;
        const priorFromCandles = isHigherTf ? null : sess.prior;
        const priorPdhFallback = Number(
            wlMapRec?.prev_high || wlMapRec?.pdh || wlMapRec?.prev_day_high || wlMapRec?.['high[1]'] ||
            wlItem?.prev_high || wlItem?.pdh || wlItem?.prev_day_high ||
            data?.stock_info?.prev_high || data?.stock_info?.prev_day_high || 0
        );
        const priorCloseFallback = Number(
            wlMapRec?.prev_close || wlMapRec?.previous_close || wlItem?.prev_close || data?.stock_info?.prev_close || 0
        );
        const prior = {
            high: (priorFromCandles && priorFromCandles.high > 0) ? priorFromCandles.high : priorPdhFallback,
            low: (priorFromCandles && priorFromCandles.low > 0) ? priorFromCandles.low : 0,
            close: (priorFromCandles && priorFromCandles.close > 0) ? priorFromCandles.close : priorCloseFallback
        };

        const prevClose = prior.close > 0 ? prior.close : priorCloseFallback;
        const gapRaw = prevClose > 0 && today.open > 0
            ? ((today.open - prevClose) / prevClose) * 100
            : (dailySrc && dailySrc.gap_pct != null && isFinite(Number(dailySrc.gap_pct)) ? Number(dailySrc.gap_pct) : null);
        const avgVol20d = Number(
            rec15?.avgVol20d ||
            (!isHigherTf ? sess.avgVol20d : 0) ||
            wlMapRec?.avg_volume_20d || wlMapRec?.average_volume_20d ||
            wlItem?.avg_vol_20d || 0
        );
        const sessionRvolPct = avgVol20d > 0 && today.volume > 0 ? (today.volume / avgVol20d) * 100 : null;

        let exact15mVol = null;
        let exact15mPct = null;
        let exact15mSource = null;
        if (rec15 && rec15.open15mVolPct !== null && rec15.open15mVolPct !== undefined && isFinite(Number(rec15.open15mVolPct)) && rec15.source !== 'unavailable') {
            exact15mVol = rec15.open15mVol != null ? Number(rec15.open15mVol) : null;
            exact15mPct = Number(rec15.open15mVolPct);
            exact15mSource = rec15.source || '5m_candles';
        } else if (today.open15mVol !== null && today.open15mVol > 0 && avgVol20d > 0) {
            exact15mVol = today.open15mVol;
            exact15mPct = (today.open15mVol / avgVol20d) * 100;
            exact15mSource = '5m_candles';
        }

        const pdh = prior.high > 0 ? prior.high : 0;
        const lod = today.low > 0 ? today.low : 0;
        const atr14 = sess.atr14 || (today.high - today.low);

        const canonical = (typeof window.evaluateStrongStartMetrics === 'function')
            ? window.evaluateStrongStartMetrics({
                cleanSym: sym,
                rec15m: rec15,
                gapPct: gapRaw,
                gapRaw,
                rvolPct: sessionRvolPct,
                open15mVol: exact15mVol,
                open15mVolPct: exact15mPct,
                vol15mSource: exact15mSource,
                abovePriorDayHigh: pdh > 0 && today.close > pdh,
                currentPrice: today.close,
                dayLow: lod > 0 ? lod : null,
                dayHigh: today.high > 0 ? today.high : null,
                openPrice: today.open > 0 ? today.open : null,
                prevDayHigh: pdh > 0 ? pdh : null,
                dailyAtr: atr14 > 0 ? atr14 : null
            })
            : (() => {
                const pace = (typeof window.getOpenStrengthRvolThreshold === 'function')
                    ? window.getOpenStrengthRvolThreshold()
                    : { threshold: 100, label: 'EOD', isOpening15m: false };
                const volExact = Boolean(exact15mPct !== null) || (pace.isOpening15m && sessionRvolPct !== null);
                const effVol = exact15mPct !== null ? exact15mPct : sessionRvolPct;
                const effThresh = volExact ? 20 : pace.threshold;
                const gPass = gapRaw !== null && gapRaw >= 0.5;
                const vPass = effVol !== null && effVol >= effThresh;
                const pPass = pdh > 0 && today.close > pdh;
                const wPdh = pdh > 0 && !pPass && today.high > pdh;
                const sRisk = today.close > 0 && lod > 0 && lod <= today.close ? ((today.close - lod) / today.close) * 100 : null;
                const sPass = sRisk !== null && sRisk <= 6.0;
                const pCount = (gPass ? 1 : 0) + (vPass ? 1 : 0) + (pPass ? 1 : 0);
                const ext = pCount === 3 && sRisk !== null && !sPass;
                const conf = pCount === 3 && (sRisk === null || sPass);
                return {
                    gapPct: gapRaw != null ? Math.round(gapRaw * 100) / 100 : null,
                    effectiveVolPct: effVol,
                    vol15mExact: volExact,
                    vol15mSource: exact15mSource || (pace.isOpening15m ? 'live_open' : 'pace_fallback'),
                    rvolThreshold: effThresh,
                    rvolModeLabel: volExact ? '30m' : pace.label,
                    gapPass: gPass,
                    vol15mPass: vPass,
                    pdhPass: pPass,
                    abovePriorDayHigh: pPass,
                    wickedAbovePdh: wPdh,
                    stopRiskPct: sRisk,
                    stopRiskPass: sPass,
                    pillars: pCount,
                    confirmed: conf,
                    extended: ext,
                    forming: pCount === 2,
                    missingPillar: !gPass ? 'Gap ≥+0.5%' : (!vPass ? (volExact ? '30m Vol ≥20%' : `${pace.label} RVOL ≥${effThresh}%`) : (!pPass ? (wPdh ? 'Reclaim >PDH (wick rejected)' : 'Close >PDH') : null))
                };
            })();

        if (!isHigherTf) {
            let queueNeedsRender = false;
            if (wlItem) {
                if (pdh > 0 && Math.abs((Number(wlItem.prev_high) || 0) - pdh) > 0.01) {
                    wlItem.prev_high = pdh;
                    wlItem.prev_day_high = pdh;
                    wlItem.pdh = pdh;
                    queueNeedsRender = true;
                }
                if (avgVol20d > 0 && !(Number(wlItem.avg_vol_20d) > 0)) {
                    wlItem.avg_vol_20d = avgVol20d;
                    queueNeedsRender = true;
                }
                if (today.open > 0 && !(Number(wlItem.open) > 0)) { wlItem.open = today.open; queueNeedsRender = true; }
                if (today.low > 0 && !(Number(wlItem.low) > 0)) { wlItem.low = today.low; queueNeedsRender = true; }
                if (today.high > 0 && !(Number(wlItem.high) > 0)) { wlItem.high = today.high; queueNeedsRender = true; }
                if (prevClose > 0 && !(Number(wlItem.prev_close) > 0)) { wlItem.prev_close = prevClose; queueNeedsRender = true; }
            }
            if (wlMapRec) {
                if (pdh > 0 && !(Number(wlMapRec.prev_high) > 0)) {
                    wlMapRec.prev_high = pdh;
                    wlMapRec.prev_day_high = pdh;
                    wlMapRec.pdh = pdh;
                }
                if (avgVol20d > 0 && !(Number(wlMapRec.avg_volume_20d) > 0)) {
                    wlMapRec.avg_volume_20d = avgVol20d;
                }
            }
            if (queueNeedsRender) {
                renderWatchlistQueue();
            }
        }

        const gapPct = canonical.gapPct != null ? canonical.gapPct : 0;
        const vol15mPct = canonical.effectiveVolPct;
        const vol15mExact = Boolean(canonical.vol15mExact);
        const abovePdh = Boolean(canonical.pdhPass);
        const wickedAbovePdh = Boolean(canonical.wickedAbovePdh);
        const lodStopPct = canonical.stopRiskPct;
        const passGap = Boolean(canonical.gapPass);
        const passVol = Boolean(canonical.vol15mPass);
        const passLodTight = Boolean(canonical.stopRiskPass);
        const pillars = canonical.pillars;
        const confirmed = Boolean(canonical.confirmed);
        const extended = Boolean(canonical.extended);
        const forming = Boolean(canonical.forming);
        const rvolThreshold = canonical.rvolThreshold || 15;
        const rvolModeLabel = canonical.rvolModeLabel || '15m';

        const evalObj = {
            sym, gapPct, vol15mPct, vol15mExact, rvolThreshold, rvolModeLabel,
            pdh, abovePdh, wickedAbovePdh, lod, lodStopPct,
            passGap, passVol, passLodTight, pillars, confirmed, extended, forming,
            missingPillar: canonical.missingPillar
        };
        state.lastStrongStartEval = evalObj;
        updateStrongStartHeaderPill(evalObj);

        const setTxt = (id, txt, cls) => {
            const el = document.getElementById(id);
            if (!el) return;
            el.textContent = txt;
            if (cls !== undefined) el.className = cls;
        };

        const volStr = vol15mPct !== null ? `${vol15mPct.toFixed(0)}%${vol15mExact ? '' : '~'}` : '--%';
        setTxt('mc-decision-rvol-badge', `${vol15mExact ? '15m' : rvolModeLabel} ${volStr}`);
        setTxt('mc-dec-gap', `${gapPct >= 0 ? '+' : ''}${gapPct.toFixed(2)}%`, `mc-metric-val ${passGap ? 'pass' : 'fail'}`);
        setTxt('mc-dec-gap-status', passGap ? 'Gap Confirmed' : 'Need ≥+0.5%');
        setTxt('mc-dec-rvol', volStr, `mc-metric-val ${passVol ? 'pass' : 'fail'}`);
        setTxt('mc-dec-rvol-status', vol15mExact ? (canonical.vol15mSource === 'live_open' ? 'Live 15m Open' : '5m Open Bars') : `Est. ${rvolModeLabel} (≥${rvolThreshold}%)`);
        setTxt('mc-dec-pdh', abovePdh ? 'ABOVE' : (wickedAbovePdh ? 'REJECTED' : 'BELOW'), `mc-metric-val ${abovePdh ? 'pass' : 'warn'}`);
        setTxt('mc-dec-pdh-status', pdh > 0 ? (wickedAbovePdh ? `Wicked > ₹${pdh.toFixed(2)}` : `PDH ₹${pdh.toFixed(2)}`) : 'PDH Unavailable');
        setTxt('mc-dec-lod', lodStopPct !== null ? `${lodStopPct.toFixed(2)}%` : '--%', `mc-metric-val ${passLodTight ? 'pass' : 'warn'}`);
        setTxt('mc-dec-lod-status', lod > 0 ? `LoD ₹${lod.toFixed(2)}` : 'Day Low Floor');
        setTxt('mc-dec-range', sessionRvolPct !== null ? `${sessionRvolPct.toFixed(0)}%` : '--%', `mc-metric-val ${sessionRvolPct !== null && sessionRvolPct >= 100 ? 'pass' : ''}`);
        setTxt('mc-dec-range-status', avgVol20d > 0 ? `20D Avg ${formatVolume(avgVol20d)}` : 'Full-Day vs 20D');
        setTxt('mc-dec-atr', `₹${atr14.toFixed(2)}`, 'mc-metric-val');
        setTxt('mc-dec-atr-status', `${today.close > 0 ? ((atr14 / today.close) * 100).toFixed(2) : '--'}% of CMP`);

        const setChk = (id, ok, lbl) => {
            const el = document.getElementById(id);
            if (!el) return;
            el.textContent = `${ok ? '✓' : '·'} ${lbl}`;
            el.className = `mc-chk-item ${ok ? 'pass' : 'fail'}`;
        };
        setChk('mc-chk-gap', passGap, 'Gap ≥0.5%');
        setChk('mc-chk-rvol', passVol, vol15mExact ? '30m Vol ≥20%' : `${rvolModeLabel} RVOL ≥${rvolThreshold}%`);
        setChk('mc-chk-pdh', abovePdh, 'Close > PDH');
        setChk('mc-chk-lod', passLodTight, 'LoD Stop ≤6%');

        if (confirmed) {
            setTxt('mc-decision-verdict-tag', '⚡ Strong Start Confirmed (3/3)', 'mc-verdict-label bull');
            setTxt('mc-decision-verdict-sub', `Gap + ${vol15mExact ? '30m Volume (09:15–09:45)' : rvolModeLabel + ' RVOL'} + Close > PDH aligned. Anchor stop at Day Low ₹${lod.toFixed(2)} (${lodStopPct != null ? lodStopPct.toFixed(1) + '%' : '--'}).`);
        } else if (extended) {
            setTxt('mc-decision-verdict-tag', 'Strong Start 3/3 · Extended (SL >6%)', 'mc-verdict-label warn');
            setTxt('mc-decision-verdict-sub', `All 3 opening pillars met, but Day Low stop ₹${lod.toFixed(2)} is ${lodStopPct != null ? lodStopPct.toFixed(1) + '%' : '--'} away (>6% max risk). Wait for tighter pullback.`);
        } else if (forming) {
            const missing = canonical.missingPillar || (!passGap ? 'Gap ≥+0.5%' : (!passVol ? '30m Vol ≥20%' : 'Close > PDH'));
            setTxt('mc-decision-verdict-tag', 'Strong Start Forming (2/3)', 'mc-verdict-label warn');
            setTxt('mc-decision-verdict-sub', `Waiting on ${missing} to confirm entry; Day Low stop ₹${lod.toFixed(2)}.`);
        } else {
            setTxt('mc-decision-verdict-tag', `No Strong Start (${pillars}/3)`, 'mc-verdict-label bear');
            setTxt('mc-decision-verdict-sub', 'Opening strength criteria not yet aligned. Stalk pullback or pivot reclaim.');
        }

        renderOpenJournalBanner();
    }

    function seedSizerForTicker(data) {
        const candles = data?.candles || [];
        if (candles.length < 2) return;
        const ap = getActivePane();
        const sess = extractSessionMetrics(candles, isIntradayInterval(ap?.interval || state.interval));
        const today = sess.today || candles[candles.length - 1];
        const entryEl = document.getElementById('mc-sizer-entry');
        const stopEl = document.getElementById('mc-sizer-stop');
        if (entryEl) entryEl.value = today.close.toFixed(2);
        if (stopEl) {
            const stop = today.low > 0 && today.low < today.close ? today.low : +(today.close * 0.97).toFixed(2);
            stopEl.value = stop.toFixed(2);
        }
        updateSizerMetrics();
    }

    function applySizerPreset(mode) {
        const ap = getActivePane();
        const candles = ap?.displayCandles || [];
        if (candles.length < 2) return;
        const sess = extractSessionMetrics(candles, isIntradayInterval(ap?.interval || state.interval));
        const today = sess.today || candles[candles.length - 1];
        const prior = sess.prior || candles[candles.length - 2];
        const atr = sess.atr14 || (today.high - today.low);

        const entryEl = document.getElementById('mc-sizer-entry');
        const stopEl = document.getElementById('mc-sizer-stop');
        if (!entryEl || !stopEl) return;

        const entry = today.close;
        let stop = today.low;
        if (mode === 'atr') stop = Math.max(0.05, entry - atr);
        else if (mode === 'pdl') stop = prior.low;
        else stop = today.low;

        entryEl.value = entry.toFixed(2);
        stopEl.value = stop.toFixed(2);
        updateSizerMetrics();
        if (state.sizerPreviewActive) renderSizerPreviewLines();
    }

    function getSizerCalculation() {
        const entry = parseFloat(document.getElementById('mc-sizer-entry')?.value || '0');
        const stop = parseFloat(document.getElementById('mc-sizer-stop')?.value || '0');
        const risk = parseFloat(document.getElementById('mc-sizer-risk')?.value || '5000');
        const isShort = stop > entry && entry > 0;
        const rps = Math.abs(entry - stop);
        if (!isFinite(entry) || !isFinite(stop) || entry <= 0 || rps <= 0) {
            return { valid: false, entry, stop, risk, qty: 0, slPct: 0, capital: 0, t1: 0, t2: 0, t3: 0, isShort };
        }
        const qty = Math.max(1, Math.floor(risk / rps));
        const slPct = (rps / entry) * 100;
        const capital = qty * entry;
        const dir = isShort ? -1 : 1;
        return {
            valid: true,
            entry, stop, risk, qty, slPct, capital, isShort,
            t1: +(entry + dir * rps * 1.5).toFixed(2),
            t2: +(entry + dir * rps * 2.0).toFixed(2),
            t3: +(entry + dir * rps * 3.0).toFixed(2)
        };
    }

    function updateSizerMetrics() {
        const c = getSizerCalculation();
        const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
        set('mc-sizer-qty', c.valid ? c.qty.toLocaleString('en-IN') : '0');
        set('mc-sizer-slpct', c.valid ? `${c.slPct.toFixed(2)}%` : '--');
        set('mc-sizer-capital', c.valid ? `₹${Math.round(c.capital).toLocaleString('en-IN')}` : '₹0');
        set('mc-sizer-t1', c.valid ? `₹${c.t1.toFixed(2)}` : '--');
        set('mc-sizer-t2', c.valid ? `₹${c.t2.toFixed(2)}` : '--');
        set('mc-sizer-t3', c.valid ? `₹${c.t3.toFixed(2)}` : '--');
    }

    function clearSizerPreviewLines() {
        const ap = getActivePane();
        if (!ap || !ap.mainSeries) return;
        ap.sizerPriceLines.forEach(l => { try { ap.mainSeries.removePriceLine(l); } catch (_) {} });
        ap.sizerPriceLines = [];
    }

    function renderSizerPreviewLines() {
        clearSizerPreviewLines();
        const ap = getActivePane();
        const c = getSizerCalculation();
        if (!ap || !ap.mainSeries || !c.valid) return;
        const add = (price, title, color, style) => {
            try {
                ap.sizerPriceLines.push(ap.mainSeries.createPriceLine({
                    price, color, lineWidth: 1.5, lineStyle: style, axisLabelVisible: true, title
                }));
            } catch (_) {}
        };
        add(c.entry, `ENTRY (${c.qty})`, '#38bdf8', 0);
        add(c.stop, `STOP (-${c.slPct.toFixed(1)}%)`, '#ef4444', 2);
        add(c.t2, `TARGET 2R`, '#10b981', 2);
        add(c.t3, `TARGET 3R`, '#22c55e', 3);
    }

    async function fetchOpenJournalTrades() {
        try {
            const headers = typeof window.getJournalScopeHeaders === 'function' ? window.getJournalScopeHeaders() : {};
            const res = await fetch('/api/journal', { headers });
            if (!res.ok) return;
            const json = await res.json();
            const allTrades = Array.isArray(json?.data) ? json.data : (Array.isArray(json) ? json : []);
            state.openJournalTrades = allTrades.filter(t => String(t.status || 'open').toLowerCase() === 'open');
            renderOpenJournalBanner();
        } catch (_) {}
    }

    function renderOpenJournalBanner() {
        const banner = document.getElementById('mc-sizer-open-pos');
        if (!banner) return;
        const sym = getActivePane()?.symbol || state.ticker;
        const open = state.openJournalTrades.find(t => cleanSym(t.ticker || t.symbol) === sym);
        if (!open) {
            banner.classList.add('hidden');
            return;
        }
        const entry = Number(open.entry || open.entry_price || open.entryPrice || 0);
        const qty = Number(open.qty || open.quantity || 0);
        const cmp = state.lastPrice || entry;
        const pnl = (cmp - entry) * qty;
        banner.classList.remove('hidden');
        banner.textContent = `Open Journal Trade: ${qty} sh @ ₹${entry.toFixed(2)} · Unrealized ${pnl >= 0 ? '+' : ''}₹${Math.round(pnl).toLocaleString('en-IN')}`;
    }

    async function logSizerToJournal() {
        const c = getSizerCalculation();
        if (!c.valid) {
            showToast('Enter valid Entry & Stop prices first', 'error');
            return;
        }
        const btn = document.getElementById('mc-sizer-log-btn');
        if (btn) btn.disabled = true;
        try {
            const sym = getActivePane()?.symbol || state.ticker;
            const tradeId = `mc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
            const scopeHeaders = typeof window.getJournalScopeHeaders === 'function' ? window.getJournalScopeHeaders() : {};
            const res = await fetch('/api/journal', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...scopeHeaders },
                body: JSON.stringify({
                    id: tradeId,
                    ticker: sym,
                    name: state.intel?.name || sym,
                    date: new Date().toISOString().split('T')[0],
                    setupLabel: `MomentumCharts Pro (${c.isShort ? 'Short' : 'Long'})`,
                    swingband: state.intel?.mcs?.tier || '',
                    entry: c.entry,
                    stop: c.stop,
                    initialStop: c.stop,
                    target1: c.t1 || Number((c.entry + (c.isShort ? -1 : 1) * Math.abs(c.entry - c.stop)).toFixed(2)),
                    target2: c.t2,
                    target3: c.t3,
                    qty: c.qty,
                    riskAmount: c.risk,
                    initialRiskAmount: c.risk,
                    status: 'open',
                    notes: `Logged from MomentumCharts Pro (${state.interval.toUpperCase()})`
                })
            });
            const json = await res.json();
            if (res.ok && json.success !== false) {
                showToast(`Logged ${sym} (${c.qty} sh @ ₹${c.entry.toFixed(2)}) to Trade Journal`, 'success');
                await fetchOpenJournalTrades();
                if (typeof window.fetchJournalFromBackend === 'function') {
                    window.fetchJournalFromBackend();
                }
                const ap = getActivePane();
                if (ap && ap.data) ap._renderKeyLevels(ap.displayCandles, ap.data);
            } else {
                showToast(json.error || 'Could not log trade to journal', 'error');
            }
        } catch (_) {
            showToast('Network error logging trade to journal', 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    // ==================== WATCHLIST QUEUE DRAWER ====================
    async function fetchWatchlists(forceFresh = false, opts = {}) {
        const keepActive = Boolean(opts && opts.keepActive);
        try {
            const url = forceFresh ? '/api/v1/watchlist/lists?fresh=1' : '/api/v1/watchlist/lists';
            const res = await fetch(url);
            if (!res.ok) return;
            const json = await res.json();
            const lists = Array.isArray(json?.lists) ? json.lists : (Array.isArray(json?.data) ? json.data : []);
            state.watchlistLists = lists;
            state.wlListsFetchedAt = Date.now();
            const sel = document.getElementById('mc-watchlist-select');
            if (sel && lists.length) {
                const storedId = keepActive && state.activeWatchlistId
                    ? state.activeWatchlistId
                    : (window.safeStorage ? window.safeStorage.getItem('tv_active_watchlist_id') : null);
                state.activeWatchlistId = (lists.find(l => String(l.id) === String(storedId))?.id) || lists[0].id;
                const getListCount = (l) => Number(l.symbolCount ?? l.symbol_count ?? l.count ?? (Array.isArray(l.symbols) ? l.symbols.length : 0));
                sel.innerHTML = lists.map(l => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.name)} (${getListCount(l)})</option>`).join('');
                sel.value = state.activeWatchlistId;
                // Only load default watchlist if a custom queue wasn't already mounted while lists were fetching
                if (!keepActive && state.wlLoadSeq === 0) {
                    await loadWatchlistItems(state.activeWatchlistId);
                }
            }
        } catch (err) {
            console.warn('[MomentumCharts] Watchlist list load error:', err);
        }
    }

    function computeWlItemStrongStart(it) {
        if (!it) {
            return { gapPct: 0, vol15mPct: null, hasExact15: false, passGap: false, passVol: false, passPdh: false, pillars: 0, confirmed: false, extended: false, forming: false, lodStopPct: null, missingPillar: null };
        }
        if (typeof window.evaluateOpenStrength === 'function') {
            const rec15 = getOpen15mRec(it.ticker);
            if (rec15) setOpen15mRec(it.ticker, rec15);
            const ev = window.evaluateOpenStrength({
                clean_ticker: it.ticker,
                ticker: it.ticker,
                close: it.close,
                open: it.open,
                high: it.high,
                low: it.low,
                prev_close: it.prev_close,
                prev_high: it.prev_high || it.pdh || it.prev_day_high,
                pdh: it.pdh || it.prev_high || it.prev_day_high,
                prev_day_high: it.prev_day_high || it.prev_high || it.pdh,
                volume: it.volume,
                avg_volume_20d: it.avg_vol_20d,
                gap_pct: it.gap_pct,
                change: it.change_pct
            });
            return {
                gapPct: ev.gapPct != null ? ev.gapPct : 0,
                vol15mPct: ev.effectiveVolPct,
                hasExact15: Boolean(ev.vol15mExact),
                rvolThreshold: ev.rvolThreshold,
                rvolModeLabel: ev.rvolModeLabel,
                passGap: Boolean(ev.gapPass),
                passVol: Boolean(ev.vol15mPass),
                passPdh: Boolean(ev.pdhPass),
                wickedAbovePdh: Boolean(ev.wickedAbovePdh),
                pillars: ev.pillars,
                confirmed: Boolean(ev.confirmed),
                extended: Boolean(ev.extended),
                forming: Boolean(ev.forming),
                lodStopPct: ev.stopRiskPct,
                missingPillar: ev.missingPillar
            };
        }
        const open = Number(it.open || 0);
        const prevClose = Number(it.prev_close || 0);
        const close = Number(it.close || 0);
        const low = Number(it.low || 0);
        const pdh = Number(it.prev_high || it.pdh || it.prev_day_high || 0);
        const gapPct = prevClose > 0 && open > 0 ? ((open - prevClose) / prevClose) * 100 : (Number(it.gap_pct) || 0);
        const rec15 = getOpen15mRec(it.ticker);
        const hasExact15 = Boolean(rec15 && rec15.open15mVolPct !== null && rec15.open15mVolPct !== undefined && isFinite(Number(rec15.open15mVolPct)) && rec15.source !== 'unavailable');
        const avg20 = Number(rec15?.avgVol20d || it.avg_vol_20d || 0);
        const vol15mPct = hasExact15
            ? Number(rec15.open15mVolPct)
            : (avg20 > 0 && Number(it.volume) > 0 ? (Number(it.volume) / avg20) * 100 : null);
        const paceThreshold = hasExact15 ? 15 : 100;
        const passGap = gapPct >= 0.5;
        const passVol = vol15mPct !== null && vol15mPct >= paceThreshold;
        const passPdh = pdh > 0 && close > pdh;
        const pillars = (passGap ? 1 : 0) + (passVol ? 1 : 0) + (passPdh ? 1 : 0);
        const lodStopPct = close > 0 && low > 0 && low <= close ? ((close - low) / close) * 100 : null;
        const stopOk = lodStopPct === null || lodStopPct <= 6.0;
        return {
            gapPct, vol15mPct, hasExact15, passGap, passVol, passPdh, pillars,
            confirmed: pillars === 3 && stopOk,
            extended: pillars === 3 && !stopOk,
            forming: pillars === 2,
            lodStopPct
        };
    }

    function getVisibleWatchlistQueueRows() {
        const filter = (document.getElementById('mc-wl-filter-input')?.value || '').trim().toUpperCase();
        let rows = filter
            ? state.watchlistItems.filter(it => it.ticker.includes(filter))
            : state.watchlistItems.slice();

        if (state.wlFlagFilter && state.wlFlagFilter !== 'all') {
            rows = rows.filter(it => state.wlColorFlags[it.ticker] === state.wlFlagFilter);
        }

        rows = rows.map(it => ({ ...it, _ss: computeWlItemStrongStart(it) }));
        if (state.wlStrongStartOnly) {
            rows = rows
                .filter(it => it._ss.confirmed || it._ss.extended || it._ss.forming)
                .sort((a, b) => (Number(b._ss.confirmed) - Number(a._ss.confirmed)) || (b._ss.pillars - a._ss.pillars) || ((b._ss.vol15mPct || 0) - (a._ss.vol15mPct || 0)) || (b._ss.gapPct - a._ss.gapPct));
        }
        return rows;
    }

    function setSymbolFlag(sym, flagKey, silent = false) {
        const clean = cleanSym(sym);
        if (!clean) return;
        if (!flagKey || flagKey === 'none') {
            delete state.wlColorFlags[clean];
            saveJsonMapSafe(WL_FLAGS_KEY, state.wlColorFlags);
            renderWatchlistQueue();
            updateCycleCounterUI();
            if (!silent) showToast(`Cleared flag on ${clean}`, 'info');
            return;
        }
        const meta = WL_FLAGS_BY_KEY[flagKey];
        if (!meta) return;
        state.wlColorFlags[clean] = flagKey;
        saveJsonMapSafe(WL_FLAGS_KEY, state.wlColorFlags);
        renderWatchlistQueue();
        updateCycleCounterUI();
        if (!silent) showToast(`${clean} flagged ${meta.label}`, 'info');
    }

    function toggleSymbolFlag(sym, flagKey) {
        const clean = cleanSym(sym);
        if (!clean) return;
        if (state.wlColorFlags[clean] === flagKey) setSymbolFlag(clean, null);
        else setSymbolFlag(clean, flagKey);
    }

    function cycleSymbolFlag(sym) {
        const clean = cleanSym(sym);
        if (!clean) return;
        const cur = state.wlColorFlags[clean];
        const idx = cur ? WL_FLAGS.findIndex(f => f.key === cur) : -1;
        if (idx === WL_FLAGS.length - 1) setSymbolFlag(clean, null);
        else setSymbolFlag(clean, WL_FLAGS[idx + 1].key);
    }

    function setWatchlistFlagFilter(flagKey) {
        state.wlFlagFilter = flagKey || 'all';
        document.querySelectorAll('#mc-wl-flag-bar [data-flag-filter]').forEach(btn => {
            btn.classList.toggle('active', btn.getAttribute('data-flag-filter') === state.wlFlagFilter);
        });
        renderWatchlistQueue();
        updateCycleCounterUI();
    }

    function parseBulkPasteSections(rawText) {
        const lines = String(rawText || '').replace(/\r\n/g, '\n').split('\n');
        const sections = [];
        let curSec = { name: '', tickers: [] };
        const pushCur = () => {
            if (curSec.tickers.length > 0 || curSec.name) {
                sections.push(curSec);
            }
        };
        const cleanToken = (tok) => {
            const s = String(tok || '').trim().toUpperCase()
                .replace(/^NSE:/, '').replace(/^BSE:/, '')
                .replace(/\.NS$/, '').replace(/\.BO$/, '');
            if (!s || !/^[A-Z0-9&._-]{1,20}$/.test(s)) return '';
            return s;
        };
        const globalSeen = new Set();
        for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line) continue;
            if (line.startsWith('###')) {
                const secName = line.replace(/^#+\s*/, '').trim();
                if (secName) {
                    pushCur();
                    curSec = { name: secName.slice(0, 60), tickers: [] };
                }
                continue;
            }
            const parts = line.split(/[\s,;]+/).map(cleanToken).filter(Boolean);
            for (const p of parts) {
                if (globalSeen.has(p)) continue;
                globalSeen.add(p);
                curSec.tickers.push(p);
            }
        }
        pushCur();
        const totalSymbols = Array.from(globalSeen).length;
        const namedSections = sections.filter(s => s.name).length;
        return { sections, totalSymbols, namedSections };
    }

    function updateBulkPastePreview() {
        const input = document.getElementById('mc-bulk-paste-input');
        const preview = document.getElementById('mc-bulk-paste-preview');
        if (!input || !preview) return;
        const parsed = parseBulkPasteSections(input.value);
        if (!parsed.totalSymbols) {
            preview.textContent = '0 symbols';
            return;
        }
        preview.textContent = parsed.namedSections > 0
            ? `${parsed.totalSymbols} symbols across ${parsed.namedSections} section${parsed.namedSections > 1 ? 's' : ''}`
            : `${parsed.totalSymbols} symbol${parsed.totalSymbols > 1 ? 's' : ''}`;
    }

    function openBulkPasteModal(prefillText = '') {
        closeAllDropdowns();
        closeAllModals();
        const modal = document.getElementById('mc-bulk-paste-modal');
        const input = document.getElementById('mc-bulk-paste-input');
        if (!modal || !input) return;
        if (prefillText) input.value = prefillText;
        updateBulkPastePreview();
        modal.classList.add('open');
        setTimeout(() => input.focus(), 40);
    }

    async function submitBulkPasteImport() {
        const input = document.getElementById('mc-bulk-paste-input');
        const btn = document.getElementById('mc-bulk-paste-submit');
        if (!input) return;
        const parsed = parseBulkPasteSections(input.value);
        if (!parsed.totalSymbols) {
            showToast('No valid symbols found to import', 'error');
            return;
        }
        if (btn) btn.disabled = true;
        try {
            let wlId = state.activeWatchlistId;
            if (!wlId && state.watchlistLists.length > 0) wlId = state.watchlistLists[0].id;
            let imported = 0;
            for (const sec of parsed.sections) {
                if (!sec.tickers.length && !sec.name) continue;
                const res = await fetch('/api/v1/watchlist/sections', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        name: sec.name || (state.watchlistSections[0]?.name || 'General'),
                        watchlist_id: wlId || undefined,
                        tickers: sec.tickers
                    })
                });
                if (res.ok) imported += sec.tickers.length;
            }
            if (input) input.value = '';
            closeAllModals();
            if (wlId) state.wlItemsCache.delete(String(wlId));
            await loadWatchlistItems(wlId, true);
            showToast(`Imported ${imported} symbol${imported === 1 ? '' : 's'} into watchlist`, 'success');
        } catch (err) {
            showToast('Bulk import failed — please try again', 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    function buildExportText(includeSections) {
        const secs = state.watchlistSections;
        if (includeSections && Array.isArray(secs) && secs.length > 0) {
            const lines = [];
            secs.forEach(s => {
                if (!s.tickers || !s.tickers.length) return;
                if (s.name) lines.push(`### ${s.name.toUpperCase()}`);
                lines.push(s.tickers.map(t => `NSE:${t}`).join(','));
            });
            if (lines.length) return lines.join('\n');
        }
        return state.watchlistTickers.map(t => `NSE:${t}`).join(',');
    }

    function updateExportPreview() {
        const chk = document.getElementById('mc-wl-export-sections');
        const out = document.getElementById('mc-wl-export-output');
        const cnt = document.getElementById('mc-wl-export-count');
        if (!out) return;
        out.value = buildExportText(chk ? chk.checked : true);
        if (cnt) cnt.textContent = `${state.watchlistTickers.length} symbols`;
    }

    function openExportWatchlistModal() {
        closeAllDropdowns();
        closeAllModals();
        const modal = document.getElementById('mc-wl-export-modal');
        if (!modal) return;
        updateExportPreview();
        modal.classList.add('open');
    }

    function copyExportCsv() {
        const out = document.getElementById('mc-wl-export-output');
        if (!out || !out.value) {
            showToast('Watchlist is empty', 'info');
            return;
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(out.value)
                .then(() => showToast('Copied watchlist to clipboard', 'success'))
                .catch(() => {
                    out.select();
                    try { document.execCommand('copy'); showToast('Copied watchlist to clipboard', 'success'); }
                    catch (_) { showToast('Copy blocked by browser', 'error'); }
                });
        } else {
            out.select();
            try { document.execCommand('copy'); showToast('Copied watchlist to clipboard', 'success'); }
            catch (_) { showToast('Copy blocked by browser', 'error'); }
        }
    }

    function downloadExportTxt() {
        const out = document.getElementById('mc-wl-export-output');
        if (!out || !out.value) {
            showToast('Watchlist is empty', 'info');
            return;
        }
        const wlMeta = state.watchlistLists.find(l => String(l.id) === String(state.activeWatchlistId));
        const safeName = String(wlMeta?.name || 'watchlist').replace(/[^a-zA-Z0-9_-]+/g, '_').toLowerCase();
        const blob = new Blob([out.value], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${safeName}.txt`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast(`Downloaded ${safeName}.txt`, 'success');
    }

    function buildWatchlistItemsFromRaw(rawEntries) {
        const items = [];
        const seen = new Set();
        const wlDataMap = (window.watchlistDataMap && typeof window.watchlistDataMap === 'object') ? window.watchlistDataMap : {};
        const globalStocksMap = new Map();
        if (Array.isArray(window.stocksData)) {
            window.stocksData.forEach(s => {
                const k = cleanSym(s?.clean_ticker || s?.ticker || s?.symbol);
                if (k) globalStocksMap.set(k, s);
            });
        }

        const addEntry = (raw) => {
            const isStr = typeof raw === 'string';
            const sym = cleanSym(isStr ? raw : (raw?.ticker || raw?.symbol || raw?.clean_ticker));
            if (!sym || seen.has(sym)) return;
            seen.add(sym);
            const qCached = state.wlQuoteCache.get(sym) || null;
            const cached = wlDataMap[sym] || wlDataMap[`NSE:${sym}`] || globalStocksMap.get(sym) || {};
            const src = isStr ? { ...cached, ...(qCached || {}) } : { ...cached, ...(qCached || {}), ...raw };
            const resolvedPdh = Number(src.prev_high || src.pdh || src.prev_day_high || src['high[1]'] || src.high1 || src.previous_day_high || 0);
            items.push({
                ticker: sym,
                close: Number(src.close || src.ltp || src.price || 0),
                open: Number(src.open || 0),
                high: Number(src.high || 0),
                low: Number(src.low || 0),
                prev_close: Number(src.prev_close || src.previous_close || src['close[1]'] || 0),
                prev_high: resolvedPdh,
                prev_day_high: resolvedPdh,
                pdh: resolvedPdh,
                volume: Number(src.volume || 0),
                avg_vol_20d: Number(src.avg_volume_20d || src.average_volume_20d || src.avg_vol_20d || src.average_volume || 0),
                gap_pct: Number(src.gap_pct ?? src.gap ?? 0),
                change_pct: Number(src.change_pct ?? src.change ?? 0)
            });
        };

        (Array.isArray(rawEntries) ? rawEntries : []).forEach(addEntry);
        return items;
    }

    function hydrateWatchlistQueueQuotes(syms, reqWlId, reqSeq) {
        if (!Array.isArray(syms) || !syms.length) return;
        const isStale = () => {
            if (reqSeq !== undefined && reqSeq !== state.wlLoadSeq) return true;
            if (reqWlId !== undefined && String(state.activeWatchlistId) !== String(reqWlId)) return true;
            return false;
        };

        if (state.wlQuoteAbortCtrl) {
            try { state.wlQuoteAbortCtrl.abort(); } catch (_) {}
        }
        const quoteCtrl = new AbortController();
        state.wlQuoteAbortCtrl = quoteCtrl;

        const nowTs = Date.now();
        const QUOTE_TTL_MS = 30_000;
        const symsNeedingQuote = syms.filter(sym => {
            const c = state.wlQuoteCache.get(sym);
            return !(c && Number(c.close) > 0 && (nowTs - c._ts) < QUOTE_TTL_MS);
        });

        const applyQuotesList = (quotes) => {
            if (isStale()) return false;
            if (!Array.isArray(quotes) || !quotes.length) return false;
            const qBySym = new Map();
            const stamp = Date.now();
            quotes.forEach(qt => {
                const s = cleanSym(qt.clean_ticker || qt.symbol || qt.ticker);
                if (!s) return;
                qBySym.set(s, qt);
                const px = Number(qt.close || qt.ltp || qt.price || 0);
                if (px > 0) {
                    const prev = state.wlQuoteCache.get(s) || {};
                    const resolvedPdh = Number(qt.prev_high || qt.pdh || qt.prev_day_high || qt['high[1]'] || qt.high1 || qt.previous_day_high || prev.prev_high || 0);
                    state.wlQuoteCache.set(s, {
                        ...prev,
                        close: px,
                        open: Number(qt.open) > 0 ? Number(qt.open) : (prev.open || 0),
                        high: Number(qt.high) > 0 ? Number(qt.high) : (prev.high || 0),
                        low: Number(qt.low) > 0 ? Number(qt.low) : (prev.low || 0),
                        prev_close: Number(qt.prev_close || qt.previous_close || qt['close[1]']) > 0
                            ? Number(qt.prev_close || qt.previous_close || qt['close[1]'])
                            : (prev.prev_close || 0),
                        prev_high: resolvedPdh,
                        pdh: resolvedPdh,
                        prev_day_high: resolvedPdh,
                        volume: Number(qt.volume) > 0 ? Number(qt.volume) : (prev.volume || 0),
                        avg_vol_20d: Number(qt.avg_volume_20d || qt.average_volume_20d || qt.average_volume) > 0
                            ? Number(qt.avg_volume_20d || qt.average_volume_20d || qt.average_volume)
                            : (prev.avg_vol_20d || 0),
                        gap_pct: (qt.gap_pct !== undefined && qt.gap_pct !== null && !isNaN(Number(qt.gap_pct)))
                            ? Number(qt.gap_pct)
                            : ((qt.gap !== undefined && qt.gap !== null && !isNaN(Number(qt.gap))) ? Number(qt.gap) : (prev.gap_pct || 0)),
                        change_pct: (qt.change_pct !== undefined && qt.change_pct !== null && !isNaN(Number(qt.change_pct)))
                            ? Number(qt.change_pct)
                            : ((qt.change !== undefined && qt.change !== null && !isNaN(Number(qt.change))) ? Number(qt.change) : (prev.change_pct || 0)),
                        _ts: stamp
                    });
                }
            });

            let updated = false;
            state.watchlistItems.forEach(it => {
                const qt = qBySym.get(it.ticker);
                if (!qt) return;
                const px = Number(qt.close || qt.ltp || qt.price || 0);
                if (px > 0) {
                    it.close = px;
                    updated = true;
                }
                if (Number(qt.open) > 0) it.open = Number(qt.open);
                if (Number(qt.high) > 0) it.high = Number(qt.high);
                if (Number(qt.low) > 0) it.low = Number(qt.low);
                if (Number(qt.prev_close || qt.previous_close || qt['close[1]']) > 0) {
                    it.prev_close = Number(qt.prev_close || qt.previous_close || qt['close[1]']);
                }
                const resolvedPdh = Number(qt.prev_high || qt.pdh || qt.prev_day_high || qt['high[1]'] || qt.high1 || qt.previous_day_high || 0);
                if (resolvedPdh > 0) {
                    it.prev_high = resolvedPdh;
                    it.prev_day_high = resolvedPdh;
                    it.pdh = resolvedPdh;
                }
                if (Number(qt.volume) > 0) it.volume = Number(qt.volume);
                if (Number(qt.avg_volume_20d || qt.average_volume_20d || qt.average_volume) > 0) {
                    it.avg_vol_20d = Number(qt.avg_volume_20d || qt.average_volume_20d || qt.average_volume);
                }
                if (qt.gap_pct !== undefined && qt.gap_pct !== null && !isNaN(Number(qt.gap_pct))) {
                    it.gap_pct = Number(qt.gap_pct);
                } else if (qt.gap !== undefined && qt.gap !== null && !isNaN(Number(qt.gap))) {
                    it.gap_pct = Number(qt.gap);
                }
                if (qt.change_pct !== undefined && qt.change_pct !== null && !isNaN(Number(qt.change_pct))) {
                    it.change_pct = Number(qt.change_pct);
                } else if (qt.change !== undefined && qt.change !== null && !isNaN(Number(qt.change))) {
                    it.change_pct = Number(qt.change);
                }
            });
            if (updated) {
                renderWatchlistQueue();
                updateCycleCounterUI();
            }
            return updated;
        };

        const runOpen15mLazy = () => {
            if (isStale() || quoteCtrl.signal.aborted) return;
            fetchOpen15mBatch(syms, false)
                .then(() => {
                    if (isStale()) return;
                    renderWatchlistQueue();
                    updateCycleCounterUI();
                })
                .catch(() => null);
        };

        if (symsNeedingQuote.length === 0) {
            if (state.wlStrongStartOnly) runOpen15mLazy();
            return;
        }

        fetch('/api/watchlist/live_quotes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: quoteCtrl.signal,
            body: JSON.stringify({ symbols: symsNeedingQuote, fast: true })
        })
            .then(r => (r.ok ? r.json() : null))
            .catch(() => null)
            .then(async (qJson) => {
                if (isStale() || quoteCtrl.signal.aborted) return;
                const quotes = Array.isArray(qJson?.quotes) ? qJson.quotes : [];
                applyQuotesList(quotes);

                const missing = state.watchlistItems
                    .filter(it => !(Number(it.close) > 0))
                    .map(it => it.ticker);
                if (missing.length > 0 && !isStale() && !quoteCtrl.signal.aborted) {
                    try {
                        const fbRes = await fetch('/api/fetch_symbols', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            signal: quoteCtrl.signal,
                            body: JSON.stringify({ symbols: missing, live: true })
                        });
                        if (fbRes.ok && !isStale()) {
                            const fbJson = await fbRes.json();
                            const fbList = Array.isArray(fbJson?.stocks)
                                ? fbJson.stocks
                                : (Array.isArray(fbJson?.data) ? fbJson.data : []);
                            applyQuotesList(fbList);
                        }
                    } catch (_) {}
                }

                // Defer 15m Strong Start enrichment until quotes settle so switching stays instantaneous
                runOpen15mLazy();
            });
    }

    async function loadWatchlistItems(wlId, opts = {}) {
        const forceRefresh = Boolean(opts && opts.forceRefresh);
        const wlKey = wlId ? String(wlId) : '';
        const reqSeq = ++state.wlLoadSeq;

        if (state.wlAbortCtrl) {
            try { state.wlAbortCtrl.abort(); } catch (_) {}
        }
        if (state.wlQuoteAbortCtrl) {
            try { state.wlQuoteAbortCtrl.abort(); } catch (_) {}
        }
        const ctrl = new AbortController();
        state.wlAbortCtrl = ctrl;

        // 1. Instant optimistic render from cached items or watchlistLists metadata (0ms perceived switch)
        const nowTs = Date.now();
        const CACHE_TTL_MS = 45_000;
        const cachedEntry = wlKey ? state.wlItemsCache.get(wlKey) : null;
        const listMeta = wlKey ? state.watchlistLists.find(l => String(l.id) === wlKey) : null;
        const localRawTickers = (cachedEntry && Array.isArray(cachedEntry.tickers))
            ? cachedEntry.tickers
            : (Array.isArray(listMeta?.symbols) ? listMeta.symbols : null);
        const isLocalFresh = !forceRefresh && Boolean(
            (cachedEntry && (nowTs - cachedEntry.ts) < CACHE_TTL_MS) ||
            (Array.isArray(listMeta?.symbols) && state.wlListsFetchedAt > 0 && (nowTs - state.wlListsFetchedAt) < CACHE_TTL_MS)
        );

        if (localRawTickers) {
            const optimisticItems = buildWatchlistItemsFromRaw(localRawTickers);
            state.watchlistSections = Array.isArray(cachedEntry?.sections) ? cachedEntry.sections : [];
            state.watchlistItems = optimisticItems;
            state.watchlistTickers = optimisticItems.map(i => i.ticker);
            renderWatchlistQueue();
            updateCycleCounterUI();
            updateWatchlistButtonState();
            if (isLocalFresh) {
                if (optimisticItems.length) {
                    hydrateWatchlistQueueQuotes(optimisticItems.map(i => i.ticker), wlId, reqSeq);
                }
                return;
            }
        } else {
            // Clear stale symbols & sections from previously selected watchlist while loading cold
            state.watchlistSections = [];
            state.watchlistItems = [];
            state.watchlistTickers = [];
            const listEl = document.getElementById('mc-wl-queue-list');
            if (listEl) listEl.innerHTML = '<div class="mc-empty-note">Loading watchlist...</div>';
            updateCycleCounterUI();
        }

        try {
            const params = new URLSearchParams();
            if (wlId) params.set('watchlist_id', wlId);
            if (forceRefresh) params.set('fresh', '1');
            const qs = params.toString();
            const res = await fetch(`/api/v1/watchlist${qs ? '?' + qs : ''}`, { signal: ctrl.signal });
            if (!res.ok) return;
            const json = await res.json();

            // Strict race-condition guard: discard stale responses if user switched watchlists again
            if (reqSeq !== state.wlLoadSeq) return;
            if (wlId && String(state.activeWatchlistId) !== String(wlId)) return;

            const sections = Array.isArray(json?.sections)
                ? json.sections
                : (Array.isArray(json?.data) ? json.data : []);

            const rawEntries = [];
            const parsedSections = [];
            sections.forEach((sec, sIdx) => {
                const list = Array.isArray(sec?.items) ? sec.items : (Array.isArray(sec?.stocks) ? sec.stocks : []);
                const secTickers = [];
                list.forEach(entry => {
                    rawEntries.push(entry);
                    const tk = cleanSym(typeof entry === 'string' ? entry : (entry?.ticker || entry?.symbol || entry?.clean_ticker));
                    if (tk && !secTickers.includes(tk)) secTickers.push(tk);
                });
                parsedSections.push({
                    id: String(sec?.id || `sec-${sIdx}`),
                    name: String(sec?.name || sec?.title || '').trim(),
                    tickers: secTickers
                });
            });

            if (!rawEntries.length && listMeta && Array.isArray(listMeta.symbols)) {
                listMeta.symbols.forEach(entry => rawEntries.push(entry));
            }

            const items = buildWatchlistItemsFromRaw(rawEntries);
            const tickers = items.map(i => i.ticker);

            if (wlKey) {
                state.wlItemsCache.set(wlKey, { tickers, sections: parsedSections, ts: Date.now() });
                if (listMeta) {
                    listMeta.symbols = tickers;
                    listMeta.symbolCount = tickers.length;
                    const sel = document.getElementById('mc-watchlist-select');
                    const opt = sel ? Array.from(sel.options).find(o => String(o.value) === wlKey) : null;
                    if (opt && listMeta.name) opt.textContent = `${listMeta.name} (${tickers.length})`;
                }
            }

            state.watchlistSections = parsedSections;
            state.watchlistItems = items;
            state.watchlistTickers = tickers;
            renderWatchlistQueue();
            updateCycleCounterUI();
            updateWatchlistButtonState();

            if (items.length) {
                hydrateWatchlistQueueQuotes(tickers, wlId, reqSeq);
            }
        } catch (err) {
            if (err && err.name === 'AbortError') return;
        }
    }

    function renderWlRowHtml(it, activeSym) {
        const hasPrice = Number(it.close) > 0;
        const chgVal = Number(it.change_pct || 0);
        const isUp = chgVal >= 0;
        const isAct = it.ticker === activeSym;
        const flagKey = state.wlColorFlags[it.ticker] || '';
        const flagMeta = flagKey ? WL_FLAGS_BY_KEY[flagKey] : null;
        const ss = it._ss;
        const ssTag = ss?.confirmed
            ? `<span class="mc-wl-ss-badge confirmed" title="Strong Start Confirmed (3/3) · Gap ${ss.gapPct >= 0 ? '+' : ''}${ss.gapPct.toFixed(1)}% · 15m ${ss.vol15mPct != null ? Math.round(ss.vol15mPct) + '%' + (ss.hasExact15 ? '' : '~') : '--'} · Close >PDH · SL ${ss.lodStopPct != null ? ss.lodStopPct.toFixed(1) + '%' : '--'}">⚡</span>`
            : (ss?.extended
                ? `<span class="mc-wl-ss-badge forming" title="Strong Start 3/3 · Extended LoD Stop ${ss.lodStopPct != null ? ss.lodStopPct.toFixed(1) + '%' : '--'} (>6%)">3/3!</span>`
                : (ss?.forming ? `<span class="mc-wl-ss-badge forming" title="Strong Start Forming (2/3) · Waiting on ${ss.missingPillar || '3rd pillar'}">2/3</span>` : ''));
        return `
            <div class="mc-wl-row ${isAct ? 'active' : ''}" data-wl-sym="${escapeHtml(it.ticker)}">
                <span class="mc-wl-sym-cell">
                    <button type="button" class="mc-wl-row-flag ${flagMeta ? 'is-flagged' : ''}" data-flag-sym="${escapeHtml(it.ticker)}" style="${flagMeta ? '--flag-c:' + flagMeta.color + ';' : ''}" title="${flagMeta ? flagMeta.label + ' flag — click to cycle' : 'Click to flag color (Shift+1..6 on active chart)'}"></button>
                    <span class="mc-wl-sym">${escapeHtml(it.ticker)}${ssTag}</span>
                </span>
                <span class="mc-wl-price">${hasPrice ? '₹' + it.close.toFixed(2) : '--'}</span>
                <span class="mc-wl-chg ${hasPrice ? (isUp ? 'up' : 'dn') : ''}">${hasPrice ? ((isUp ? '+' : '') + chgVal.toFixed(2) + '%') : '--'}</span>
            </div>
        `;
    }

    function renderWatchlistQueue() {
        const listEl = document.getElementById('mc-wl-queue-list');
        if (!listEl) return;
        const filter = (document.getElementById('mc-wl-filter-input')?.value || '').trim().toUpperCase();
        const rows = getVisibleWatchlistQueueRows();
        const ssBtn = document.getElementById('mc-wl-ss-toggle');
        if (ssBtn) {
            const confCnt = state.watchlistItems.filter(it => computeWlItemStrongStart(it).confirmed).length;
            ssBtn.classList.toggle('active', state.wlStrongStartOnly);
            ssBtn.textContent = confCnt > 0 ? `⚡ SS (${confCnt})` : '⚡ SS';
        }

        if (!rows.length) {
            const emptyMsg = state.wlFlagFilter !== 'all'
                ? `No ${WL_FLAGS_BY_KEY[state.wlFlagFilter]?.label || state.wlFlagFilter}-flagged symbols in this watchlist.`
                : (state.wlStrongStartOnly
                    ? 'No Strong Start (Confirmed or Forming) setups in this watchlist right now.'
                    : (filter ? 'No matching symbols in this watchlist.' : 'This watchlist is empty. Click + Add or Import to add stocks.'));
            listEl.innerHTML = `<div class="mc-empty-note">${emptyMsg}</div>`;
            return;
        }
        const activeSym = getActivePane()?.symbol || state.ticker;
        const hasNamedSections = !state.wlStrongStartOnly && state.watchlistSections.length > 0 && (
            state.watchlistSections.length > 1 ||
            (state.watchlistSections[0].name && !['general', 'default'].includes(state.watchlistSections[0].name.toLowerCase()))
        );
        if (hasNamedSections) {
            const rowBySym = new Map(rows.map(r => [r.ticker, r]));
            const htmlParts = [];
            const wlPrefix = String(state.activeWatchlistId || 'default');
            state.watchlistSections.forEach(sec => {
                const secRows = (sec.tickers || []).map(tk => rowBySym.get(tk)).filter(Boolean);
                if (!secRows.length) return;
                const colKey = `${wlPrefix}::${sec.id}`;
                const isCollapsed = state.wlCollapsedSections.has(colKey);
                const label = sec.name ? `### ${sec.name}` : '### UNGROUPED';
                htmlParts.push(`
                    <div class="mc-wl-sec-hdr" data-sec-colkey="${escapeHtml(colKey)}" title="Click to ${isCollapsed ? 'expand' : 'collapse'} section">
                        <span class="mc-wl-sec-chev">${isCollapsed ? '▸' : '▾'}</span>
                        <span class="mc-wl-sec-name">${escapeHtml(label)}</span>
                        <span class="mc-wl-sec-cnt">${secRows.length}</span>
                    </div>
                `);
                if (!isCollapsed) {
                    secRows.forEach(it => htmlParts.push(renderWlRowHtml(it, activeSym)));
                }
            });
            listEl.innerHTML = htmlParts.join('');
            listEl.querySelectorAll('.mc-wl-sec-hdr').forEach(hdr => {
                hdr.addEventListener('click', () => {
                    const ck = hdr.getAttribute('data-sec-colkey');
                    if (!ck) return;
                    if (state.wlCollapsedSections.has(ck)) state.wlCollapsedSections.delete(ck);
                    else state.wlCollapsedSections.add(ck);
                    saveJsonMapSafe(WL_COLLAPSED_KEY, Array.from(state.wlCollapsedSections));
                    renderWatchlistQueue();
                });
            });
        } else {
            listEl.innerHTML = rows.map(it => renderWlRowHtml(it, activeSym)).join('');
        }

        listEl.querySelectorAll('.mc-wl-row-flag').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const sym = btn.getAttribute('data-flag-sym');
                if (sym) cycleSymbolFlag(sym);
            });
        });
        listEl.querySelectorAll('.mc-wl-row').forEach(row => {
            row.addEventListener('click', () => {
                const sym = row.getAttribute('data-wl-sym');
                if (sym) switchSymbol(sym);
            });
        });
    }

    function refreshWatchlistActiveHighlight() {
        const activeSym = getActivePane()?.symbol || state.ticker;
        document.querySelectorAll('#mc-wl-queue-list .mc-wl-row').forEach(r => {
            r.classList.toggle('active', r.getAttribute('data-wl-sym') === activeSym);
        });
    }

    function getCyclePoolTickers() {
        if (state.wlStrongStartOnly || (state.wlFlagFilter && state.wlFlagFilter !== 'all')) {
            return getVisibleWatchlistQueueRows().map(r => r.ticker);
        }
        return state.watchlistTickers;
    }

    function updateCycleCounterUI() {
        const el = document.getElementById('mc-cycle-counter');
        if (!el) return;
        const pool = getCyclePoolTickers();
        const activeSym = getActivePane()?.symbol || state.ticker;
        const idx = pool.indexOf(activeSym);
        if (idx >= 0) el.textContent = `${idx + 1}/${pool.length}`;
        else el.textContent = `--/${pool.length}`;
    }

    function cycleTicker(dir) {
        const pool = getCyclePoolTickers();
        if (!pool.length) return;
        const activeSym = getActivePane()?.symbol || state.ticker;
        let idx = pool.indexOf(activeSym);
        if (idx < 0) idx = 0;
        else idx = (idx + dir + pool.length) % pool.length;
        switchSymbol(pool[idx]);
    }

    function updateWatchlistButtonState() {
        const txt = document.getElementById('mc-btn-watchlist-text');
        if (!txt) return;
        const sym = getActivePane()?.symbol || state.ticker;
        const inList = state.watchlistTickers.includes(sym);
        txt.textContent = inList ? '✓ Saved' : '+ Add';
        if (window.__mcProHooks?.onWatchlistStateChanged) {
            try { window.__mcProHooks.onWatchlistStateChanged(inList, sym); } catch (_) {}
        }
    }

    async function toggleCurrentInWatchlist() {
        const sym = getActivePane()?.symbol || state.ticker;
        if (!sym) return;
        const inList = state.watchlistTickers.includes(sym);
        try {
            if (inList) {
                await fetch(`/api/v1/watchlist/items?ticker=${encodeURIComponent(sym)}&watchlist_id=${encodeURIComponent(state.activeWatchlistId || '')}`, { method: 'DELETE' });
                showToast(`Removed ${sym} from watchlist`, 'info');
            } else {
                await fetch('/api/v1/watchlist/items', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ ticker: sym, watchlist_id: state.activeWatchlistId })
                });
                showToast(`Added ${sym} to watchlist`, 'success');
            }
            if (state.activeWatchlistId) state.wlItemsCache.delete(String(state.activeWatchlistId));
            state.wlListsFetchedAt = 0;
            await loadWatchlistItems(state.activeWatchlistId, { forceRefresh: true });
        } catch (_) {
            showToast('Could not update watchlist', 'error');
        }
    }

    // ==================== LIVE PRICE ALERTS ====================
    async function fetchAlerts() {
        try {
            const res = await fetch('/api/v1/alerts?active_only=true');
            if (!res.ok) return;
            const json = await res.json();
            state.alerts = Array.isArray(json?.data) ? json.data : [];
            renderAlertsDrawer();
            state.panes.forEach(p => p.renderAlerts());
        } catch (_) {}
    }

    async function createPriceAlert(symbol, conditionType, threshold) {
        const sym = cleanSym(symbol);
        const price = Number(threshold);
        if (!sym || !isFinite(price) || price <= 0) {
            showToast('Enter a valid positive alert price', 'error');
            return;
        }
        try {
            const res = await fetch('/api/v1/alerts', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ symbol: sym, conditionType, threshold: +price.toFixed(2) })
            });
            const json = await res.json();
            if (res.ok && json.success) {
                const arrow = conditionType === 'PRICE_ABOVE' ? '≥' : '≤';
                showToast(`Alert set: ${sym} ${arrow} ₹${price.toFixed(2)}`, 'success');
                await fetchAlerts();
            } else {
                showToast(json.error || 'Failed to create alert', 'error');
            }
        } catch (_) {
            showToast('Network error creating price alert', 'error');
        }
    }

    async function deletePriceAlert(id) {
        try {
            const res = await fetch(`/api/v1/alerts/${encodeURIComponent(id)}`, { method: 'DELETE' });
            if (res.ok) {
                showToast('Price alert deleted', 'info');
                await fetchAlerts();
            }
        } catch (_) {}
    }

    function renderAlertsDrawer() {
        const sym = getActivePane()?.symbol || state.ticker;
        const symTitle = document.getElementById('mc-alert-sym-title');
        if (symTitle) symTitle.textContent = `Active on ${sym}`;

        const symAlerts = state.alerts.filter(a => cleanSym(a.symbol) === sym);
        const railBadge = document.getElementById('mc-rail-alerts-count');
        if (railBadge) {
            railBadge.textContent = String(state.alerts.length);
            railBadge.classList.toggle('hidden', state.alerts.length === 0);
        }

        const renderList = (elId, list, emptyMsg) => {
            const el = document.getElementById(elId);
            if (!el) return;
            if (!list.length) {
                el.innerHTML = `<div class="mc-empty-note">${emptyMsg}</div>`;
                return;
            }
            el.innerHTML = list.map(a => {
                const isUp = String(a.conditionType || '').toUpperCase().includes('ABOVE');
                return `
                    <div class="mc-alert-item">
                        <div class="mc-alert-item-left">
                            <span class="mc-alert-sym">${escapeHtml(a.symbol)}</span>
                            <span class="mc-alert-meta">${isUp ? 'Crossing Up ≥' : 'Crossing Down ≤'} <span class="mc-alert-price">₹${Number(a.threshold).toFixed(2)}</span></span>
                        </div>
                        <button type="button" class="mc-obj-act-btn danger" data-del-alert="${escapeHtml(a.id)}" title="Delete Alert">×</button>
                    </div>
                `;
            }).join('');
            el.querySelectorAll('[data-del-alert]').forEach(btn => {
                btn.addEventListener('click', () => deletePriceAlert(btn.getAttribute('data-del-alert')));
            });
        };

        renderList('mc-alert-list-symbol', symAlerts, 'No price alerts set for this symbol. Right-click any price level on the chart to arm one.');
        renderList('mc-alert-list-all', state.alerts, 'No active NSE alerts configured yet.');
    }

    // ==================== CROSS-ENGINE INTEL & ON-DEMAND AI ANALYST ====================
    async function loadCrossEngineIntel(symbol) {
        const sym = cleanSym(symbol);
        const gridEl = document.getElementById('mc-intel-grid');
        const metaEl = document.getElementById('mc-intel-header-meta');
        const convEl = document.getElementById('mc-intel-conv-label');
        const newsEl = document.getElementById('mc-intel-news-list');
        if (!gridEl) return;

        // Render cached AI result if present for this symbol+interval
        const aiKey = `${sym}_${state.interval}`;
        renderAiOutput(state.aiCache.get(aiKey) || null);

        let intel = state.intelCache.get(sym);
        if (!intel) {
            if (metaEl) metaEl.textContent = `Loading NSE institutional convergence for ${sym}...`;
            try {
                const res = await fetch(`/api/v1/chart/intel/${encodeURIComponent(sym)}`);
                if (res.ok) {
                    const json = await res.json();
                    if (json && json.success) {
                        intel = json;
                        state.intelCache.set(sym, intel);
                    }
                }
            } catch (_) {}
        }

        if (!intel) {
            if (metaEl) metaEl.textContent = `Institutional metadata unavailable for ${sym}.`;
            return;
        }

        const mcap = intel.market_cap_cr ? ` · ₹${Math.round(intel.market_cap_cr).toLocaleString('en-IN')} Cr` : '';
        if (metaEl) metaEl.textContent = `${intel.name || sym} · ${intel.sector || 'NSE Equity'}${mcap}`;
        if (convEl) convEl.textContent = `${intel.convergence_count || 0}/5 Engines`;

        const intelRs = intel.rs_rating != null ? intel.rs_rating : intel.mcs?.rs_rating;
        const intelRsBlue = Boolean(intel.rs_blue_dot || intel.mcs?.rs_blue_dot);
        const ap = getActivePane();
        if (ap && ap.symbol === sym && intelRs != null) {
            if (ap.data && ap.data.stock_info && ap.data.stock_info.rs_rating == null) {
                ap.data.stock_info.rs_rating = intelRs;
                ap.data.stock_info.rs_blue_dot = intelRsBlue;
                ap._renderLegend(null);
            }
            updateRsHeaderBadge(intelRs, intelRsBlue);
        }

        const mcsBase = intel.mcs?.score != null ? `${intel.mcs.score} (${intel.mcs.tier || '-'})` : '--';
        const rsSuffix = intelRs != null ? ` · RS ${Math.round(Number(intelRs))}${intelRsBlue ? ' ★' : ''}` : '';
        const mcsTxt = `${mcsBase}${rsSuffix}`;
        const rrgTxt = intel.rrg?.quadrant || '--';
        const epTxt = intel.ep?.active ? `ACTIVE${intel.ep.gap_pct != null ? ' +' + Number(intel.ep.gap_pct).toFixed(1) + '%' : ''}` : 'Inactive';
        const bsTxt = intel.bull_snort?.active ? `ACTIVE${intel.bull_snort.score ? ' (' + intel.bull_snort.score + ')' : ''}` : 'Inactive';
        const mybTxt = intel.myb?.active ? `${intel.myb.years_below_ath || '?'}Y BO` : 'None';
        const newsTxt = `${intel.news_count_72h || 0} items`;

        gridEl.innerHTML = `
            <div class="mc-intel-cell"><span class="mc-intel-lbl">MCS™ / IBD RS</span><span class="mc-intel-val ${intel.mcs?.active || (intelRs != null && Number(intelRs) >= 80) ? 'hit' : ''}">${escapeHtml(mcsTxt)}</span></div>
            <div class="mc-intel-cell"><span class="mc-intel-lbl">Sector RRG</span><span class="mc-intel-val ${rrgTxt === 'Leading' || rrgTxt === 'Improving' ? 'hit' : ''}">${escapeHtml(rrgTxt)}</span></div>
            <div class="mc-intel-cell"><span class="mc-intel-lbl">Episodic Pivot</span><span class="mc-intel-val ${intel.ep?.active ? 'hit' : ''}">${escapeHtml(epTxt)}</span></div>
            <div class="mc-intel-cell"><span class="mc-intel-lbl">Bull Snort 200D</span><span class="mc-intel-val ${intel.bull_snort?.active ? 'hit' : ''}">${escapeHtml(bsTxt)}</span></div>
            <div class="mc-intel-cell"><span class="mc-intel-lbl">Multi-Year BO</span><span class="mc-intel-val ${intel.myb?.active ? 'hit' : ''}">${escapeHtml(mybTxt)}</span></div>
            <div class="mc-intel-cell"><span class="mc-intel-lbl">72h NSE News</span><span class="mc-intel-val ${intel.news_count_72h > 0 ? 'mid' : ''}">${escapeHtml(newsTxt)}</span></div>
        `;

        if (newsEl) {
            if (Array.isArray(intel.news) && intel.news.length) {
                newsEl.innerHTML = intel.news.map(n => `
                    <a class="mc-news-item" href="${escapeHtml(n.url || '#')}" target="_blank" rel="noopener noreferrer">
                        <div>${escapeHtml(n.title)}</div>
                        <div class="mc-news-meta">${escapeHtml(n.source || 'NSE Wire')}${n.published_at ? ' · ' + escapeHtml(String(n.published_at).slice(0, 16)) : ''}</div>
                    </a>
                `).join('');
            } else {
                newsEl.innerHTML = `<div class="mc-empty-note">No 72h corporate filings or headlines cached for ${escapeHtml(sym)}.</div>`;
            }
        }
    }

    async function runAiChartRead() {
        const ap = getActivePane();
        if (!ap || !ap.displayCandles.length) {
            showToast('Load chart candles before running AI analysis', 'error');
            return;
        }
        const btn = document.getElementById('mc-ai-run-btn');
        const outEl = document.getElementById('mc-ai-output');
        if (btn) { btn.disabled = true; btn.textContent = 'Analyzing Structure...'; }
        if (outEl) outEl.innerHTML = `<div class="mc-empty-note">Running institutional structure read on ${escapeHtml(ap.symbol)} (${ap.interval.toUpperCase()})...</div>`;

        const candles = ap.displayCandles;
        const last = candles[candles.length - 1];
        const prev = candles.length > 1 ? candles[candles.length - 2] : last;
        const ema10 = calculateEMA(candles, 10);
        const ema21 = calculateEMA(candles, 21);
        const ema50 = calculateEMA(candles, 50);
        const ema200 = calculateEMA(candles, 200);
        const rsi = calculateRSI(candles, 14);
        const macd = calculateMACD(candles, 12, 26, 9);
        const st = calculateSupertrend(candles, 10, 3);
        const atr = calculateATRSeries(candles, 14);
        const slice252 = candles.slice(-252);
        const vpvr = ap.vpvrProfile || calculateVPVR(candles.slice(-140), 30);

        const payload = {
            symbol: ap.symbol,
            interval: ap.interval,
            cmp: last.close,
            change_pct: prev.close > 0 ? +(((last.close - prev.close) / prev.close) * 100).toFixed(2) : 0,
            indicators: {
                ema10: ema10.length ? ema10[ema10.length - 1].value : null,
                ema21: ema21.length ? ema21[ema21.length - 1].value : null,
                ema50: ema50.length ? ema50[ema50.length - 1].value : null,
                ema200: ema200.length ? ema200[ema200.length - 1].value : null,
                rsi14: rsi.length ? rsi[rsi.length - 1].value : null,
                macd: macd.macdLine.length ? macd.macdLine[macd.macdLine.length - 1].value : null,
                macdSignal: macd.signalLine.length ? macd.signalLine[macd.signalLine.length - 1].value : null,
                supertrend: st.length ? st[st.length - 1].value : null,
                supertrendDir: st.length ? (st[st.length - 1].dir === 1 ? 'BULLISH' : 'BEARISH') : null,
                atr14: atr.length ? +atr[atr.length - 1].value.toFixed(2) : null,
                mansfieldRs: ap.latestMetrics.mansfieldRs ?? null,
                high52w: +Math.max(...slice252.map(c => c.high)).toFixed(2),
                low52w: +Math.min(...slice252.map(c => c.low)).toFixed(2),
                pdh: prev.high,
                pdl: prev.low
            },
            vpvr: vpvr ? { poc: vpvr.poc, vah: vpvr.vah, val: vpvr.val } : null,
            intel: state.intelCache.get(ap.symbol) || {},
            recent_bars: candles.slice(-20).map(b => ({ t: b.time, o: b.open, h: b.high, l: b.low, c: b.close, v: b.volume }))
        };

        try {
            const res = await fetch('/api/v1/chart/ai-analyze', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const json = await res.json();
            if (!res.ok || !json.success) {
                throw new Error(json.error || `AI analysis failed (${res.status})`);
            }
            const aiKey = `${ap.symbol}_${ap.interval}`;
            state.aiCache.set(aiKey, json.data);
            renderAiOutput(json.data);
        } catch (err) {
            if (outEl) {
                outEl.innerHTML = `<div class="mc-empty-note" style="border-color:rgba(239,68,68,0.45);color:#fecaca;">${escapeHtml(err.message || 'AI Chart Read failed.')}</div>`;
            }
        } finally {
            if (btn) { btn.disabled = false; btn.textContent = 'Refresh AI Chart Read'; }
        }
    }

    function renderAiOutput(data) {
        const outEl = document.getElementById('mc-ai-output');
        if (!outEl) return;
        if (!data) {
            outEl.innerHTML = `<div class="mc-empty-note">Click above to analyze live candle structure, EMA stack, VPVR levels, RSI/MACD, and cross-engine signals.</div>`;
            return;
        }
        const bias = String(data.trend_bias || 'NEUTRAL').toUpperCase();
        const kl = data.key_levels || {};
        const tp = data.trade_plan || {};
        outEl.innerHTML = `
            <div class="mc-ai-card">
                <div class="mc-ai-verdict-row">
                    <span class="mc-ai-verdict">${escapeHtml(data.verdict || 'Structure Read')}</span>
                    <span class="mc-ai-bias ${escapeHtml(bias)}">${escapeHtml(bias)}</span>
                </div>
                <div style="font-size:11px;color:var(--text-institutional-muted,#94a3b8);">${escapeHtml(data.stage || '')}</div>
                <div style="color:var(--text-institutional-primary,#e2e8f0);">${escapeHtml(data.structure_summary || '')}</div>
                <div class="mc-ai-levels">
                    <div><span style="color:#64748b;display:block;">Pivot</span><strong>${kl.pivot ? '₹' + Number(kl.pivot).toFixed(2) : '--'}</strong></div>
                    <div><span style="color:#64748b;display:block;">Support</span><strong style="color:#10b981;">${kl.support ? '₹' + Number(kl.support).toFixed(2) : '--'}</strong></div>
                    <div><span style="color:#64748b;display:block;">Resistance</span><strong style="color:#ef4444;">${kl.resistance ? '₹' + Number(kl.resistance).toFixed(2) : '--'}</strong></div>
                </div>
                <div style="font-size:11.5px;display:flex;flex-direction:column;gap:3px;">
                    <div style="font-weight:700;color:var(--text-institutional-primary,#f1f5f9);">Plan: ${escapeHtml(tp.setup_type || 'Structured Entry')} (${escapeHtml(tp.rr_ratio || '--')})</div>
                    <div class="mc-mono" style="font-size:11px;color:var(--text-institutional-secondary,#cbd5e1);">Entry ₹${tp.entry_price ?? '--'} · SL ₹${tp.stop_loss ?? '--'} · T1 ₹${tp.target_1 ?? '--'} · T2 ₹${tp.target_2 ?? '--'}</div>
                    <div style="font-size:11px;color:var(--text-institutional-muted,#94a3b8);">Invalidation: ${escapeHtml(tp.invalidation || '--')}</div>
                </div>
                ${Array.isArray(data.strengths) && data.strengths.length ? `
                    <div>
                        <div style="font-size:11px;font-weight:700;color:#10b981;margin-bottom:2px;">Strengths</div>
                        <ul class="mc-ai-list">${data.strengths.map(s => `<li>${escapeHtml(s)}</li>`).join('')}</ul>
                    </div>
                ` : ''}
                ${Array.isArray(data.risk_warnings) && data.risk_warnings.length ? `
                    <div>
                        <div style="font-size:11px;font-weight:700;color:#f59e0b;margin-bottom:2px;">Risk Warnings</div>
                        <ul class="mc-ai-list">${data.risk_warnings.map(s => `<li>${escapeHtml(s)}</li>`).join('')}</ul>
                    </div>
                ` : ''}
                ${tp.entry_price && tp.stop_loss ? `
                    <button type="button" class="mc-btn" id="mc-ai-load-sizer">Load Plan into 1R Sizer</button>
                ` : ''}
            </div>
        `;
        const loadBtn = document.getElementById('mc-ai-load-sizer');
        if (loadBtn) {
            loadBtn.addEventListener('click', () => {
                applyLevelsToSizer(Number(tp.entry_price), Number(tp.stop_loss));
            });
        }
    }

    function applyLevelsToSizer(entry, stop) {
        if (!isFinite(entry) || !isFinite(stop) || entry <= 0 || stop <= 0) return;
        const eEl = document.getElementById('mc-sizer-entry');
        const sEl = document.getElementById('mc-sizer-stop');
        if (eEl) eEl.value = entry.toFixed(2);
        if (sEl) sEl.value = stop.toFixed(2);
        updateSizerMetrics();
        state.sizerPreviewActive = true;
        document.getElementById('mc-sizer-preview-btn')?.classList.add('active');
        renderSizerPreviewLines();
        openRightDrawer('cockpit');
        showToast(`Loaded Entry ₹${entry.toFixed(2)} / Stop ₹${stop.toFixed(2)} into 1R Sizer`, 'success');
    }

    // ==================== OBJECT TREE DRAWER ====================
    function describeDrawingRow(d) {
        const names = {
            trendLine: 'Trend Line', ray: 'Ray', extendedLine: 'Extended Line',
            horizontalLine: 'H-Line', horizontalRay: 'H-Ray', verticalLine: 'V-Line',
            parallelChannel: 'Channel', fibRetracement: 'Fib Retrace',
            arc: 'Cup / Arc', path: 'Path Wave',
            longPosition: 'Long R:R', shortPosition: 'Short R:R',
            measure: 'Measure', rectangle: 'Zone Box', arrow: 'Arrow',
            brush: 'Brush', highlighter: 'Highlight',
            text: 'Text Note', callout: 'Callout'
        };
        const base = names[d.type] || d.type;
        const pts = Array.isArray(d.points) ? d.points : [];
        let detail = '';
        if ((d.type === 'longPosition' || d.type === 'shortPosition') && pts.length >= 3) {
            const e = Number(pts[0].price), t = Number(pts[1].price), s = Number(pts[2].price);
            const rw = d.type === 'longPosition' ? (t - e) : (e - t);
            const rk = d.type === 'longPosition' ? (e - s) : (s - e);
            const rr = rk > 0 ? (rw / rk).toFixed(1) : '--';
            detail = `₹${e.toFixed(1)} · ${rr}R`;
        } else if (d.type === 'rectangle' && pts.length >= 2) {
            const lo = Math.min(Number(pts[0].price), Number(pts[1].price));
            const hi = Math.max(Number(pts[0].price), Number(pts[1].price));
            detail = `₹${lo.toFixed(1)}–₹${hi.toFixed(1)}`;
        } else if (d.type === 'measure' && pts.length >= 2) {
            const p0 = Number(pts[0].price) || 0;
            const p1 = Number(pts[1].price) || 0;
            const pct = p0 > 0 ? (((p1 - p0) / p0) * 100) : 0;
            detail = `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
        } else if (pts[0] && pts[0].price != null) {
            detail = `₹${Number(pts[0].price).toFixed(1)}`;
        }
        const note = (d.text && String(d.text).trim()) ? ` · "${String(d.text).trim().slice(0, 18)}"` : '';
        const tfTag = d.visibility === 'current' && d.timeframe ? ` · ${String(d.timeframe).toUpperCase()}` : '';
        return { title: `${base}`, sub: `${detail}${note}${tfTag}` };
    }

    function renderObjectTree() {
        const indEl = document.getElementById('mc-obj-indicators-list');
        const drwEl = document.getElementById('mc-obj-drawings-list');
        const badge = document.getElementById('mc-rail-objects-count');

        const activeInds = INDICATOR_CATALOG.filter(i => state.indicators[i.key]);
        if (indEl) {
            if (!activeInds.length) {
                indEl.innerHTML = `<div class="mc-empty-note">No active studies. Press / or click Indicators to add overlays & oscillators.</div>`;
            } else {
                indEl.innerHTML = activeInds.map(i => `
                    <div class="mc-obj-row">
                        <div class="mc-obj-left">
                            <span class="mc-obj-swatch" style="background:${i.color};"></span>
                            <span class="mc-obj-name">${escapeHtml(i.name)}</span>
                        </div>
                        <div class="mc-obj-actions">
                            <button type="button" class="mc-obj-act-btn danger" data-obj-rm-ind="${i.key}" title="Remove">×</button>
                        </div>
                    </div>
                `).join('');
                indEl.querySelectorAll('[data-obj-rm-ind]').forEach(btn => {
                    btn.addEventListener('click', () => toggleIndicator(btn.getAttribute('data-obj-rm-ind')));
                });
            }
        }

        const drawings = state.drawingManager ? state.drawingManager.store.getDrawings() : [];
        if (badge) {
            badge.textContent = String(drawings.length);
            badge.classList.toggle('hidden', drawings.length === 0);
        }

        if (drwEl) {
            if (!drawings.length) {
                drwEl.innerHTML = `<div class="mc-empty-note">No drawings on this symbol yet. Select any tool from the left rail to annotate.</div>`;
            } else {
                const selId = state.drawingManager?.selectedDrawingId;
                drwEl.innerHTML = [...drawings].reverse().map(d => {
                    const desc = describeDrawingRow(d);
                    return `
                        <div class="mc-obj-row ${d.id === selId ? 'selected' : ''} ${d.hidden ? 'is-hidden' : ''}" data-obj-drw="${escapeHtml(d.id)}">
                            <div class="mc-obj-left">
                                <span class="mc-obj-swatch" style="background:${escapeHtml(d.style?.color || '#3b82f6')};"></span>
                                <div class="mc-obj-label-col">
                                    <span class="mc-obj-name">${escapeHtml(desc.title)}</span>
                                    ${desc.sub ? `<span class="mc-obj-sub mc-mono">${escapeHtml(desc.sub)}</span>` : ''}
                                </div>
                            </div>
                            <div class="mc-obj-actions">
                                <button type="button" class="mc-obj-act-btn" data-obj-up="${escapeHtml(d.id)}" title="Bring Forward">↑</button>
                                <button type="button" class="mc-obj-act-btn" data-obj-dn="${escapeHtml(d.id)}" title="Send Backward">↓</button>
                                <button type="button" class="mc-obj-act-btn" data-obj-set="${escapeHtml(d.id)}" title="Settings">⚙</button>
                                <button type="button" class="mc-obj-act-btn" data-obj-hide="${escapeHtml(d.id)}" title="${d.hidden ? 'Show' : 'Hide'}">${d.hidden ? '○' : '●'}</button>
                                <button type="button" class="mc-obj-act-btn" data-obj-lock="${escapeHtml(d.id)}" title="${d.locked ? 'Unlock' : 'Lock'}">${d.locked ? '🔒' : '🔓'}</button>
                                <button type="button" class="mc-obj-act-btn danger" data-obj-del="${escapeHtml(d.id)}" title="Delete">×</button>
                            </div>
                        </div>
                    `;
                }).join('');

                drwEl.querySelectorAll('[data-obj-drw]').forEach(row => {
                    row.addEventListener('click', () => {
                        if (state.drawingManager) state.drawingManager.selectDrawingById(row.getAttribute('data-obj-drw'));
                    });
                });
                drwEl.querySelectorAll('[data-obj-up]').forEach(btn => {
                    btn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        state.drawingManager?.bringForward(btn.getAttribute('data-obj-up'));
                    });
                });
                drwEl.querySelectorAll('[data-obj-dn]').forEach(btn => {
                    btn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        state.drawingManager?.sendBackward(btn.getAttribute('data-obj-dn'));
                    });
                });
                drwEl.querySelectorAll('[data-obj-set]').forEach(btn => {
                    btn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        const drw = state.drawingManager?.store.getDrawingById(btn.getAttribute('data-obj-set'));
                        if (drw) {
                            state.drawingManager.selectDrawingById(drw.id);
                            window.dispatchEvent(new CustomEvent('mc-open-drawing-settings', { detail: drw }));
                        }
                    });
                });
                drwEl.querySelectorAll('[data-obj-hide]').forEach(btn => {
                    btn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        state.drawingManager?.toggleDrawingHidden(btn.getAttribute('data-obj-hide'));
                    });
                });
                drwEl.querySelectorAll('[data-obj-lock]').forEach(btn => {
                    btn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        state.drawingManager?.toggleDrawingLock(btn.getAttribute('data-obj-lock'));
                    });
                });
                drwEl.querySelectorAll('[data-obj-del]').forEach(btn => {
                    btn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        if (!state.drawingManager) return;
                        const id = btn.getAttribute('data-obj-del');
                        state.drawingManager.store.removeDrawing(id);
                        if (state.drawingManager.selectedDrawingId === id) state.drawingManager.selectedDrawingId = null;
                        state.drawingManager.notifyUI();
                        state.drawingManager.requestRedraw();
                    });
                });
            }
        }
    }

    // ==================== RIGHT DRAWER NAVIGATION ====================
    function openRightDrawer(tabName, toggleIfActive = false) {
        const drawer = document.getElementById('mc-right-drawer');
        if (!drawer) return;

        if (toggleIfActive && state.activeDrawer === tabName && !drawer.classList.contains('collapsed')) {
            drawer.classList.add('collapsed');
            state.activeDrawer = null;
            document.querySelectorAll('#mc-right-rail .mc-rail-btn').forEach(b => b.classList.remove('active'));
        } else {
            drawer.classList.remove('collapsed');
            state.activeDrawer = tabName;
            document.querySelectorAll('#mc-right-rail .mc-rail-btn').forEach(b => {
                b.classList.toggle('active', b.getAttribute('data-rail') === tabName);
            });
            document.querySelectorAll('#mc-right-drawer .mc-drawer-panel').forEach(p => {
                p.classList.toggle('active', p.getAttribute('data-drawer') === tabName);
            });
            if (tabName === 'intel') loadCrossEngineIntel(getActivePane()?.symbol || state.ticker);
            if (tabName === 'alerts') fetchAlerts();
            if (tabName === 'objects') renderObjectTree();
        }
        savePrefs();
        if (window.__mcProHooks?.onDrawerChange) {
            try { window.__mcProHooks.onDrawerChange(state.activeDrawer); } catch (_) {}
        }
        requestAnimationFrame(() => {
            state.panes.forEach(p => p.resize());
            if (window.__mcProHooks?.onResize) {
                try { window.__mcProHooks.onResize(); } catch (_) {}
            }
        });
    }

    // ==================== MODALS (SEARCH, INDICATORS, COMPARE) ====================
    function closeAllDropdowns(skipProPopovers = false) {
        document.querySelectorAll('#view-charts .mc-dropdown-menu.open').forEach(m => m.classList.remove('open'));
        document.getElementById('mc-context-menu')?.classList.remove('open');
        document.getElementById('mc-drawing-context-menu')?.classList.remove('open');
        document.getElementById('mc-drawing-flyout')?.classList.remove('open');
        if (!skipProPopovers && window.__mcProHooks?.closePopovers) {
            try { window.__mcProHooks.closePopovers(); } catch (_) {}
        }
    }

    function closeAllModals() {
        document.querySelectorAll('#view-charts .mc-modal-backdrop.open').forEach(m => m.classList.remove('open'));
    }

    async function openSearchModal(initialChar = '') {
        closeAllDropdowns();
        const modal = document.getElementById('mc-search-modal');
        const input = document.getElementById('mc-search-modal-input');
        if (!modal || !input) return;
        modal.classList.add('open');
        input.value = initialChar;
        setTimeout(() => { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }, 20);
        await querySymbols(initialChar);
    }

    async function querySymbols(q) {
        const listEl = document.getElementById('mc-search-modal-list');
        if (!listEl) return;
        try {
            const res = await fetch(`/api/v1/chart/search?q=${encodeURIComponent(q || '')}`);
            const json = await res.json();
            const items = Array.isArray(json?.results) ? json.results : (Array.isArray(json?.data) ? json.data : []);
            state.searchItems = items;
            state.searchHighlight = 0;
            renderSearchModalList();
        } catch (_) {
            listEl.innerHTML = `<div class="mc-empty-note">Could not query NSE symbol directory.</div>`;
        }
    }

    function renderSearchModalList() {
        const listEl = document.getElementById('mc-search-modal-list');
        if (!listEl) return;
        if (!state.searchItems.length) {
            const rawQ = cleanSym(document.getElementById('mc-search-modal-input')?.value || '');
            listEl.innerHTML = rawQ
                ? `<div class="mc-search-row highlighted" data-pick-sym="${escapeHtml(rawQ)}"><div><div class="mc-search-sym">${escapeHtml(rawQ)}</div><div class="mc-search-name">Load directly on NSE</div></div><span class="mc-search-sector">Enter ↵</span></div>`
                : `<div class="mc-empty-note">Type any NSE stock ticker or index (e.g. RELIANCE, HAL, NIFTY).</div>`;
        } else {
            listEl.innerHTML = state.searchItems.slice(0, 20).map((it, idx) => {
                const sym = cleanSym(it.ticker || it.symbol);
                return `
                    <div class="mc-search-row ${idx === state.searchHighlight ? 'highlighted' : ''}" data-pick-sym="${escapeHtml(sym)}">
                        <div>
                            <div class="mc-search-sym">${escapeHtml(sym)}</div>
                            <div class="mc-search-name">${escapeHtml(it.name || sym)}</div>
                        </div>
                        <span class="mc-search-sector">${escapeHtml(it.sector || 'NSE')}</span>
                    </div>
                `;
            }).join('');
        }
        listEl.querySelectorAll('[data-pick-sym]').forEach(row => {
            row.addEventListener('click', () => {
                const sym = row.getAttribute('data-pick-sym');
                closeAllModals();
                if (sym) switchSymbol(sym);
            });
        });
    }

    function openIndicatorsModal() {
        closeAllDropdowns();
        const modal = document.getElementById('mc-indicators-modal');
        if (!modal) return;
        modal.classList.add('open');
        const input = document.getElementById('mc-ind-modal-search');
        if (input) { input.value = ''; setTimeout(() => input.focus(), 20); }
        renderIndicatorsModalList();
    }

    function renderIndicatorsModalList() {
        const listEl = document.getElementById('mc-ind-modal-list');
        if (!listEl) return;
        const q = (document.getElementById('mc-ind-modal-search')?.value || '').trim().toLowerCase();
        const filtered = INDICATOR_CATALOG.filter(it => {
            if (state.indCategory !== 'all' && it.cat !== state.indCategory) return false;
            if (q && !it.name.toLowerCase().includes(q) && !it.desc.toLowerCase().includes(q)) return false;
            return true;
        });
        listEl.innerHTML = filtered.map(it => {
            const on = !!state.indicators[it.key];
            return `
                <div class="mc-ind-row ${on ? 'enabled' : ''}" data-toggle-ind="${it.key}">
                    <div class="mc-ind-row-info">
                        <span class="mc-ind-row-name"><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${it.color};margin-right:7px;"></span>${escapeHtml(it.name)}</span>
                        <span class="mc-ind-row-desc">${escapeHtml(it.desc)}</span>
                    </div>
                    <span class="mc-ind-toggle-lbl">${on ? 'ACTIVE' : '+ ADD'}</span>
                </div>
            `;
        }).join('') || `<div class="mc-empty-note">No matching indicators found.</div>`;

        listEl.querySelectorAll('[data-toggle-ind]').forEach(row => {
            row.addEventListener('click', () => toggleIndicator(row.getAttribute('data-toggle-ind')));
        });
    }

    function openCompareModal() {
        closeAllDropdowns();
        const modal = document.getElementById('mc-compare-modal');
        if (!modal) return;
        modal.classList.add('open');
        const input = document.getElementById('mc-compare-input');
        if (input) { input.value = ''; setTimeout(() => input.focus(), 20); }
        renderCompareActiveList();
        renderCompareSearchResults('');
    }

    function addCompareSymbol(sym) {
        const s = cleanSym(sym);
        if (!s || state.compareSymbols.includes(s)) return;
        if (state.compareSymbols.length >= 4) {
            showToast('Maximum 4 comparison overlays allowed', 'info');
            return;
        }
        state.compareSymbols.push(s);
        renderCompareActiveList();
        state.panes.forEach(p => p.renderCompareOverlays());
        document.getElementById('mc-scale-pct')?.classList.add('active');
        showToast(`Comparing vs ${s} (% scale)`, 'success');
    }

    function removeCompareSymbol(sym) {
        const s = cleanSym(sym);
        state.compareSymbols = state.compareSymbols.filter(x => x !== s);
        renderCompareActiveList();
        state.panes.forEach(p => {
            p.renderCompareOverlays();
            p._renderLegend(null);
        });
        syncTopbarToActivePane();
    }

    function renderCompareActiveList() {
        const el = document.getElementById('mc-compare-active-list');
        if (!el) return;
        if (!state.compareSymbols.length) {
            el.innerHTML = `<span style="font-size:11.5px;color:#64748b;">Quick add: </span>` +
                ['NIFTY', 'BANKNIFTY', 'RELIANCE', 'TCS'].map(s => `<button type="button" class="mc-mini-btn" data-quick-cmp="${s}">+ ${s}</button>`).join('');
            el.querySelectorAll('[data-quick-cmp]').forEach(btn => {
                btn.addEventListener('click', () => addCompareSymbol(btn.getAttribute('data-quick-cmp')));
            });
            return;
        }
        el.innerHTML = state.compareSymbols.map((s, idx) => `
            <span class="mc-avwap-chip">
                <span style="color:${COMPARE_COLORS[idx % COMPARE_COLORS.length]};">●</span>
                <span>${escapeHtml(s)}</span>
                <button type="button" class="mc-avwap-chip-rm" data-rm-cmp-modal="${escapeHtml(s)}">×</button>
            </span>
        `).join('');
        el.querySelectorAll('[data-rm-cmp-modal]').forEach(btn => {
            btn.addEventListener('click', () => removeCompareSymbol(btn.getAttribute('data-rm-cmp-modal')));
        });
    }

    async function renderCompareSearchResults(q) {
        const listEl = document.getElementById('mc-compare-results');
        if (!listEl) return;
        try {
            const res = await fetch(`/api/v1/chart/search?q=${encodeURIComponent(q || '')}`);
            const json = await res.json();
            const items = Array.isArray(json?.results) ? json.results : (Array.isArray(json?.data) ? json.data : []);
            const defaults = [
                { ticker: 'NIFTY', name: 'NIFTY 50 Benchmark Index', sector: 'Index' },
                { ticker: 'BANKNIFTY', name: 'NIFTY Bank Index', sector: 'Index' }
            ];
            const combined = q ? items : [...defaults, ...items.slice(0, 12)];
            listEl.innerHTML = combined.slice(0, 16).map(it => {
                const sym = cleanSym(it.ticker || it.symbol);
                const added = state.compareSymbols.includes(sym);
                return `
                    <div class="mc-search-row" data-add-cmp="${escapeHtml(sym)}">
                        <div>
                            <div class="mc-search-sym">${escapeHtml(sym)}</div>
                            <div class="mc-search-name">${escapeHtml(it.name || sym)}</div>
                        </div>
                        <span class="mc-search-sector">${added ? 'Active' : '+ Compare'}</span>
                    </div>
                `;
            }).join('');
            listEl.querySelectorAll('[data-add-cmp]').forEach(row => {
                row.addEventListener('click', () => addCompareSymbol(row.getAttribute('data-add-cmp')));
            });
        } catch (_) {}
    }

    // ==================== RIGHT-CLICK CONTEXT MENU ====================
    function openChartContextMenu(e, pane) {
        const menu = document.getElementById('mc-context-menu');
        const hdr = document.getElementById('mc-ctx-price-hdr');
        if (!menu || !pane || !pane.mainChart || !pane.mainSeries) return;

        const rect = pane.mainWrap.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        const price = typeof pane.mainSeries.coordinateToPrice === 'function' ? pane.mainSeries.coordinateToPrice(y) : null;
        const time = pane.mainChart.timeScale().coordinateToTime(x);

        state.ctxState = {
            price: (price != null && isFinite(price)) ? +price.toFixed(2) : null,
            time: time || null,
            paneIdx: pane.index
        };

        if (hdr) {
            hdr.textContent = state.ctxState.price != null
                ? `${pane.symbol} · ₹${state.ctxState.price.toFixed(2)}`
                : `${pane.symbol} Chart Actions`;
        }

        closeAllDropdowns();
        menu.classList.add('open');
        const mw = 236, mh = 330;
        const left = Math.min(window.innerWidth - mw - 10, Math.max(8, e.clientX));
        const top = Math.min(window.innerHeight - mh - 10, Math.max(8, e.clientY));
        menu.style.left = `${left}px`;
        menu.style.top = `${top}px`;
    }

    // ==================== SNAPSHOT EXPORT ====================
    function snapRoundRect(ctx, x, y, w, h, r) {
        const rad = Math.min(r, w / 2, h / 2);
        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(x, y, w, h, rad);
        } else {
            ctx.moveTo(x + rad, y);
            ctx.lineTo(x + w - rad, y);
            ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
            ctx.lineTo(x + w, y + h - rad);
            ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
            ctx.lineTo(x + rad, y + h);
            ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
            ctx.lineTo(x, y + rad);
            ctx.quadraticCurveTo(x, y, x + rad, y);
            ctx.closePath();
        }
    }

    function snapTruncateText(ctx, text, maxW) {
        const s = String(text == null ? '' : text);
        if (!s || maxW <= 6) return '';
        if (ctx.measureText(s).width <= maxW) return s;
        let lo = 0;
        let hi = s.length;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (ctx.measureText(s.slice(0, mid) + '…').width <= maxW) lo = mid;
            else hi = mid - 1;
        }
        return lo > 0 ? s.slice(0, lo) + '…' : '…';
    }

    function snapWrapText(ctx, text, maxW, maxLines) {
        const words = String(text || '').trim().split(/\s+/).filter(Boolean);
        if (!words.length) return [];
        const lines = [];
        let cur = '';
        for (let i = 0; i < words.length; i++) {
            const w = words[i];
            const test = cur ? `${cur} ${w}` : w;
            if (ctx.measureText(test).width <= maxW) {
                cur = test;
            } else {
                if (lines.length === maxLines - 1) {
                    lines.push(snapTruncateText(ctx, cur ? `${cur} ${words.slice(i).join(' ')}` : words.slice(i).join(' '), maxW));
                    return lines;
                }
                if (cur) lines.push(cur);
                cur = w;
            }
        }
        if (cur && lines.length < maxLines) lines.push(cur);
        return lines;
    }

    function snapFmtCr(val) {
        const n = Number(val);
        if (!Number.isFinite(n) || n <= 0) return '—';
        return `₹${Math.round(n).toLocaleString('en-IN')} Cr`;
    }

    function snapFmtSignedPct(val) {
        if (val == null || !Number.isFinite(Number(val))) return '—';
        const n = Math.round(Number(val));
        return `${n >= 0 ? '+' : ''}${n}%`;
    }

    function captureChartCanvas() {
        const ap = getActivePane();
        if (!ap || !ap.mainChart) return null;

        const dm = state.drawingManager;
        const prevSnapMode = dm ? dm._snapshotMode : false;
        let mainCanvas = null;
        try {
            if (dm) dm._snapshotMode = true;
            mainCanvas = typeof ap.mainChart.takeScreenshot === 'function' ? ap.mainChart.takeScreenshot() : null;
        } finally {
            if (dm) dm._snapshotMode = prevSnapMode;
        }
        if (!mainCanvas) return null;

        try {
            const isLight = isChartLightTheme();
            const pal = isLight ? {
                bg: '#ffffff',
                footerBg: '#f8fafc',
                cardBg: 'rgba(255, 255, 255, 0.94)',
                cardBorder: 'rgba(15, 23, 42, 0.16)',
                divider: 'rgba(15, 23, 42, 0.09)',
                rowBorder: 'rgba(15, 23, 42, 0.06)',
                textPrimary: '#0f172a',
                textSecondary: '#334155',
                textMuted: '#64748b',
                green: '#047857',
                red: '#dc2626',
                amber: '#b45309',
                blue: '#2563eb',
                cyan: '#0284c7',
                purple: '#7e22ce',
                dotOff: 'rgba(148, 163, 184, 0.40)',
                vcpBg: 'rgba(5, 150, 105, 0.12)',
                vcpBorder: 'rgba(5, 150, 105, 0.34)',
                stgBg: 'rgba(37, 99, 235, 0.10)',
                stgBorder: 'rgba(37, 99, 235, 0.28)',
                calloutBg: 'rgba(255, 255, 255, 0.94)',
                gaugeBg: 'rgba(15, 23, 42, 0.12)',
                dotBaseBg: '#ffffff',
                dotBaseBorder: 'rgba(15, 23, 42, 0.25)'
            } : {
                bg: '#090d16',
                footerBg: '#0d1320',
                cardBg: 'rgba(13, 19, 32, 0.88)',
                cardBorder: 'rgba(148, 163, 184, 0.22)',
                divider: 'rgba(148, 163, 184, 0.14)',
                rowBorder: 'rgba(148, 163, 184, 0.08)',
                textPrimary: '#f1f5f9',
                textSecondary: '#cbd5e1',
                textMuted: '#94a3b8',
                green: '#34d399',
                red: '#f87171',
                amber: '#fbbf24',
                blue: '#60a5fa',
                cyan: '#38bdf8',
                purple: '#c084fc',
                dotOff: 'rgba(148, 163, 184, 0.34)',
                vcpBg: 'rgba(16, 185, 129, 0.16)',
                vcpBorder: 'rgba(16, 185, 129, 0.36)',
                stgBg: 'rgba(59, 130, 246, 0.14)',
                stgBorder: 'rgba(59, 130, 246, 0.30)',
                calloutBg: 'rgba(9, 13, 22, 0.86)',
                gaugeBg: 'rgba(148, 163, 184, 0.22)',
                dotBaseBg: 'rgba(15, 23, 42, 0.94)',
                dotBaseBorder: 'rgba(148, 163, 184, 0.48)'
            };

            const FONT_SANS = '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
            const FONT_MONO = '"IBM Plex Mono", ui-monospace, SFMono-Regular, monospace';

            const targetCssW = ap.mainTarget?.clientWidth || mainCanvas.width;
            const dpr = Math.max(1, Math.min(3, mainCanvas.width / Math.max(1, targetCssW)));
            const cssW = mainCanvas.width / dpr;
            const mainCssH = mainCanvas.height / dpr;

            // Right price-scale & bottom time-scale geometry
            let priceScaleW = 70;
            try {
                const psw = ap.mainChart.priceScale?.('right')?.width?.();
                if (Number.isFinite(psw) && psw > 30 && psw < 140) priceScaleW = psw;
            } catch (_) {}
            const plotRight = Math.max(120, cssW - priceScaleW);
            const plotBottom = Math.max(120, mainCssH - 26);

            // Capture visible sub-panes (Mansfield RS, RSI, MACD)
            const subCaptures = [];
            let totalSubCssH = 0;
            Object.entries(ap.subCharts || {}).forEach(([key, sc]) => {
                if (!sc || !sc.chart || !sc.el || sc.el.classList.contains('hidden')) return;
                if (typeof sc.chart.takeScreenshot !== 'function') return;
                const scCanvas = sc.chart.takeScreenshot();
                if (!scCanvas || scCanvas.width <= 0 || scCanvas.height <= 0) return;
                const scH = scCanvas.height / dpr;
                subCaptures.push({
                    key,
                    canvas: scCanvas,
                    h: scH,
                    title: sc.titleEl?.textContent?.trim() || key.toUpperCase(),
                    val: sc.valEl?.textContent?.trim() || ''
                });
                totalSubCssH += scH;
            });

            const footerH = 34;
            const totalCssH = mainCssH + totalSubCssH + footerH;

            const out = document.createElement('canvas');
            out.width = Math.round(cssW * dpr);
            out.height = Math.round(totalCssH * dpr);
            const ctx = out.getContext('2d');
            ctx.scale(dpr, dpr);

            // 1. Base Background + Main Chart (candles, MAs, volume bars, price lines, and DrawingPrimitive drawings)
            ctx.fillStyle = pal.bg;
            ctx.fillRect(0, 0, cssW, totalCssH);
            ctx.drawImage(mainCanvas, 0, 0, cssW, mainCssH);

            // 1b. If DrawingManager fallback canvas exists on this pane, render drawings cleanly without handles
            if (dm && ap.index === state.activePaneIndex && dm._fallbackCanvas && typeof dm.render === 'function') {
                ctx.save();
                ctx.beginPath();
                ctx.rect(0, 0, plotRight, plotBottom);
                ctx.clip();
                dm.render(ctx, { width: cssW, height: mainCssH }, { hideSelection: true, skipPreview: true });
                ctx.restore();
            }

            // 2. Gather Live Candles, Dossier, Metrics & OHLC Bar
            const candles = Array.isArray(ap.displayCandles) ? ap.displayCandles : [];
            const lastBar = candles.length ? candles[candles.length - 1] : null;
            const proPayload = (window.__mcProHooks && typeof window.__mcProHooks.getSnapshotPayload === 'function')
                ? (window.__mcProHooks.getSnapshotPayload() || {})
                : {};
            const stockInfo = proPayload.stockInfo || ap.data?.stock_info || {};
            const rawDossier = proPayload.dossier || null;
            const dossier = (rawDossier && (!rawDossier.symbol || cleanSym(rawDossier.symbol) === ap.symbol)) ? rawDossier : null;
            let metrics = proPayload.metrics || null;

            // Ensure metrics always populated even on first frame / fallback
            if (!metrics || (!metrics.hvyBar && candles.length)) {
                const slice252 = candles.slice(-252);
                let hvyBar = null;
                let maxVol = 0;
                for (let i = 0; i < slice252.length; i++) {
                    if ((slice252[i].volume || 0) > maxVol) {
                        maxVol = slice252[i].volume || 0;
                        hvyBar = slice252[i];
                    }
                }
                const adrSlice = candles.slice(-20);
                const adrSum = adrSlice.reduce((a, b) => a + (b.low > 0 ? ((b.high - b.low) / b.low) * 100 : 0), 0);
                metrics = {
                    turnoverCr: (lastBar && lastBar.close > 0 && lastBar.volume > 0) ? +((lastBar.close * lastBar.volume) / 1e7).toFixed(1) : null,
                    adrPct: adrSlice.length ? +(adrSum / adrSlice.length).toFixed(2) : null,
                    vcpDetected: Boolean(metrics?.vcpDetected),
                    vcpContractionCount: metrics?.vcpContractionCount || 0,
                    maxPullbackPct: metrics?.maxPullbackPct ?? null,
                    recentPullbackPct: metrics?.recentPullbackPct ?? null,
                    maxPullbackBar: metrics?.maxPullbackBar ?? null,
                    recentPullbackBar: metrics?.recentPullbackBar ?? null,
                    contractions: Array.isArray(metrics?.contractions) ? metrics.contractions : [],
                    hvyBar,
                    hvyLabel: hvyBar ? `HVY ${formatVolume(hvyBar.volume)}` : null
                };
            }

            // 3. Top-Left Chart HUD (OHLCV, RS, Moving Averages, Pullback / ATR Extension Strip)
            ctx.save();
            ctx.beginPath();
            ctx.rect(0, 0, Math.max(120, plotRight - 135), mainCssH);
            ctx.clip();

            let hudX = 12;
            let hudY = 18;
            const tfLabel = String(ap.interval || '1D').toUpperCase();
            const rsMeta = getRsTierMeta(stockInfo?.rs_rating ?? stockInfo?.rs_percentile, stockInfo?.rs_blue_dot);

            // Row 1: Ticker · TF · NSE · RS · O H L C (%) · V + Vol Tags
            ctx.textBaseline = 'alphabetic';
            ctx.textAlign = 'left';
            ctx.font = `700 13px ${FONT_SANS}`;
            ctx.fillStyle = pal.textPrimary;
            ctx.fillText(ap.symbol, hudX, hudY);
            hudX += ctx.measureText(ap.symbol).width + 7;

            ctx.font = `600 11px ${FONT_MONO}`;
            ctx.fillStyle = pal.textMuted;
            const tfStr = `${tfLabel} · NSE`;
            ctx.fillText(tfStr, hudX, hudY);
            hudX += ctx.measureText(tfStr).width + 8;

            ctx.font = `700 11px ${FONT_MONO}`;
            ctx.fillStyle = rsMeta.tierClass === 'tier-elite' ? pal.green : (rsMeta.tierClass === 'tier-strong' ? pal.cyan : (rsMeta.tierClass === 'tier-mid' ? pal.textPrimary : pal.textMuted));
            ctx.fillText(rsMeta.text, hudX, hudY);
            hudX += ctx.measureText(rsMeta.text).width + 9;

            if (lastBar) {
                const isUp = lastBar.close >= lastBar.open;
                const valCol = isUp ? pal.green : pal.red;
                const chg = lastBar.open > 0 ? ((lastBar.close - lastBar.open) / lastBar.open) * 100 : 0;
                const drawKV = (k, v, vc) => {
                    ctx.font = `500 11px ${FONT_MONO}`;
                    ctx.fillStyle = pal.textMuted;
                    ctx.fillText(k, hudX, hudY);
                    hudX += ctx.measureText(k).width + 2;
                    ctx.font = `600 11px ${FONT_MONO}`;
                    ctx.fillStyle = vc;
                    ctx.fillText(v, hudX, hudY);
                    hudX += ctx.measureText(v).width + 7;
                };
                drawKV('O', lastBar.open.toFixed(2), valCol);
                drawKV('H', lastBar.high.toFixed(2), valCol);
                drawKV('L', lastBar.low.toFixed(2), valCol);
                drawKV('C', `${lastBar.close.toFixed(2)} (${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%)`, valCol);
                drawKV('V', formatVolume(lastBar.volume), pal.textPrimary);

                const vs = ap.volSigMap?.get(String(lastBar.time));
                if (vs) {
                    if (Array.isArray(vs.tags)) {
                        vs.tags.forEach(tg => {
                            ctx.font = `700 10.5px ${FONT_MONO}`;
                            ctx.fillStyle = tg === 'PP' ? pal.green : (tg === 'VDU' ? pal.textMuted : pal.cyan);
                            ctx.fillText(tg, hudX, hudY);
                            hudX += ctx.measureText(tg).width + 6;
                        });
                    }
                    if (vs.rvol != null) {
                        ctx.font = `600 10.5px ${FONT_MONO}`;
                        ctx.fillStyle = pal.textSecondary;
                        const rvStr = `${vs.rvol.toFixed(1)}x`;
                        ctx.fillText(rvStr, hudX, hudY);
                        hudX += ctx.measureText(rvStr).width + 7;
                    }
                    if (state.indicators.enhancedVolume && vs.projectedVol && vs.projectedVol > (lastBar.volume || 0)) {
                        const prTxt = vs.projectedRvol != null ? ` (${vs.projectedRvol.toFixed(1)}x)` : '';
                        const projTxt = `Proj ${formatVolume(vs.projectedVol)}${prTxt}`;
                        ctx.font = `700 10.5px ${FONT_MONO}`;
                        ctx.fillStyle = pal.cyan;
                        ctx.fillText(projTxt, hudX, hudY);
                        hudX += ctx.measureText(projTxt).width + 6;
                    }
                }
            }

            // Row 2: Active Overlays (EMAs, SMAs, BB, KC, VPVR, Compare)
            hudY += 17;
            let indX = 12;
            const maxHudW = Math.max(180, plotRight - 155);
            const maItems = [];
            INDICATOR_CATALOG.forEach(item => {
                if (item.cat !== 'overlay' || !state.indicators[item.key]) return;
                let valStr = '';
                if (item.key === 'vpvr' && ap.vpvrProfile) valStr = `POC ₹${ap.vpvrProfile.poc.toFixed(1)}`;
                else if (item.key === 'bb' && ap.latestMetrics.bb_mid != null) valStr = `₹${ap.latestMetrics.bb_mid.toFixed(1)}`;
                else if (item.key === 'kc' && ap.latestMetrics.kc_up != null) valStr = `₹${ap.latestMetrics.kc_up.toFixed(1)}`;
                else if (ap.latestMetrics[item.key] != null) valStr = `₹${Number(ap.latestMetrics[item.key]).toFixed(1)}`;
                const lblWords = item.name.split(' ');
                const lbl = lblWords[0] + (lblWords[1] ? ' ' + lblWords[1] : '');
                maItems.push({ lbl, valStr, color: item.color });
            });
            state.compareSymbols.forEach((sym, i) => {
                maItems.push({ lbl: `vs ${sym}`, valStr: '', color: COMPARE_COLORS[i % COMPARE_COLORS.length] });
            });

            if (maItems.length) {
                maItems.forEach(it => {
                    ctx.font = `600 10.5px ${FONT_MONO}`;
                    const lw = ctx.measureText(it.lbl).width;
                    const vw = it.valStr ? ctx.measureText(it.valStr).width + 4 : 0;
                    const itemW = lw + vw + 12;
                    if (indX + itemW > maxHudW && indX > 12) {
                        indX = 12;
                        hudY += 15;
                    }
                    ctx.fillStyle = it.color;
                    ctx.fillText(it.lbl, indX, hudY);
                    if (it.valStr) {
                        ctx.fillStyle = pal.textSecondary;
                        ctx.fillText(it.valStr, indX + lw + 4, hudY);
                    }
                    indX += itemW;
                });
                hudY += 17;
            }

            // Row 3: Pullback / ATR Extension Status Callout Strip
            let ext = lastBar ? ap.extensionSeries?.get(String(lastBar.time)) : null;
            if (!ext && lastBar && candles.length >= 21) {
                const ema21Arr = calculateEMA(candles, 21);
                const ema50Arr = candles.length >= 50 ? calculateEMA(candles, 50) : [];
                const atrArr = calculateATRSeries(candles, 14);
                const ema21Val = ema21Arr.length ? ema21Arr[ema21Arr.length - 1].value : null;
                const ema50Val = ema50Arr.length ? ema50Arr[ema50Arr.length - 1].value : null;
                const atrVal = atrArr.length ? atrArr[atrArr.length - 1].value : null;
                if (lastBar.close > 0 && atrVal > 0 && ema21Val > 0) {
                    const dist21Atr = +((lastBar.close - ema21Val) / atrVal).toFixed(2);
                    const dist50Atr = ema50Val > 0 ? +((lastBar.close - ema50Val) / atrVal).toFixed(2) : null;
                    const status = dist21Atr < 0 ? 'pullback' : (dist21Atr <= 1.5 ? 'normal' : (dist21Atr <= 3.0 ? 'extended' : 'parabolic'));
                    ext = {
                        dist21Atr,
                        dist21Pct: +(((lastBar.close - ema21Val) / ema21Val) * 100).toFixed(1),
                        dist50Atr,
                        atrPct: +((atrVal / lastBar.close) * 100).toFixed(2),
                        adr20Pct: metrics?.adrPct ?? null,
                        status
                    };
                }
            }
            if (ext) {
                const extMeta = {
                    pullback: { label: 'Below 21E', color: '#38bdf8' },
                    normal: { label: 'Actionable', color: '#10b981' },
                    extended: { label: 'Extended', color: '#f59e0b' },
                    parabolic: { label: 'Overextended', color: '#ef4444' }
                }[ext.status] || { label: 'Actionable', color: '#10b981' };
                const statusColor = (isLight && ext.status === 'normal') ? '#047857'
                    : (isLight && ext.status === 'pullback') ? '#0284c7'
                    : (isLight && ext.status === 'extended') ? '#b45309'
                    : extMeta.color;
                const sign = (v) => (v >= 0 ? `+${v}` : `${v}`);
                let ex = 12;
                const drawSeg = (txt, col, bold = false) => {
                    ctx.font = `${bold ? 700 : 500} 10.5px ${FONT_MONO}`;
                    ctx.fillStyle = col;
                    ctx.fillText(txt, ex, hudY);
                    ex += ctx.measureText(txt).width;
                };
                drawSeg('21E ', pal.textMuted, false);
                drawSeg(`${sign(ext.dist21Atr)} ATR `, statusColor, true);
                drawSeg(`(${sign(ext.dist21Pct)}%)`, pal.textMuted, false);
                ex += 8;

                const gw = 44, gh = 4;
                const pctFill = Math.max(0.06, Math.min(1, Math.max(0, ext.dist21Atr) / 4.0));
                ctx.fillStyle = pal.gaugeBg;
                snapRoundRect(ctx, ex, hudY - 5.5, gw, gh, 2);
                ctx.fill();
                ctx.fillStyle = statusColor;
                snapRoundRect(ctx, ex, hudY - 5.5, Math.max(3, gw * pctFill), gh, 2);
                ctx.fill();
                ex += gw + 8;

                drawSeg(extMeta.label, statusColor, true);
                if (ext.dist50Atr != null) {
                    drawSeg('  ·  ', pal.textMuted, false);
                    drawSeg('50E ', pal.textMuted, false);
                    drawSeg(`${sign(ext.dist50Atr)} ATR`, pal.textPrimary, true);
                }
                drawSeg('  ·  ', pal.textMuted, false);
                drawSeg('ATR ', pal.textMuted, false);
                drawSeg(`${ext.atrPct}%`, pal.textPrimary, true);
                if (ext.adr20Pct != null) {
                    drawSeg('  ·  ', pal.textMuted, false);
                    drawSeg('ADR ', pal.textMuted, false);
                    drawSeg(`${ext.adr20Pct}%`, pal.textPrimary, true);
                }
                hudY += 16;
            }
            ctx.restore();

            const hudBottomY = hudY;
            const occupiedRects = [];

            // 4. Floating Company Details Card (Top-Left below HUD) + 4Q Results Card (Bottom-Left)
            const canShowCards = cssW >= 620 && plotBottom >= 280;
            if (canShowCards && dossier) {
                const ccW = 228;
                const ccX = 12;
                const ccY = hudBottomY + 4;
                ctx.font = `700 11.5px ${FONT_SANS}`;
                const symTagW = ctx.measureText(dossier.symbol || ap.symbol).width + 14;
                const nameLines = snapWrapText(ctx, dossier.companyName || ap.symbol, ccW - 22 - symTagW, 2);

                const showDescOnSpace = plotBottom >= 470 && Boolean(dossier.description);
                ctx.font = `400 10.2px ${FONT_SANS}`;
                const descLines = showDescOnSpace ? snapWrapText(ctx, dossier.description, ccW - 20, 3) : [];

                const ccH = 12 + (Math.max(1, nameLines.length) * 14) + (descLines.length ? (descLines.length * 14 + 8) : 4) + 6 + (4 * 15) + 6 + 22 + 8;

                const quarters = Array.isArray(dossier.quarters) ? dossier.quarters.slice(0, 4) : [];
                const finW = 348;
                const rowH = 17;
                const tableBodyH = quarters.length ? (quarters.length * rowH) : 26;
                const finH = 10 + 18 + 18 + tableBodyH + 8 + 34 + 8;

                let finX = 12;
                let finY = plotBottom - finH - 28;
                let drawDesc = showDescOnSpace;
                let finalCcH = ccH;

                if (finY < ccY + ccH + 10) {
                    if (cssW >= 780) {
                        finX = ccX + ccW + 12;
                        finY = Math.max(hudBottomY + 4, plotBottom - finH - 28);
                    } else if (descLines.length) {
                        drawDesc = false;
                        finalCcH = ccH - (descLines.length * 14 + 8);
                    }
                }

                // Draw Company Details Card
                ctx.save();
                ctx.fillStyle = pal.cardBg;
                ctx.strokeStyle = pal.cardBorder;
                ctx.lineWidth = 1;
                snapRoundRect(ctx, ccX, ccY, ccW, finalCcH, 8);
                ctx.fill();
                ctx.stroke();

                let cy = ccY + 18;
                ctx.textBaseline = 'alphabetic';
                ctx.textAlign = 'left';
                ctx.font = `700 11.5px ${FONT_SANS}`;
                ctx.fillStyle = pal.textPrimary;
                nameLines.forEach((ln, idx) => {
                    ctx.fillText(ln, ccX + 10, cy + idx * 14);
                });
                ctx.textAlign = 'right';
                ctx.font = `600 9.5px ${FONT_MONO}`;
                ctx.fillStyle = pal.textMuted;
                ctx.fillText(dossier.symbol || ap.symbol, ccX + ccW - 10, cy);
                ctx.textAlign = 'left';

                cy += Math.max(1, nameLines.length) * 14 + 2;
                if (drawDesc && descLines.length) {
                    ctx.font = `400 10.2px ${FONT_SANS}`;
                    ctx.fillStyle = pal.textSecondary;
                    descLines.forEach((ln, idx) => {
                        ctx.fillText(ln, ccX + 10, cy + idx * 14);
                    });
                    cy += descLines.length * 14 + 4;
                }

                ctx.strokeStyle = pal.divider;
                ctx.beginPath();
                ctx.moveTo(ccX + 10, cy);
                ctx.lineTo(ccX + ccW - 10, cy);
                ctx.stroke();
                cy += 14;

                const metaRows = [
                    ['Theme', dossier.theme || '—'],
                    ['Sub-theme', dossier.subTheme || '—'],
                    ['Industry', dossier.industry || '—'],
                    ['Macro', dossier.macro || '—']
                ];
                metaRows.forEach(([k, v], idx) => {
                    const ry = cy + idx * 15;
                    ctx.font = `500 10px ${FONT_SANS}`;
                    ctx.fillStyle = pal.textMuted;
                    ctx.fillText(k, ccX + 10, ry);
                    ctx.font = `600 10px ${FONT_SANS}`;
                    ctx.fillStyle = pal.textPrimary;
                    ctx.fillText(snapTruncateText(ctx, v, ccW - 84), ccX + 72, ry);
                });
                cy += metaRows.length * 15 - 2;

                ctx.strokeStyle = pal.divider;
                ctx.beginPath();
                ctx.moveTo(ccX + 10, cy);
                ctx.lineTo(ccX + ccW - 10, cy);
                ctx.stroke();
                cy += 15;

                ctx.font = `600 10px ${FONT_MONO}`;
                ctx.fillStyle = pal.textSecondary;
                ctx.fillText(`Concall · ${dossier.latestConcallQuarter || 'Tracked'}`, ccX + 10, cy);

                const trustScore = dossier.trust?.score ?? '--';
                const trustTone = dossier.trust?.tierTone || 'moderate';
                ctx.textAlign = 'right';
                ctx.fillStyle = trustTone === 'high' ? pal.green : (trustTone === 'caution' ? pal.red : pal.amber);
                ctx.fillText(`Trust ${trustScore}%`, ccX + ccW - 10, cy);
                ctx.restore();

                occupiedRects.push({ x: ccX, y: ccY, w: ccW, h: finalCcH });

                // Draw Quarterly Results Card
                if (finY >= hudBottomY + 4 && finX + finW <= plotRight - 10) {
                    ctx.save();
                    ctx.fillStyle = pal.cardBg;
                    ctx.strokeStyle = pal.cardBorder;
                    ctx.lineWidth = 1;
                    snapRoundRect(ctx, finX, finY, finW, finH, 8);
                    ctx.fill();
                    ctx.stroke();

                    let fy = finY + 19;
                    ctx.textBaseline = 'alphabetic';
                    ctx.textAlign = 'left';
                    ctx.font = `500 10.5px ${FONT_MONO}`;
                    ctx.fillStyle = pal.textSecondary;
                    ctx.fillText('MCap ', finX + 10, fy);
                    let tx = finX + 10 + ctx.measureText('MCap ').width;
                    ctx.font = `700 10.5px ${FONT_MONO}`;
                    ctx.fillStyle = pal.textPrimary;
                    const mcapTxt = snapFmtCr(dossier.marketCapCr);
                    ctx.fillText(mcapTxt, tx, fy);
                    tx += ctx.measureText(mcapTxt).width;
                    if (dossier.rocePct != null) {
                        ctx.font = `500 10.5px ${FONT_MONO}`;
                        ctx.fillStyle = pal.textMuted;
                        ctx.fillText(' · ', tx, fy);
                        tx += ctx.measureText(' · ').width;
                        ctx.fillStyle = pal.textSecondary;
                        ctx.fillText(`ROCE ${Number(dossier.rocePct).toFixed(1)}%`, tx, fy);
                    }

                    fy += 17;
                    const cols = [
                        { label: 'FQ', x: finX + 10, align: 'left' },
                        { label: 'EPS', x: finX + 82, align: 'right' },
                        { label: 'YoY', x: finX + 118, align: 'right' },
                        { label: 'QoQ', x: finX + 154, align: 'right' },
                        { label: 'Sales', x: finX + 199, align: 'right' },
                        { label: 'YoY', x: finX + 234, align: 'right' },
                        { label: 'QoQ', x: finX + 269, align: 'right' },
                        { label: 'OPM%', x: finX + 305, align: 'right' },
                        { label: 'P/E', x: finX + finW - 10, align: 'right' }
                    ];

                    ctx.font = `600 9.5px ${FONT_MONO}`;
                    ctx.fillStyle = pal.textMuted;
                    cols.forEach(col => {
                        ctx.textAlign = col.align;
                        ctx.fillText(col.label, col.x, fy);
                    });

                    ctx.strokeStyle = pal.divider;
                    ctx.beginPath();
                    ctx.moveTo(finX + 10, fy + 4);
                    ctx.lineTo(finX + finW - 10, fy + 4);
                    ctx.stroke();

                    fy += 16;
                    if (quarters.length) {
                        const pctCol = (val) => {
                            if (val == null || !Number.isFinite(Number(val))) return pal.textMuted;
                            const n = Number(val);
                            return n > 0 ? pal.green : (n < 0 ? pal.red : pal.textMuted);
                        };
                        quarters.forEach((q, idx) => {
                            const ry = fy + idx * rowH;
                            const cells = [
                                { t: q.period || '—', c: pal.textSecondary, b: true },
                                { t: q.eps != null ? q.eps.toFixed(1) : '—', c: pal.textPrimary, b: false },
                                { t: snapFmtSignedPct(q.epsYoYPct), c: pctCol(q.epsYoYPct), b: true },
                                { t: snapFmtSignedPct(q.epsQoQPct), c: pctCol(q.epsQoQPct), b: true },
                                { t: q.salesCr != null ? Math.round(q.salesCr).toLocaleString('en-IN') : '—', c: pal.textPrimary, b: false },
                                { t: snapFmtSignedPct(q.salesYoYPct), c: pctCol(q.salesYoYPct), b: true },
                                { t: snapFmtSignedPct(q.salesQoQPct), c: pctCol(q.salesQoQPct), b: true },
                                { t: q.opmPct != null ? `${Math.round(q.opmPct)}%` : '—', c: pal.textPrimary, b: false },
                                { t: q.pe != null ? q.pe.toFixed(1) : '—', c: pal.textPrimary, b: false }
                            ];
                            cells.forEach((cell, cIdx) => {
                                ctx.textAlign = cols[cIdx].align;
                                ctx.font = `${cell.b ? 600 : 500} 9.8px ${FONT_MONO}`;
                                ctx.fillStyle = cell.c;
                                ctx.fillText(cell.t, cols[cIdx].x, ry);
                            });
                            ctx.strokeStyle = pal.rowBorder;
                            ctx.beginPath();
                            ctx.moveTo(finX + 10, ry + 4);
                            ctx.lineTo(finX + finW - 10, ry + 4);
                            ctx.stroke();
                        });
                        fy += quarters.length * rowH - 2;
                    } else {
                        ctx.textAlign = 'center';
                        ctx.font = `500 10px ${FONT_SANS}`;
                        ctx.fillStyle = pal.textMuted;
                        ctx.fillText('Fewer than 4 quarters reported since listing', finX + finW / 2, fy + 4);
                        fy += 24;
                    }

                    ctx.strokeStyle = pal.divider;
                    ctx.beginPath();
                    ctx.moveTo(finX + 10, fy);
                    ctx.lineTo(finX + finW - 10, fy);
                    ctx.stroke();
                    fy += 15;

                    const trends = dossier.trends || { consistent: {}, accelerating: {} };
                    const drawTrendRow = (label, mapObj, yPos) => {
                        ctx.textAlign = 'left';
                        ctx.font = `600 10px ${FONT_SANS}`;
                        ctx.fillStyle = pal.textPrimary;
                        ctx.fillText(label, finX + 10, yPos);
                        const metricsList = [
                            ['Sales', Boolean(mapObj?.sales)],
                            ['PAT', Boolean(mapObj?.pat)],
                            ['OPM', Boolean(mapObj?.opm)]
                        ];
                        let mx = finX + 86;
                        metricsList.forEach(([mName, isOn]) => {
                            ctx.fillStyle = isOn ? pal.green : pal.dotOff;
                            ctx.beginPath();
                            ctx.arc(mx, yPos - 3.5, 3.3, 0, Math.PI * 2);
                            ctx.fill();
                            ctx.font = `500 10px ${FONT_SANS}`;
                            ctx.fillStyle = pal.textSecondary;
                            ctx.fillText(mName, mx + 7, yPos);
                            mx += 56;
                        });
                    };
                    drawTrendRow('Consistent', trends.consistent, fy);
                    drawTrendRow('Accelerating', trends.accelerating, fy + 16);
                    ctx.restore();

                    occupiedRects.push({ x: finX, y: finY, w: finW, h: finH });
                }
            }

            // 5. Top-Right Setup / VCP / Stage / Liquidity HUD Card
            if (candles.length && cssW >= 420) {
                const stageRaw = stockInfo?.stage_label || stockInfo?.stage || '';
                const stageMatch = String(stageRaw).match(/Stage\s*([1-4])/i);
                const stageNum = stageMatch ? stageMatch[1] : '';
                const stageTag = stageMatch ? `Stage ${stageNum}` : (stageRaw ? String(stageRaw).slice(0, 12) : '');
                const circ = state.replay.active ? null : dossier?.circuit;
                const hudRows = [];
                if (metrics.turnoverCr != null) {
                    const tv = metrics.turnoverCr >= 100 ? Math.round(metrics.turnoverCr) : metrics.turnoverCr.toFixed(1);
                    hudRows.push({ k: '₹Vol', v: `${tv} Cr`, c: pal.textPrimary });
                }
                if (metrics.adrPct != null) {
                    hudRows.push({ k: 'ADR', v: `${metrics.adrPct.toFixed(2)}%`, c: metrics.adrPct <= 5 ? pal.green : pal.amber });
                }
                if (circ && circ.bandPct && circ.upperCircuit) {
                    hudRows.push({ k: `UC ${circ.bandPct}%`, v: `₹${circ.upperCircuit.toFixed(1)}`, c: pal.green });
                    hudRows.push({ k: `LC ${circ.bandPct}%`, v: `₹${circ.lowerCircuit.toFixed(1)}`, c: pal.red });
                } else if (circ?.isFnoNoBand) {
                    hudRows.push({ k: 'Band', v: 'No Band (F&O)', c: pal.textSecondary });
                }
                if (metrics.maxPullbackPct != null) {
                    hudRows.push({ k: 'MAX DD', v: `${metrics.maxPullbackPct.toFixed(1)}%`, c: pal.red });
                }
                if (metrics.recentPullbackPct != null) {
                    hudRows.push({
                        k: 'LAST DD',
                        v: `${metrics.recentPullbackPct.toFixed(1)}%`,
                        c: Math.abs(metrics.recentPullbackPct) <= 8 ? pal.green : pal.red
                    });
                }

                if (metrics.vcpDetected || stageTag || hudRows.length) {
                    const hasTags = Boolean(metrics.vcpDetected || stageTag);
                    const sHudW = circ?.isFnoNoBand ? 142 : 128;
                    const sHudH = 12 + (hasTags ? 20 : 0) + (hudRows.length * 15) + 4;
                    const sHudX = plotRight - sHudW - 10;
                    const sHudY = 12;

                    ctx.save();
                    ctx.fillStyle = pal.cardBg;
                    ctx.strokeStyle = pal.cardBorder;
                    ctx.lineWidth = 1;
                    snapRoundRect(ctx, sHudX, sHudY, sHudW, sHudH, 7);
                    ctx.fill();
                    ctx.stroke();

                    let sy = sHudY + 10;
                    if (hasTags) {
                        let tx = sHudX + sHudW - 9;
                        const drawTag = (txt, bg, bd, fg) => {
                            ctx.font = `700 9.5px ${FONT_MONO}`;
                            const tw = ctx.measureText(txt).width + 10;
                            tx -= tw;
                            ctx.fillStyle = bg;
                            ctx.strokeStyle = bd;
                            ctx.lineWidth = 1;
                            snapRoundRect(ctx, tx, sy, tw, 15, 4);
                            ctx.fill();
                            ctx.stroke();
                            ctx.fillStyle = fg;
                            ctx.textAlign = 'center';
                            ctx.textBaseline = 'middle';
                            ctx.fillText(txt, tx + tw / 2, sy + 7.5);
                            tx -= 5;
                        };
                        if (stageTag) {
                            const stageColors = {
                                '1': isLight ? ['rgba(2, 132, 199, 0.10)', 'rgba(2, 132, 199, 0.30)', '#0369a1'] : ['rgba(56, 189, 248, 0.14)', 'rgba(56, 189, 248, 0.34)', '#7dd3fc'],
                                '2': isLight ? ['rgba(5, 150, 105, 0.12)', 'rgba(5, 150, 105, 0.34)', '#047857'] : ['rgba(16, 185, 129, 0.16)', 'rgba(16, 185, 129, 0.36)', '#34d399'],
                                '3': isLight ? ['rgba(217, 119, 6, 0.12)', 'rgba(217, 119, 6, 0.34)', '#b45309'] : ['rgba(245, 158, 11, 0.16)', 'rgba(245, 158, 11, 0.36)', '#fbbf24'],
                                '4': isLight ? ['rgba(220, 38, 38, 0.10)', 'rgba(220, 38, 38, 0.32)', '#dc2626'] : ['rgba(239, 68, 68, 0.16)', 'rgba(239, 68, 68, 0.36)', '#f87171']
                            };
                            const sc = stageColors[stageNum] || [pal.stgBg, pal.stgBorder, isLight ? '#1d4ed8' : '#93c5fd'];
                            drawTag(stageTag, sc[0], sc[1], sc[2]);
                        }
                        if (metrics.vcpDetected) {
                            const vcpLbl = metrics.vcpContractionCount >= 2 ? `VCP ${metrics.vcpContractionCount}T` : 'VCP';
                            drawTag(vcpLbl, pal.vcpBg, pal.vcpBorder, pal.green);
                        }
                        sy += 21;
                    }

                    ctx.textBaseline = 'alphabetic';
                    hudRows.forEach((r, idx) => {
                        const ry = sy + 9 + idx * 15;
                        ctx.font = `500 10px ${FONT_MONO}`;
                        ctx.fillStyle = pal.textMuted;
                        ctx.textAlign = 'left';
                        ctx.fillText(r.k, sHudX + 9, ry);
                        ctx.font = `700 10px ${FONT_MONO}`;
                        ctx.fillStyle = r.c;
                        ctx.textAlign = 'right';
                        ctx.fillText(r.v, sHudX + sHudW - 9, ry);
                    });
                    ctx.restore();

                    occupiedRects.push({ x: sHudX, y: sHudY, w: sHudW, h: sHudH });
                }
            }

            // 6. HVY & Swing Pullback Callouts (above volume bars & swing troughs)
            if (candles.length && ap.mainSeries) {
                const ts = ap.mainChart.timeScale();
                const overlapsCard = (bx, by, bw, bh) => occupiedRects.some(r =>
                    bx < r.x + r.w + 4 && bx + bw > r.x - 4 && by < r.y + r.h + 4 && by + bh > r.y - 4
                );
                const drawCalloutPill = (cx, cy, text, fg, bd) => {
                    ctx.save();
                    ctx.font = `700 10px ${FONT_MONO}`;
                    const pw = ctx.measureText(text).width + 12;
                    const ph = 18;
                    const px = Math.max(8, Math.min(plotRight - pw - 6, cx - pw / 2));
                    const py = Math.max(hudBottomY + 4, Math.min(plotBottom - ph - 20, cy));
                    if (overlapsCard(px, py, pw, ph)) {
                        ctx.restore();
                        return;
                    }
                    ctx.fillStyle = pal.calloutBg;
                    ctx.strokeStyle = bd;
                    ctx.lineWidth = 1;
                    snapRoundRect(ctx, px, py, pw, ph, 4);
                    ctx.fill();
                    ctx.stroke();
                    ctx.fillStyle = fg;
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(text, px + pw / 2, py + ph / 2 + 0.5);
                    ctx.restore();
                };

                const snapSwings = Array.isArray(metrics.contractions) && metrics.contractions.length
                    ? metrics.contractions
                    : [
                        ...(metrics.maxPullbackBar && metrics.maxPullbackPct != null ? [{ troughBar: metrics.maxPullbackBar, ddPct: metrics.maxPullbackPct, isMax: true, isTight: false }] : []),
                        ...(metrics.recentPullbackBar && metrics.recentPullbackPct != null ? [{ troughBar: metrics.recentPullbackBar, ddPct: metrics.recentPullbackPct, isMax: false, isTight: true }] : []),
                    ];

                const prioritizedSwings = [...snapSwings].sort((a, b) => {
                    if (a.isMax !== b.isMax) return a.isMax ? -1 : 1;
                    return (b.troughIdx ?? 0) - (a.troughIdx ?? 0);
                });

                const placedSnapPills = [];
                for (const c of prioritizedSwings) {
                    const x = ts.timeToCoordinate(c.troughBar.time);
                    const y = ap.mainSeries.priceToCoordinate(c.troughBar.low);
                    if (x == null || y == null || !isFinite(x) || !isFinite(y) || x <= 32 || x >= plotRight - 16) continue;
                    const text = c.isMax ? `▲ MAX ${c.ddPct.toFixed(1)}%` : `● ${c.ddPct.toFixed(1)}%`;
                    ctx.font = `700 10px ${FONT_MONO}`;
                    const pw = ctx.measureText(text).width + 12;
                    let py = Math.min(plotBottom - 40, y + 8);
                    const collides = (testY) => placedSnapPills.some(p =>
                        Math.abs(x - p.x) < (pw + p.w) * 0.52 && Math.abs(testY - p.y) < 20
                    );
                    if (collides(py)) {
                        const altY = Math.min(plotBottom - 40, py + 20);
                        if (!collides(altY) && altY <= plotBottom - 40) {
                            py = altY;
                        } else {
                            continue;
                        }
                    }
                    placedSnapPills.push({ x, y: py, w: pw });
                    const fg = c.isMax ? pal.red : (c.isTight ? pal.green : pal.textPrimary);
                    const bd = c.isMax
                        ? (isLight ? 'rgba(220, 38, 38, 0.34)' : 'rgba(239, 68, 68, 0.32)')
                        : (c.isTight ? pal.vcpBorder : pal.cardBorder);
                    drawCalloutPill(x, py, text, fg, bd);
                }

                if (metrics.hvyBar && metrics.hvyLabel) {
                    const hx = ts.timeToCoordinate(metrics.hvyBar.time);
                    if (hx != null && isFinite(hx) && hx > 24 && hx < plotRight - 16) {
                        drawCalloutPill(
                            hx,
                            Math.max(hudBottomY + 8, mainCssH - 96),
                            metrics.hvyLabel,
                            pal.blue,
                            isLight ? 'rgba(37, 99, 235, 0.34)' : 'rgba(59, 130, 246, 0.36)'
                        );
                    }
                }
            }

            // 7. Timeline Event Rail Dots (E, N, I, PP, S)
            const eventDots = ap.eventRail ? Array.from(ap.eventRail.querySelectorAll('.mc-event-dot')) : [];
            if (eventDots.length) {
                const dotY = plotBottom - 12;
                eventDots.forEach(btn => {
                    const lx = parseFloat(btn.style.left);
                    if (!Number.isFinite(lx) || lx < 10 || lx > plotRight - 10) return;
                    const kind = (btn.textContent || '').trim();
                    let bg = pal.dotBaseBg;
                    let bd = pal.dotBaseBorder;
                    let fg = pal.textPrimary;
                    if (btn.classList.contains('ev-beat')) {
                        bg = isLight ? 'rgba(5, 150, 105, 0.16)' : 'rgba(16, 185, 129, 0.24)';
                        bd = isLight ? 'rgba(5, 150, 105, 0.65)' : 'rgba(16, 185, 129, 0.78)';
                        fg = pal.green;
                    } else if (btn.classList.contains('ev-miss')) {
                        bg = isLight ? 'rgba(220, 38, 38, 0.14)' : 'rgba(239, 68, 68, 0.24)';
                        bd = isLight ? 'rgba(220, 38, 38, 0.65)' : 'rgba(239, 68, 68, 0.78)';
                        fg = pal.red;
                    } else if (btn.classList.contains('ev-upcoming') || btn.classList.contains('ev-s')) {
                        bg = isLight ? 'rgba(217, 119, 6, 0.14)' : 'rgba(245, 158, 11, 0.24)';
                        bd = isLight ? 'rgba(217, 119, 6, 0.65)' : 'rgba(245, 158, 11, 0.78)';
                        fg = pal.amber;
                    } else if (btn.classList.contains('ev-n')) {
                        bg = isLight ? 'rgba(2, 132, 199, 0.13)' : 'rgba(14, 165, 233, 0.20)';
                        bd = isLight ? 'rgba(2, 132, 199, 0.50)' : 'rgba(56, 189, 248, 0.56)';
                        fg = pal.cyan;
                    } else if (btn.classList.contains('ev-i')) {
                        bg = isLight ? 'rgba(147, 51, 234, 0.13)' : 'rgba(168, 85, 247, 0.20)';
                        bd = isLight ? 'rgba(147, 51, 234, 0.48)' : 'rgba(192, 132, 252, 0.56)';
                        fg = pal.purple;
                    } else if (btn.classList.contains('ev-pp')) {
                        bg = isLight ? 'rgba(5, 150, 105, 0.13)' : 'rgba(16, 185, 129, 0.20)';
                        bd = isLight ? 'rgba(5, 150, 105, 0.50)' : 'rgba(52, 211, 153, 0.56)';
                        fg = pal.green;
                    }
                    ctx.save();
                    ctx.fillStyle = bg;
                    ctx.strokeStyle = bd;
                    ctx.lineWidth = 1;
                    ctx.beginPath();
                    ctx.arc(lx, dotY, 9, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.stroke();
                    ctx.fillStyle = fg;
                    ctx.font = `700 ${kind === 'PP' ? '8.5px' : '9.5px'} ${FONT_MONO}`;
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(kind, lx, dotY + 0.5);
                    ctx.restore();
                });
            }

            // 8. Sub-Panes (Mansfield RS / RSI / MACD)
            let subY = mainCssH;
            subCaptures.forEach(sc => {
                ctx.save();
                ctx.fillStyle = pal.bg;
                ctx.fillRect(0, subY, cssW, sc.h);
                ctx.drawImage(sc.canvas, 0, subY, cssW, sc.h);
                ctx.strokeStyle = pal.divider;
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(0, subY + 0.5);
                ctx.lineTo(cssW, subY + 0.5);
                ctx.stroke();
                ctx.font = `600 10.5px ${FONT_MONO}`;
                ctx.textBaseline = 'alphabetic';
                ctx.textAlign = 'left';
                ctx.fillStyle = pal.textMuted;
                ctx.fillText(sc.title, 10, subY + 15);
                if (sc.val) {
                    const tw = ctx.measureText(sc.title).width;
                    ctx.fillStyle = pal.textPrimary;
                    ctx.fillText(sc.val, 18 + tw, subY + 15);
                }
                ctx.restore();
                subY += sc.h;
            });

            // 9. Bottom Volume Telemetry, Event Legend & Watermark Footer
            const fy = mainCssH + totalSubCssH;
            ctx.save();
            ctx.fillStyle = pal.footerBg;
            ctx.fillRect(0, fy, cssW, footerH);
            ctx.strokeStyle = pal.divider;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(0, fy + 0.5);
            ctx.lineTo(cssW, fy + 0.5);
            ctx.stroke();

            const midY = fy + footerH / 2 + 0.5;
            let vx = 14;
            const vs = ap.volSummary;
            const sv = window.MomentumSimpleVolume;
            const lastSig = (lastBar && ap.volSigMap) ? ap.volSigMap.get(String(lastBar.time)) : null;

            if (vs) {
                const sigColor = lastSig?.swatchColor || vs.latestColor || pal.green;
                const sigLabel = (vs.mode === 'standard' ? 'Std Vol' : (lastSig?.label || vs.latestLabel || 'Volume'));
                const volVal = lastSig ? lastSig.vol : vs.latestVol;
                const volMa = lastSig ? lastSig.volMa : vs.volMa;
                const rvol = lastSig ? lastSig.rvol : vs.rvol;
                const maLbl = lastSig?.maLabel || vs.maLabel || '50D MA';

                ctx.fillStyle = sigColor;
                snapRoundRect(ctx, vx, midY - 4, 8, 8, 2);
                ctx.fill();
                vx += 13;

                ctx.textBaseline = 'middle';
                ctx.textAlign = 'left';
                ctx.font = `700 10.5px ${FONT_SANS}`;
                ctx.fillStyle = sigColor;
                ctx.fillText(sigLabel, vx, midY);
                vx += ctx.measureText(sigLabel).width;

                const drawVolStat = (k, v, vc) => {
                    ctx.font = `500 10.5px ${FONT_MONO}`;
                    ctx.fillStyle = pal.textMuted;
                    ctx.fillText(' · ', vx, midY);
                    vx += ctx.measureText(' · ').width;
                    if (k) {
                        ctx.fillText(k + ' ', vx, midY);
                        vx += ctx.measureText(k + ' ').width;
                    }
                    ctx.font = `600 10.5px ${FONT_MONO}`;
                    ctx.fillStyle = vc || pal.textPrimary;
                    ctx.fillText(v, vx, midY);
                    vx += ctx.measureText(v).width;
                };

                const fmtV = sv ? sv.formatVolume : formatVolume;
                drawVolStat('Vol', fmtV(volVal), pal.textPrimary);
                drawVolStat(maLbl, volMa != null ? fmtV(volMa) : '—', pal.textPrimary);
                const rvolCol = rvol != null ? (rvol >= 1.5 ? pal.green : (rvol < 0.65 ? pal.textMuted : pal.textPrimary)) : pal.textMuted;
                drawVolStat('RVOL', rvol != null ? `${rvol.toFixed(2)}x` : '—', rvolCol);
                const udCol = vs.udRatio != null ? (vs.udRatio >= 1.25 ? pal.green : (vs.udRatio <= 0.85 ? pal.red : pal.textPrimary)) : pal.textMuted;
                drawVolStat('U/D', vs.udRatio != null ? `${vs.udRatio.toFixed(2)}x` : '—', udCol);
                if (vs.mode === 'simple_pp' && vs.recentPpCount > 0) {
                    drawVolStat('PP 10D', String(vs.recentPpCount), pal.green);
                }
                if (vs.mode === 'simple_pp' && vs.projectedVol && vs.projectedVol > volVal) {
                    const prTxt = vs.projectedRvol != null ? ` (${vs.projectedRvol.toFixed(1)}x)` : '';
                    drawVolStat('Proj', `${fmtV(vs.projectedVol)}${prTxt}`, pal.cyan);
                }
            }

            const stamp = `${ap.symbol} · ${new Date().toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}`;
            ctx.font = `500 10px ${FONT_MONO}`;
            ctx.fillStyle = pal.textMuted;
            ctx.textAlign = 'right';
            ctx.textBaseline = 'middle';
            ctx.fillText(stamp, cssW - 14, midY);
            const stampW = ctx.measureText(stamp).width + 28;

            const legendItems = [
                { k: 'E', lbl: 'Results', fg: pal.textSecondary, bd: pal.dotBaseBorder },
                { k: 'N', lbl: 'Filings', fg: pal.cyan, bd: isLight ? 'rgba(2,132,199,0.45)' : 'rgba(56,189,248,0.52)' },
                { k: 'I', lbl: 'Insider', fg: pal.purple, bd: isLight ? 'rgba(147,51,234,0.45)' : 'rgba(192,132,252,0.52)' },
                { k: 'PP', lbl: 'Pocket Pivot', fg: pal.green, bd: isLight ? 'rgba(5,150,105,0.45)' : 'rgba(52,211,153,0.52)' }
            ];
            const legTotalW = 280;
            const availLeft = vx + 22;
            const availRight = cssW - stampW - 16;
            if (availRight - availLeft >= legTotalW) {
                let lx = Math.max(availLeft, (cssW - legTotalW) / 2);
                legendItems.forEach(item => {
                    ctx.fillStyle = pal.dotBaseBg;
                    ctx.strokeStyle = item.bd;
                    ctx.lineWidth = 1;
                    ctx.beginPath();
                    ctx.arc(lx + 7, midY, 7.5, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.stroke();

                    ctx.font = `700 8px ${FONT_MONO}`;
                    ctx.fillStyle = item.fg;
                    ctx.textAlign = 'center';
                    ctx.fillText(item.k, lx + 7, midY + 0.5);

                    ctx.font = `500 10px ${FONT_SANS}`;
                    ctx.fillStyle = pal.textMuted;
                    ctx.textAlign = 'left';
                    ctx.fillText(item.lbl, lx + 18, midY + 0.5);
                    lx += 24 + ctx.measureText(item.lbl).width + 14;
                });
            }

            ctx.restore();
            return out;
        } catch (err) {
            console.warn('[Snapshot] Capture error:', err);
            return null;
        }
    }

    function downloadChartSnapshot() {
        const canvas = captureChartCanvas();
        if (!canvas) { showToast('Chart canvas not ready for snapshot', 'error'); return; }
        const a = document.createElement('a');
        a.download = `${state.ticker}_${state.interval}_chart.png`;
        a.href = canvas.toDataURL('image/png');
        a.click();
        showToast(`Downloaded ${state.ticker} snapshot`, 'success');
    }

    async function copyChartSnapshot() {
        const canvas = captureChartCanvas();
        if (!canvas) { showToast('Chart canvas not ready', 'error'); return; }
        try {
            const blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
            if (navigator.clipboard && window.ClipboardItem && blob) {
                await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': blob })]);
                showToast('Chart snapshot copied to clipboard', 'success');
                return;
            }
            downloadChartSnapshot();
        } catch (_) {
            downloadChartSnapshot();
        }
    }

    function openChartSnapshotInNewTab() {
        const canvas = captureChartCanvas();
        if (!canvas) return;
        const url = canvas.toDataURL('image/png');
        const link = document.createElement('a');
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.click();
    }

    // ==================== LIVE TICK POLLING & IST CLOCK ====================
    function stopLivePolling() {
        if (state.pollTimer) { clearInterval(state.pollTimer); state.pollTimer = null; }
        state.isPolling = false;
    }

    function startLivePolling() {
        stopLivePolling();
        if (state.replay.active) return;
        state.isPolling = true;
        state.pollTimer = setInterval(pollLiveTick, 3500);
    }

    async function pollLiveTick() {
        if (document.hidden || state.replay.active) return;
        const view = document.getElementById('view-charts');
        if (view && !view.classList.contains('active')) return;
        const ap = getActivePane();
        if (!ap || !ap.mainSeries || !ap.symbol) return;

        const reqSym = ap.symbol;
        const reqInterval = ap.interval;

        try {
            const res = await fetch(`/api/chart/live/${encodeURIComponent(reqSym)}?interval=${encodeURIComponent(reqInterval)}`);
            if (!res.ok) return;
            const tick = await res.json();
            if (!tick || !tick.success || !tick.last_candle || tick.price <= 0) return;
            if (ap.symbol !== reqSym || ap.interval !== reqInterval || ap.symbol !== cleanSym(tick.ticker)) return;

            const prevP = state.lastPrice;
            state.lastPrice = tick.price;
            const pEl = document.getElementById('mc-display-price');
            const cEl = document.getElementById('mc-display-change');
            if (pEl) {
                pEl.textContent = formatPrice(tick.price);
                if (prevP != null && tick.price !== prevP) {
                    pEl.classList.remove('mc-price-flash-up', 'mc-price-flash-down');
                    void pEl.offsetWidth;
                    pEl.classList.add(tick.price > prevP ? 'mc-price-flash-up' : 'mc-price-flash-down');
                }
            }
            if (cEl && tick.change_pct != null) {
                const cp = Number(tick.change_pct);
                cEl.textContent = `${cp >= 0 ? '+' : ''}${cp.toFixed(2)}%`;
                cEl.className = `mc-quote-change ${cp >= 0 ? 'positive' : 'negative'}`;
            }

            const syncEl = document.getElementById('mc-last-sync-time');
            if (syncEl) syncEl.innerHTML = `<span class="mc-live-tag">NSE Live</span>`;

            // Update last candle on active pane (only standard candles / bars / line / area)
            if (ap.displayCandles.length && state.chartType !== 'heikin') {
                const last = ap.displayCandles[ap.displayCandles.length - 1];
                const lc = tick.last_candle;
                const isIntra = isIntradayInterval(ap.interval);

                if (isIntra) {
                    // Intraday bars must ONLY absorb live tick price; never daily session high/low/volume.
                    const lcTime = Number(lc.time);
                    const lastTime = Number(last.time);
                    if (lc.time != null && Number.isFinite(lcTime) && Number.isFinite(lastTime) && lcTime === lastTime) {
                        last.close = tick.price;
                        last.high = Math.max(last.high, tick.price);
                        last.low = Math.min(last.low, tick.price);
                        try {
                            if (state.chartType === 'line' || state.chartType === 'area') {
                                ap.mainSeries.update({ time: last.time, value: last.close });
                            } else {
                                ap.mainSeries.update(last);
                            }
                            ap.extensionSeries = computeExtensionSeries(ap.displayCandles, ap.data?.stock_info, ap.interval);
                        } catch (_) {}
                    } else if (lc.time != null && Number.isFinite(lcTime) && Number.isFinite(lastTime) && lcTime > lastTime) {
                        // A new intraday candle bucket opened; silently refresh real OHLCV bars (cooldown 12s).
                        const nowMs = Date.now();
                        if (!ap._intraRolloverRefreshAt || nowMs - ap._intraRolloverRefreshAt > 12000) {
                            ap._intraRolloverRefreshAt = nowMs;
                            const rollSym = ap.symbol;
                            const rollIv = ap.interval;
                            const rollRange = ap.range;
                            fetchChartDataCached(rollSym, rollIv, rollRange, true).then(fresh => {
                                if (!fresh || !Array.isArray(fresh.candles) || !fresh.candles.length) return;
                                if (ap.symbol !== rollSym || ap.interval !== rollIv || state.replay.active) return;
                                ap.renderData(fresh, { preserveRange: true });
                            }).catch(() => {});
                        }
                    }
                } else if (!lc.is_intraday_tick_only && (ap.interval === '1wk' || ap.interval === '1mo' || String(last.time) === String(lc.time))) {
                    last.close = tick.price;
                    last.high = Math.max(last.high, lc.high || tick.price, tick.price);
                    last.low = Math.min(last.low, (lc.low && lc.low > 0) ? lc.low : tick.price, tick.price);
                    last.volume = Math.max(last.volume || 0, lc.volume || 0);
                    try {
                        if (state.chartType === 'line' || state.chartType === 'area') {
                            ap.mainSeries.update({ time: last.time, value: last.close });
                        } else {
                            ap.mainSeries.update(last);
                        }
                        if (ap.volumeSeries) {
                            const vp = computeEnhancedVolumeProfile(ap.displayCandles, ap.interval, !!state.indicators.enhancedVolume, !!state.replay.active);
                            ap.volSigMap = vp.sigMap;
                            ap.volSummary = vp.summary || null;
                            ap.projectedVolInfo = vp.projected;
                            const lastBarVol = vp.bars[vp.bars.length - 1];
                            if (lastBarVol) ap.volumeSeries.update(lastBarVol);
                            if (ap.volumeSmaSeries && vp.maPoints.length) {
                                ap.volumeSmaSeries.update(vp.maPoints[vp.maPoints.length - 1]);
                            }
                            if (ap.projectedVolPrimitive) ap.projectedVolPrimitive.requestRedraw();
                        }
                        ap.extensionSeries = computeExtensionSeries(ap.displayCandles, ap.data?.stock_info, ap.interval);
                    } catch (_) {}
                }
                ap._renderLegend(null);
            }
        } catch (_) {}
    }

    function computeNseBarCountdownText(interval) {
        const now = new Date();
        const istMs = now.getTime() + 5.5 * 60 * 60 * 1000;
        const ist = new Date(istMs);
        const dow = ist.getUTCDay();
        if (dow === 0 || dow === 6) return '';
        const secOfDay = ist.getUTCHours() * 3600 + ist.getUTCMinutes() * 60 + ist.getUTCSeconds();
        const OPEN_SEC = 9 * 3600 + 15 * 60;  // 09:15 IST
        const CLOSE_SEC = 15 * 3600 + 30 * 60; // 15:30 IST
        if (secOfDay < OPEN_SEC || secOfDay >= CLOSE_SEC) return '';
        const elapsed = secOfDay - OPEN_SEC;
        let rem = 0;
        let label = interval === '1d' ? '1D' : (interval === '1wk' ? '1W' : (interval === '1mo' ? '1M' : interval));
        if (interval === '5m') rem = 300 - (elapsed % 300);
        else if (interval === '15m') rem = 900 - (elapsed % 900);
        else if (interval === '75m') rem = Math.min(CLOSE_SEC - secOfDay, 4500 - (elapsed % 4500));
        else if (interval === '1h') rem = Math.min(CLOSE_SEC - secOfDay, 3600 - (elapsed % 3600));
        else rem = CLOSE_SEC - secOfDay;
        if (rem <= 0) return '';
        const h = Math.floor(rem / 3600);
        const m = Math.floor((rem % 3600) / 60);
        const s = rem % 60;
        const pad = (n) => String(n).padStart(2, '0');
        const ts = h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
        return `${label} ${ts}`;
    }

    function startIstClock() {
        if (state.clockTimer) clearInterval(state.clockTimer);
        const tickClock = () => {
            const el = document.getElementById('mc-ist-clock');
            if (el) {
                try {
                    el.textContent = new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false }) + ' IST';
                } catch (_) {}
            }
            const cdEl = document.getElementById('mc-bar-countdown');
            if (cdEl) {
                const ap = getActivePane();
                const tf = ap?.interval || state.interval || '1d';
                const txt = computeNseBarCountdownText(tf);
                if (txt) {
                    cdEl.textContent = txt;
                    cdEl.style.display = 'inline-flex';
                } else {
                    cdEl.style.display = 'none';
                }
            }
        };
        tickClock();
        state.clockTimer = setInterval(tickClock, 1000);
    }

    // ==================== EVENT WIRING ====================
    function toggleDropdown(menuId) {
        const menu = document.getElementById(menuId);
        if (!menu) return;
        const wasOpen = menu.classList.contains('open');
        closeAllDropdowns();
        if (!wasOpen) menu.classList.add('open');
    }

    function attachEvents() {
        // Close dropdowns / context menu on outside click
        document.addEventListener('click', (e) => {
            if (!e.target.closest('.mc-dropdown-wrap') && !e.target.closest('#mc-context-menu')) {
                closeAllDropdowns();
            }
        });

        // Back button
        document.getElementById('mc-btn-back')?.addEventListener('click', () => {
            if (document.getElementById('view-charts')?.classList.contains('mc-fullscreen')) {
                toggleFullscreen(false);
            }
            if (typeof window.switchWorkspace === 'function') window.switchWorkspace('screener');
        });

        // Symbol Search Trigger
        document.getElementById('mc-symbol-trigger')?.addEventListener('click', () => openSearchModal(''));

        // Intervals
        document.querySelectorAll('#mc-tf-strip .mc-tf-btn').forEach(btn => {
            btn.addEventListener('click', () => setIntervalForActivePane(btn.getAttribute('data-tf')));
        });

        // Ranges
        document.querySelectorAll('.mc-bottom-bar .mc-range-btn').forEach(btn => {
            btn.addEventListener('click', () => setRangeForActivePane(btn.getAttribute('data-range')));
        });

        // Price Adjustment Mode (Adj | Raw — read-time only, never alters saved drawings)
        document.getElementById('mc-adj-on')?.addEventListener('click', () => setAdjustedMode(true));
        document.getElementById('mc-adj-off')?.addEventListener('click', () => setAdjustedMode(false));

        // Price Scale Modes
        document.getElementById('mc-scale-log')?.addEventListener('click', () => {
            setScaleMode(state.scaleMode === 'log' ? 'normal' : 'log');
        });
        document.getElementById('mc-scale-pct')?.addEventListener('click', () => {
            setScaleMode(state.scaleMode === 'percent' ? 'normal' : 'percent');
        });
        document.getElementById('mc-scale-auto')?.addEventListener('click', () => {
            const ap = getActivePane();
            if (ap && ap.mainChart) {
                ap.resetPriceScale();
                ap.mainChart.timeScale().fitContent();
                ap.resetPriceScale();
            }
        });

        // Chart Type Dropdown
        document.getElementById('mc-btn-chart-type')?.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleDropdown('mc-chart-type-menu');
        });
        document.querySelectorAll('#mc-chart-type-menu [data-chart-type]').forEach(btn => {
            btn.addEventListener('click', () => {
                setChartType(btn.getAttribute('data-chart-type'));
                closeAllDropdowns();
            });
        });

        // Compare & Indicators Modals
        document.getElementById('mc-btn-compare')?.addEventListener('click', openCompareModal);
        document.getElementById('mc-btn-indicators')?.addEventListener('click', openIndicatorsModal);

        // Simple Volume with Pocket Pivots Popover
        (function initSimpleVolumePopover() {
            const sv = window.MomentumSimpleVolume;
            if (!sv) return;
            const btn = document.getElementById('mc-btn-volume-pp');
            const menu = document.getElementById('mc-volume-pp-menu');
            const labelEl = document.getElementById('mc-volume-pp-label');
            const advWrap = document.getElementById('svpp-advanced-controls');
            const maInput = document.getElementById('svpp-ma-input');
            const optPp = document.getElementById('svpp-opt-pp');
            const optVdu = document.getElementById('svpp-opt-vdu');
            const optExt = document.getElementById('svpp-opt-extremes');
            const optMa = document.getElementById('svpp-opt-ma');
            const optHud = document.getElementById('svpp-opt-hud');
            const resetBtn = document.getElementById('svpp-reset-btn');

            function syncPopoverUi(cfg) {
                const isSimple = cfg.mode === 'simple_pp';
                if (labelEl) labelEl.textContent = isSimple ? `Vol: PP (${cfg.ppLookback})` : 'Vol: Std';
                if (btn) btn.classList.toggle('is-simple', isSimple);
                if (advWrap) advWrap.classList.toggle('is-disabled', !isSimple);
                menu?.querySelectorAll('[data-svpp-mode]').forEach(b => {
                    b.classList.toggle('active', b.getAttribute('data-svpp-mode') === cfg.mode);
                });
                menu?.querySelectorAll('[data-svpp-lookback]').forEach(b => {
                    b.classList.toggle('active', Number(b.getAttribute('data-svpp-lookback')) === cfg.ppLookback);
                });
                menu?.querySelectorAll('[data-svpp-ma]').forEach(b => {
                    b.classList.toggle('active', Number(b.getAttribute('data-svpp-ma')) === cfg.maLength);
                });
                if (maInput && document.activeElement !== maInput) maInput.value = String(cfg.maLength);
                if (optPp) optPp.checked = !!cfg.showPocketPivots;
                if (optVdu) optVdu.checked = !!cfg.showDryUp;
                if (optExt) optExt.checked = !!cfg.showExtremes;
                if (optMa) optMa.checked = !!cfg.showMaLine;
                if (optHud) optHud.checked = !!cfg.showStatsHud;
            }

            // Initialize state.indicators.enhancedVolume from shared settings on startup
            const initCfg = sv.getSettings();
            state.indicators.enhancedVolume = initCfg.mode === 'simple_pp';
            syncPopoverUi(initCfg);

            btn?.addEventListener('click', (e) => {
                e.stopPropagation();
                syncPopoverUi(sv.getSettings());
                toggleDropdown('mc-volume-pp-menu');
            });
            menu?.addEventListener('click', (e) => e.stopPropagation());

            menu?.querySelectorAll('[data-svpp-mode]').forEach(b => {
                b.addEventListener('click', () => {
                    const nextMode = b.getAttribute('data-svpp-mode');
                    state.indicators.enhancedVolume = nextMode === 'simple_pp';
                    savePrefs();
                    sv.updateSettings({ mode: nextMode });
                    renderIndicatorsModalList();
                });
            });
            menu?.querySelectorAll('[data-svpp-lookback]').forEach(b => {
                b.addEventListener('click', () => {
                    sv.updateSettings({ ppLookback: Number(b.getAttribute('data-svpp-lookback')) });
                });
            });
            menu?.querySelectorAll('[data-svpp-ma]').forEach(b => {
                b.addEventListener('click', () => {
                    sv.updateSettings({ maLength: Number(b.getAttribute('data-svpp-ma')) });
                });
            });
            maInput?.addEventListener('change', () => {
                sv.updateSettings({ maLength: Number(maInput.value) });
            });
            optPp?.addEventListener('change', () => sv.updateSettings({ showPocketPivots: !!optPp.checked }));
            optVdu?.addEventListener('change', () => sv.updateSettings({ showDryUp: !!optVdu.checked }));
            optExt?.addEventListener('change', () => sv.updateSettings({ showExtremes: !!optExt.checked }));
            optMa?.addEventListener('change', () => sv.updateSettings({ showMaLine: !!optMa.checked }));
            optHud?.addEventListener('change', () => sv.updateSettings({ showStatsHud: !!optHud.checked }));
            resetBtn?.addEventListener('click', () => {
                state.indicators.enhancedVolume = true;
                savePrefs();
                sv.resetSettings();
                showToast('Restored Simple Volume defaults (50D MA · 10D PP)', 'info');
            });

            sv.onChange((nextCfg) => {
                state.indicators.enhancedVolume = nextCfg.mode === 'simple_pp';
                syncPopoverUi(nextCfg);
                state.panes.forEach(p => {
                    if (p.displayCandles && p.displayCandles.length) {
                        p._refreshVolumeLayer(p.displayCandles);
                        p._renderLegend(null);
                    }
                });
            });
        })();

        // Templates Dropdown
        document.getElementById('mc-btn-templates')?.addEventListener('click', (e) => {
            e.stopPropagation();
            renderTemplatesMenu();
            toggleDropdown('mc-templates-menu');
        });
        document.getElementById('mc-btn-save-template')?.addEventListener('click', () => {
            closeAllDropdowns();
            const existing = getUserTemplates();
            const name = `Custom Setup ${existing.length + 1}`;
            existing.push({
                id: 'tpl_user_' + Date.now(),
                name,
                builtin: false,
                chartType: state.chartType,
                indicators: { ...state.indicators }
            });
            safeWriteJson(TEMPLATES_KEY, existing);
            renderTemplatesMenu();
            showToast(`Saved indicator template "${name}"`, 'success');
        });

        // AVWAP Dropdown
        document.getElementById('mc-btn-avwap-menu')?.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleDropdown('mc-avwap-dropdown');
        });
        document.getElementById('mc-avwap-pick-btn')?.addEventListener('click', () => {
            closeAllDropdowns();
            state.avwapPickMode = true;
            setPickBanner(true, 'Anchored VWAP: Click any candle bar on chart to anchor');
        });
        document.querySelectorAll('#mc-avwap-dropdown [data-avwap-preset]').forEach(btn => {
            btn.addEventListener('click', () => {
                closeAllDropdowns();
                resolveAvwapPreset(btn.getAttribute('data-avwap-preset'));
            });
        });
        document.getElementById('mc-avwap-clear-btn')?.addEventListener('click', () => {
            closeAllDropdowns();
            const ap = getActivePane();
            if (!ap) return;
            setAvwapAnchors(ap.symbol, ap.interval, []);
            if (ap.data) ap.renderData(ap.data, { preserveRange: true });
            showToast(`Cleared AVWAP anchors for ${ap.symbol}`, 'info');
        });

        // Pick Banner Cancel
        document.getElementById('mc-pick-banner-cancel')?.addEventListener('click', () => {
            state.avwapPickMode = false;
            if (state.replay.pickingBar && !state.replay.active) exitReplay(true);
            else state.replay.pickingBar = false;
            setPickBanner(false);
        });

        // Bar Replay Buttons
        document.getElementById('mc-btn-replay')?.addEventListener('click', () => {
            if (state.replay.active || state.replay.pickingBar) exitReplay();
            else enterReplayPickMode();
        });
        document.getElementById('mc-replay-play')?.addEventListener('click', toggleReplayPlayback);
        document.getElementById('mc-replay-step')?.addEventListener('click', stepReplayForward);
        document.getElementById('mc-replay-cut')?.addEventListener('click', enterReplayPickMode);
        document.getElementById('mc-replay-exit')?.addEventListener('click', () => exitReplay());
        document.getElementById('mc-replay-speed')?.addEventListener('change', (e) => {
            state.replay.speedMs = parseInt(e.target.value, 10) || 650;
            if (state.replay.playing) {
                stopReplayPlayback();
                toggleReplayPlayback();
            }
        });

        // Layout Grid Dropdown + Sync Flags
        document.getElementById('mc-btn-layout')?.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleDropdown('mc-layout-menu');
        });
        document.querySelectorAll('.mc-layout-opt-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                buildLayoutGrid(btn.getAttribute('data-layout'));
                closeAllDropdowns();
            });
        });
        const bindSync = (id, key) => {
            const el = document.getElementById(id);
            if (!el) return;
            el.checked = !!state.sync[key];
            el.addEventListener('change', () => { state.sync[key] = el.checked; savePrefs(); });
        };
        bindSync('mc-sync-symbol', 'symbol');
        bindSync('mc-sync-crosshair', 'crosshair');
        bindSync('mc-sync-time', 'time');

        // Snapshot Dropdown
        document.getElementById('mc-btn-snapshot')?.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleDropdown('mc-snapshot-menu');
        });
        document.getElementById('mc-btn-download-image')?.addEventListener('click', () => { closeAllDropdowns(); downloadChartSnapshot(); });
        document.getElementById('mc-btn-copy-image')?.addEventListener('click', () => { closeAllDropdowns(); copyChartSnapshot(); });
        document.getElementById('mc-btn-open-image-tab')?.addEventListener('click', () => { closeAllDropdowns(); openChartSnapshotInNewTab(); });

        // Fullscreen / Zen Mode
        document.getElementById('mc-btn-fullscreen')?.addEventListener('click', () => toggleFullscreen());
        document.addEventListener('fullscreenchange', syncNativeFullscreenExit);
        document.addEventListener('webkitfullscreenchange', syncNativeFullscreenExit);
        document.addEventListener('astryx:workspace-changed', (ev) => {
            if (ev?.detail?.viewName && ev.detail.viewName !== 'charts') {
                if (document.getElementById('view-charts')?.classList.contains('mc-fullscreen')) {
                    toggleFullscreen(false);
                }
            }
        });

        // External TradingView Link
        document.getElementById('mc-btn-external-tv')?.addEventListener('click', () => {
            const sym = getActivePane()?.symbol || state.ticker;
            const a = document.createElement('a');
            a.href = `https://in.tradingview.com/chart/?symbol=NSE:${encodeURIComponent(sym)}`;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            a.click();
        });

        // ==================== PRO GROUPED RAIL, FLYOUTS, FAVORITES, CONTEXT MENU & SETTINGS ====================
        const syncGroupedRailIcons = () => {
            const mgr = state.drawingManager;
            const catalog = window.ChartDrawings?.TOOL_CATALOG || {};
            const groups = window.ChartDrawings?.TOOL_GROUPS || [];
            const lastMap = mgr?.store?.uiPrefs?.lastGroupTools || {};
            const activeTool = mgr?.interaction?.activeTool || null;

            groups.forEach(g => {
                const toolKey = lastMap[g.id] || g.defaultTool;
                const meta = catalog[toolKey] || catalog[g.defaultTool];
                const btn = document.querySelector(`.mc-group-primary-btn[data-group="${g.id}"]`);
                if (!btn || !meta) return;
                btn.setAttribute('data-tool', meta.type);
                btn.title = `${meta.name}${meta.shortcut ? ` (${meta.shortcut})` : ''} · Click caret for ${g.label}`;
                const isGroupActive = Boolean(activeTool && g.tools.includes(activeTool));
                btn.classList.toggle('active', isGroupActive);
                const curIcon = btn.querySelector('[data-lucide], svg');
                if (curIcon && curIcon.getAttribute('data-lucide') !== meta.icon) {
                    const iconEl = document.createElement('i');
                    iconEl.setAttribute('data-lucide', meta.icon);
                    btn.innerHTML = '';
                    btn.appendChild(iconEl);
                    if (window.lucide && typeof window.lucide.createIcons === 'function') {
                        window.lucide.createIcons({ root: btn });
                    }
                }
            });
        };

        const renderFavoritesBar = () => {
            const bar = document.getElementById('mc-drawing-favorites-bar');
            const stage = document.getElementById('mc-center-stage');
            const mgr = state.drawingManager;
            if (!bar || !stage || !mgr) return;
            const catalog = window.ChartDrawings?.TOOL_CATALOG || {};
            const favs = mgr.getFavorites().filter(t => Boolean(catalog[t]));
            const visible = mgr.isFavoritesBarVisible() && favs.length > 0;
            bar.classList.toggle('hidden', !visible);
            if (!visible) return;

            const activeTool = mgr.interaction?.activeTool || null;
            bar.innerHTML = `
                <span class="mc-fav-grip" id="mc-fav-grip" title="Drag Favorites Bar">⋮⋮</span>
                ${favs.map(t => {
                    const m = catalog[t];
                    return `
                        <button type="button" class="mc-fav-tool-btn ${activeTool === t ? 'active' : ''}" data-tool="${escapeHtml(t)}" title="${escapeHtml(m.name)}${m.shortcut ? ` (${m.shortcut})` : ''}">
                            <i data-lucide="${escapeHtml(m.icon)}"></i>
                        </button>
                    `;
                }).join('')}
            `;
            if (window.lucide && typeof window.lucide.createIcons === 'function') {
                window.lucide.createIcons({ root: bar });
            }

            const savedPos = mgr.store?.uiPrefs?.favoritesPos;
            if (savedPos && isFinite(savedPos.left) && isFinite(savedPos.top)) {
                bar.style.left = `${savedPos.left}px`;
                bar.style.top = `${savedPos.top}px`;
                bar.style.transform = 'none';
            }

            bar.querySelectorAll('.mc-fav-tool-btn[data-tool]').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    document.getElementById('mc-tool-cursor')?.classList.remove('active');
                    mgr.selectTool(btn.getAttribute('data-tool'));
                });
            });

            const grip = bar.querySelector('#mc-fav-grip');
            if (grip) {
                let drag = false, sx = 0, sy = 0, il = 0, it = 0;
                const onMove = (ev) => {
                    if (!drag) return;
                    const sr = stage.getBoundingClientRect();
                    const br = bar.getBoundingClientRect();
                    const nl = Math.max(8, Math.min(sr.width - br.width - 8, il + (ev.clientX - sx)));
                    const nt = Math.max(8, Math.min(sr.height - br.height - 8, it + (ev.clientY - sy)));
                    bar.style.left = `${nl}px`;
                    bar.style.top = `${nt}px`;
                    bar.style.transform = 'none';
                };
                const onUp = () => {
                    if (!drag) return;
                    drag = false;
                    window.removeEventListener('mousemove', onMove);
                    window.removeEventListener('mouseup', onUp);
                    mgr.store.saveUIPrefs({
                        favoritesPos: {
                            left: parseFloat(bar.style.left) || 140,
                            top: parseFloat(bar.style.top) || 44
                        }
                    });
                };
                grip.addEventListener('mousedown', (ev) => {
                    ev.preventDefault();
                    ev.stopPropagation();
                    drag = true;
                    const sr = stage.getBoundingClientRect();
                    const br = bar.getBoundingClientRect();
                    sx = ev.clientX;
                    sy = ev.clientY;
                    il = br.left - sr.left;
                    it = br.top - sr.top;
                    window.addEventListener('mousemove', onMove);
                    window.addEventListener('mouseup', onUp);
                });
            }
        };

        const openDrawingFlyout = (groupId, anchorEl) => {
            const flyout = document.getElementById('mc-drawing-flyout');
            const rail = document.getElementById('mc-drawing-toolbar');
            const groups = window.ChartDrawings?.TOOL_GROUPS || [];
            const catalog = window.ChartDrawings?.TOOL_CATALOG || {};
            const mgr = state.drawingManager;
            if (!flyout || !rail || !anchorEl) return;
            const grp = groups.find(g => g.id === groupId);
            if (!grp) return;

            const isAlreadyOpen = flyout.classList.contains('open') && flyout.dataset.group === groupId;
            closeAllDropdowns();
            if (isAlreadyOpen) return;

            const activeTool = mgr?.interaction?.activeTool || null;
            const favs = mgr ? mgr.getFavorites() : [];
            flyout.dataset.group = groupId;
            flyout.innerHTML = `
                <div class="mc-flyout-hdr">${escapeHtml(grp.label)}</div>
                ${grp.tools.map(t => {
                    const m = catalog[t];
                    if (!m) return '';
                    const isFav = favs.includes(t);
                    return `
                        <div class="mc-flyout-item ${activeTool === t ? 'active' : ''}" data-fly-tool="${escapeHtml(t)}">
                            <span class="mc-flyout-left">
                                <i data-lucide="${escapeHtml(m.icon)}"></i>
                                <span>${escapeHtml(m.name)}</span>
                            </span>
                            <span class="mc-flyout-right">
                                ${m.shortcut ? `<span class="mc-menu-kbd">${escapeHtml(m.shortcut)}</span>` : ''}
                                <button type="button" class="mc-flyout-star ${isFav ? 'starred' : ''}" data-star-tool="${escapeHtml(t)}" title="${isFav ? 'Unpin from Favorites' : 'Pin to Favorites'}">
                                    ${isFav ? '★' : '☆'}
                                </button>
                            </span>
                        </div>
                    `;
                }).join('')}
            `;

            const anchorRect = anchorEl.getBoundingClientRect();
            const bodyRect = document.getElementById('mc-chart-body')?.getBoundingClientRect() || { left: 0, top: 0, height: 600 };
            const railRect = rail.getBoundingClientRect();
            const estHeight = grp.tools.length * 32 + 34;
            const topPx = Math.max(6, Math.min(bodyRect.height - estHeight - 8, anchorRect.top - bodyRect.top));
            flyout.style.left = `${(railRect.right - bodyRect.left) + 5}px`;
            flyout.style.top = `${topPx}px`;
            flyout.classList.add('open');

            if (window.lucide && typeof window.lucide.createIcons === 'function') {
                window.lucide.createIcons({ root: flyout });
            }

            flyout.querySelectorAll('[data-fly-tool]').forEach(row => {
                row.addEventListener('click', (e) => {
                    if (e.target.closest('[data-star-tool]')) return;
                    e.stopPropagation();
                    const t = row.getAttribute('data-fly-tool');
                    flyout.classList.remove('open');
                    if (mgr) {
                        document.getElementById('mc-tool-cursor')?.classList.remove('active');
                        mgr.selectTool(t);
                    }
                });
            });

            flyout.querySelectorAll('[data-star-tool]').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (!mgr) return;
                    const t = btn.getAttribute('data-star-tool');
                    const pinned = mgr.toggleFavoriteTool(t);
                    btn.classList.toggle('starred', pinned);
                    btn.textContent = pinned ? '★' : '☆';
                    btn.title = pinned ? 'Unpin from Favorites' : 'Pin to Favorites';
                });
            });
        };

        document.addEventListener('click', (e) => {
            const fly = document.getElementById('mc-drawing-flyout');
            const rail = document.getElementById('mc-drawing-toolbar');
            const dctx = document.getElementById('mc-drawing-context-menu');
            if (fly && fly.classList.contains('open') && !fly.contains(e.target) && !(rail && rail.contains(e.target))) {
                fly.classList.remove('open');
            }
            if (dctx && dctx.classList.contains('open') && !dctx.contains(e.target)) {
                dctx.classList.remove('open');
            }
        });

        // Left Pro Drawing Rail Bindings
        document.getElementById('mc-tool-cursor')?.addEventListener('click', () => {
            closeAllDropdowns();
            if (state.drawingManager) state.drawingManager.clearActiveTool();
            document.getElementById('mc-tool-cursor')?.classList.add('active');
        });
        document.querySelectorAll('#mc-drawing-toolbar .mc-group-primary-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                closeAllDropdowns();
                if (!state.drawingManager) return;
                document.getElementById('mc-tool-cursor')?.classList.remove('active');
                state.drawingManager.selectTool(btn.getAttribute('data-tool'));
            });
            btn.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                e.stopPropagation();
                openDrawingFlyout(btn.getAttribute('data-group'), btn);
            });
        });
        document.querySelectorAll('#mc-drawing-toolbar .mc-tool-flyout-caret').forEach(caret => {
            caret.addEventListener('click', (e) => {
                e.stopPropagation();
                const grp = caret.getAttribute('data-flyout-group');
                openDrawingFlyout(grp, caret.closest('.mc-tool-group-wrap') || caret);
            });
        });
        document.getElementById('mc-tool-avwap')?.addEventListener('click', () => {
            closeAllDropdowns();
            state.avwapPickMode = true;
            setPickBanner(true, 'Anchored VWAP: Click any candle bar on chart to anchor');
        });
        document.getElementById('mc-tool-magnet')?.addEventListener('click', () => {
            if (!state.drawingManager) return;
            const m = state.drawingManager.cycleMagnetMode();
            const btn = document.getElementById('mc-tool-magnet');
            if (btn) {
                btn.classList.remove('magnet-weak', 'magnet-strong');
                if (m === 'weak') btn.classList.add('magnet-weak');
                else if (m === 'strong') btn.classList.add('magnet-strong');
                btn.title = `OHLC Magnet Mode: ${m.toUpperCase()}`;
            }
            showToast(`OHLC Magnet Mode: ${m.toUpperCase()}`, 'info');
        });
        document.getElementById('mc-tool-stay-drawing')?.addEventListener('click', () => {
            if (!state.drawingManager) return;
            const on = state.drawingManager.toggleStayInDrawingMode();
            showToast(on ? 'Stay in Drawing Mode: ON (Continuous placement)' : 'Stay in Drawing Mode: OFF', 'info');
        });
        document.getElementById('mc-tool-fav-toggle')?.addEventListener('click', () => {
            if (!state.drawingManager) return;
            const vis = state.drawingManager.setFavoritesBarVisible(!state.drawingManager.isFavoritesBarVisible());
            showToast(vis ? 'Favorites Toolbar: Shown' : 'Favorites Toolbar: Hidden', 'info');
        });

        const toggleLockAll = () => {
            if (!state.drawingManager) return;
            const locked = state.drawingManager.setLockAll(!state.drawingManager.lockAllDrawings);
            document.getElementById('mc-tool-lock-all')?.classList.toggle('active', locked);
            document.getElementById('mc-obj-lock-all')?.classList.toggle('active', locked);
            showToast(locked ? 'All drawings locked' : 'Drawings unlocked', 'info');
        };
        const toggleHideAll = () => {
            if (!state.drawingManager) return;
            const hidden = state.drawingManager.setHideAll(!state.drawingManager.hideAllDrawings);
            document.getElementById('mc-tool-hide-all')?.classList.toggle('active', hidden);
            document.getElementById('mc-obj-hide-all')?.classList.toggle('active', hidden);
            showToast(hidden ? 'Drawings hidden' : 'Drawings visible', 'info');
        };
        const clearAllDrawings = () => {
            if (!state.drawingManager) return;
            state.drawingManager.clearAll();
            showToast(`Cleared drawings on ${state.ticker}`, 'info');
        };
        document.getElementById('mc-tool-lock-all')?.addEventListener('click', toggleLockAll);
        document.getElementById('mc-tool-hide-all')?.addEventListener('click', toggleHideAll);
        document.getElementById('mc-obj-lock-all')?.addEventListener('click', toggleLockAll);
        document.getElementById('mc-obj-hide-all')?.addEventListener('click', toggleHideAll);
        document.getElementById('mc-drw-undo')?.addEventListener('click', () => state.drawingManager?.undo());
        document.getElementById('mc-drw-redo')?.addEventListener('click', () => state.drawingManager?.redo());
        document.getElementById('mc-drw-clear-all')?.addEventListener('click', clearAllDrawings);
        document.getElementById('mc-obj-clear-all')?.addEventListener('click', clearAllDrawings);

        // Bridge events from DrawingManager & Canvas Interactions
        const syncAllDrawingBars = () => {
            syncGroupedRailIcons();
            renderFavoritesBar();
            renderObjectTree();
            const cursorBtn = document.getElementById('mc-tool-cursor');
            if (cursorBtn && state.drawingManager) {
                cursorBtn.classList.toggle('active', !state.drawingManager.interaction.activeTool);
            }
        };
        window.addEventListener('mc-drawings-changed', syncAllDrawingBars);
        window.addEventListener('mc-drawings-ui-sync', syncAllDrawingBars);

        window.addEventListener('mc-apply-drawing-to-sizer', (e) => {
            const drw = e.detail;
            if (!drw || !Array.isArray(drw.points) || !drw.points.length) return;
            if ((drw.type === 'longPosition' || drw.type === 'shortPosition') && drw.points.length >= 3) {
                applyLevelsToSizer(Number(drw.points[0].price), Number(drw.points[2].price));
            } else if (drw.points.length >= 2) {
                const p1 = Number(drw.points[0].price), p2 = Number(drw.points[1].price);
                applyLevelsToSizer(Math.max(p1, p2), Math.min(p1, p2));
            } else {
                const p = Number(drw.points[0].price);
                applyLevelsToSizer(state.lastPrice || p, p);
            }
        });
        window.addEventListener('mc-create-alert-from-drawing', (e) => {
            const drw = e.detail;
            if (!drw || !Array.isArray(drw.points) || !drw.points.length) return;
            const price = Number(drw.points[0].price);
            const cond = (state.lastPrice && price < state.lastPrice) ? 'PRICE_BELOW' : 'PRICE_ABOVE';
            createPriceAlert(getActivePane()?.symbol || state.ticker, cond, price);
        });

        // Drawing Right-Click Context Menu
        let activeCtxDrawingId = null;
        window.addEventListener('mc-drawing-context-menu', (e) => {
            const detail = e.detail || {};
            const drw = detail.drawing;
            const menu = document.getElementById('mc-drawing-context-menu');
            if (!drw || !menu) return;
            closeAllDropdowns();
            activeCtxDrawingId = drw.id;

            const desc = describeDrawingRow(drw);
            const hdr = document.getElementById('mc-drw-ctx-hdr');
            if (hdr) hdr.textContent = desc.sub ? `${desc.title} · ${desc.sub}` : desc.title;

            const lockLbl = document.getElementById('mc-drw-ctx-lock-lbl');
            if (lockLbl) lockLbl.textContent = drw.locked ? 'Unlock Position' : 'Lock Position';

            const sizerItem = menu.querySelector('[data-drw-ctx="sizer"]');
            if (sizerItem) {
                const canSizer = ['longPosition', 'shortPosition', 'measure', 'rectangle', 'horizontalRay', 'horizontalLine'].includes(drw.type);
                sizerItem.style.display = canSizer ? 'flex' : 'none';
            }

            menu.classList.add('open');
            const mw = menu.offsetWidth || 230;
            const mh = menu.offsetHeight || 340;
            const left = Math.max(8, Math.min(window.innerWidth - mw - 12, detail.clientX || 120));
            const top = Math.max(8, Math.min(window.innerHeight - mh - 12, detail.clientY || 120));
            menu.style.left = `${left}px`;
            menu.style.top = `${top}px`;

            if (window.lucide && typeof window.lucide.createIcons === 'function') {
                window.lucide.createIcons({ root: menu });
            }
        });

        document.querySelectorAll('#mc-drawing-context-menu [data-drw-ctx]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const action = btn.getAttribute('data-drw-ctx');
                const mgr = state.drawingManager;
                const drw = mgr && activeCtxDrawingId ? mgr.store.getDrawingById(activeCtxDrawingId) : null;
                closeAllDropdowns();
                if (!mgr || !drw) return;

                if (action === 'settings') {
                    window.dispatchEvent(new CustomEvent('mc-open-drawing-settings', { detail: drw }));
                } else if (action === 'clone') {
                    mgr.selectedDrawingId = drw.id;
                    mgr.cloneSelected();
                } else if (action === 'bring-forward') {
                    mgr.bringForward(drw.id);
                } else if (action === 'send-backward') {
                    mgr.sendBackward(drw.id);
                } else if (action === 'bring-front') {
                    mgr.bringToFront(drw.id);
                } else if (action === 'send-back') {
                    mgr.sendToBack(drw.id);
                } else if (action === 'lock') {
                    mgr.toggleDrawingLock(drw.id);
                } else if (action === 'hide') {
                    mgr.toggleDrawingHidden(drw.id);
                } else if (action === 'alert') {
                    window.dispatchEvent(new CustomEvent('mc-create-alert-from-drawing', { detail: drw }));
                } else if (action === 'sizer') {
                    window.dispatchEvent(new CustomEvent('mc-apply-drawing-to-sizer', { detail: drw }));
                } else if (action === 'delete') {
                    mgr.selectedDrawingId = drw.id;
                    mgr.deleteSelected();
                }
            });
        });

        // Drawing Settings Modal Controller
        let settingsModalSnapshot = null;
        let settingsDrawingId = null;

        const syncSettingsModalControls = (drw) => {
            const modal = document.getElementById('mc-drawing-settings-modal');
            if (!modal || !drw) return;
            const catalog = window.ChartDrawings?.TOOL_CATALOG || {};
            const meta = catalog[drw.type] || { name: drw.type };
            const titleEl = document.getElementById('mc-drw-settings-title');
            if (titleEl) titleEl.textContent = `${meta.name} Settings`;

            const st = drw.style || {};
            const col = st.color || '#2962ff';
            modal.querySelectorAll('#mc-drw-set-colors .mc-set-swatch').forEach(sw => {
                sw.classList.toggle('active', (sw.getAttribute('data-color') || '').toLowerCase() === col.toLowerCase());
            });
            const colCustom = document.getElementById('mc-drw-set-color-custom');
            if (colCustom && col.startsWith('#')) colCustom.value = col;

            const wVal = Math.round(st.lineWidth || 2);
            modal.querySelectorAll('[data-set-width]').forEach(b => {
                b.classList.toggle('active', parseInt(b.getAttribute('data-set-width'), 10) === wVal);
            });

            const sVal = st.lineStyle || 'solid';
            modal.querySelectorAll('[data-set-style]').forEach(b => {
                b.classList.toggle('active', b.getAttribute('data-set-style') === sVal);
            });

            const fillRow = document.getElementById('mc-drw-set-fill-row');
            if (fillRow) fillRow.style.display = meta.supportsFill ? 'flex' : 'none';
            const opPct = Math.round((typeof st.fillOpacity === 'number' ? st.fillOpacity : 0.14) * 100);
            const opRange = document.getElementById('mc-drw-set-opacity');
            const opTxt = document.getElementById('mc-drw-set-opacity-val');
            if (opRange) opRange.value = String(opPct);
            if (opTxt) opTxt.textContent = `${opPct}%`;

            const extLeft = document.getElementById('mc-drw-set-ext-left');
            const extRight = document.getElementById('mc-drw-set-ext-right');
            const priceTag = document.getElementById('mc-drw-set-price-tag');
            if (extLeft) {
                extLeft.checked = Boolean(st.extendLeft);
                extLeft.parentElement.style.display = meta.supportsExtend ? 'inline-flex' : 'none';
            }
            if (extRight) {
                extRight.checked = Boolean(st.extendRight);
                extRight.parentElement.style.display = meta.supportsExtend ? 'inline-flex' : 'none';
            }
            if (priceTag) priceTag.checked = st.showPriceTag !== false;

            const fibRow = document.getElementById('mc-drw-set-fib-row');
            const fibInput = document.getElementById('mc-drw-set-fib-levels');
            if (fibRow && fibInput) {
                const isFib = drw.type === 'fibRetracement';
                fibRow.classList.toggle('hidden', !isFib);
                if (isFib) {
                    const defRatios = window.ChartDrawings?.Tools?.FibRetracement?.DEFAULT_RATIOS || [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618];
                    const list = Array.isArray(st.customLevels) && st.customLevels.length ? st.customLevels : defRatios;
                    fibInput.value = list.join(', ');
                }
            }

            const textArea = document.getElementById('mc-drw-set-text');
            if (textArea) textArea.value = drw.text || '';
            const alignVal = st.labelAlign || 'left';
            modal.querySelectorAll('[data-set-align]').forEach(b => {
                b.classList.toggle('active', b.getAttribute('data-set-align') === alignVal);
            });
            const fsSel = document.getElementById('mc-drw-set-fontsize');
            if (fsSel) fsSel.value = String(st.fontSize || 12);

            // Coordinates list
            const coordsEl = document.getElementById('mc-drw-set-coords-list');
            if (coordsEl) {
                const pts = Array.isArray(drw.points) ? drw.points : [];
                const pointLabel = (idx) => {
                    if (drw.type === 'longPosition' || drw.type === 'shortPosition') {
                        return idx === 0 ? 'Entry Level' : (idx === 1 ? 'Target Level' : 'Stop Level');
                    }
                    if (drw.type === 'arc' && idx === 2) return 'Curvature Apex';
                    if (drw.type === 'parallelChannel' && idx === 2) return 'Channel Offset';
                    if (drw.type === 'callout') return idx === 0 ? 'Candle Anchor' : 'Callout Card';
                    return `Point ${idx + 1}`;
                };
                if (pts.length > 12) {
                    coordsEl.innerHTML = `<div class="mc-empty-note">Freehand stroke (${pts.length} points) — move or restyle via Style tab.</div>`;
                } else {
                    const fmtTime = window.ChartDrawings?.Coordinates?.formatTimeLabel || ((t) => String(t || ''));
                    coordsEl.innerHTML = pts.map((pt, idx) => `
                        <div class="mc-coord-row">
                            <span class="mc-coord-lbl">${escapeHtml(pointLabel(idx))}</span>
                            <div class="mc-coord-inputs">
                                <span class="mc-coord-prefix">₹</span>
                                <input type="number" step="0.05" class="mc-coord-price-input mc-mono" data-coord-idx="${idx}" value="${Number(pt.price || 0).toFixed(2)}">
                                <button type="button" class="mc-coord-snap-btn" data-snap-ltp="${idx}" title="Snap to Current LTP">LTP</button>
                                <span class="mc-coord-time mc-mono">${escapeHtml(fmtTime(pt.time))}</span>
                            </div>
                        </div>
                    `).join('');

                    coordsEl.querySelectorAll('.mc-coord-price-input').forEach(inp => {
                        inp.addEventListener('input', () => {
                            const idx = parseInt(inp.getAttribute('data-coord-idx'), 10);
                            const val = parseFloat(inp.value);
                            const mgr = state.drawingManager;
                            const cur = mgr?.store.getDrawingById(settingsDrawingId);
                            if (cur && cur.points[idx] && isFinite(val)) {
                                cur.points[idx] = { ...cur.points[idx], price: +val.toFixed(2) };
                                mgr.requestRedraw();
                            }
                        });
                    });
                    coordsEl.querySelectorAll('[data-snap-ltp]').forEach(btn => {
                        btn.addEventListener('click', () => {
                            const idx = parseInt(btn.getAttribute('data-snap-ltp'), 10);
                            const ltp = Number(state.lastPrice);
                            if (!isFinite(ltp) || ltp <= 0) return;
                            const inp = coordsEl.querySelector(`.mc-coord-price-input[data-coord-idx="${idx}"]`);
                            if (inp) {
                                inp.value = ltp.toFixed(2);
                                inp.dispatchEvent(new Event('input'));
                            }
                        });
                    });
                }
            }

            // Visibility
            const visVal = drw.visibility === 'current' ? 'current' : 'all';
            modal.querySelectorAll('input[name="mc-drw-vis"]').forEach(r => {
                r.checked = r.value === visVal;
            });
            const tfSpan = document.getElementById('mc-drw-vis-tf');
            if (tfSpan) tfSpan.textContent = String(drw.timeframe || state.interval || '1D').toUpperCase();
            const lockChk = document.getElementById('mc-drw-set-locked');
            const hideChk = document.getElementById('mc-drw-set-hidden');
            if (lockChk) lockChk.checked = Boolean(drw.locked);
            if (hideChk) hideChk.checked = Boolean(drw.hidden);
        };

        window.addEventListener('mc-open-drawing-settings', (e) => {
            const drw = e.detail;
            const modal = document.getElementById('mc-drawing-settings-modal');
            const mgr = state.drawingManager;
            if (!drw || !modal || !mgr) return;
            closeAllDropdowns();
            settingsDrawingId = drw.id;
            settingsModalSnapshot = JSON.parse(JSON.stringify(drw));

            // Default tab: Coordinates for Position/HLine, Style otherwise
            modal.querySelectorAll('#mc-drw-settings-tabs .mc-modal-tab').forEach(t => {
                t.classList.toggle('active', t.getAttribute('data-drw-tab') === 'style');
            });
            modal.querySelectorAll('.mc-drw-tab-pane').forEach(p => {
                p.classList.toggle('active', p.getAttribute('data-drw-pane') === 'style');
            });

            syncSettingsModalControls(drw);
            modal.classList.add('open');
        });

        const settingsModal = document.getElementById('mc-drawing-settings-modal');
        if (settingsModal) {
            settingsModal.querySelectorAll('#mc-drw-settings-tabs [data-drw-tab]').forEach(tabBtn => {
                tabBtn.addEventListener('click', () => {
                    const target = tabBtn.getAttribute('data-drw-tab');
                    settingsModal.querySelectorAll('#mc-drw-settings-tabs .mc-modal-tab').forEach(t => t.classList.toggle('active', t === tabBtn));
                    settingsModal.querySelectorAll('.mc-drw-tab-pane').forEach(p => p.classList.toggle('active', p.getAttribute('data-drw-pane') === target));
                });
            });

            const liveMutate = (mutator) => {
                const mgr = state.drawingManager;
                const drw = mgr && settingsDrawingId ? mgr.store.getDrawingById(settingsDrawingId) : null;
                if (!drw) return;
                mutator(drw);
                mgr.requestRedraw();
            };

            settingsModal.querySelectorAll('#mc-drw-set-colors .mc-set-swatch').forEach(sw => {
                sw.addEventListener('click', () => {
                    const color = sw.getAttribute('data-color');
                    liveMutate(d => {
                        d.style = { ...(d.style || {}), color };
                        const op = typeof d.style.fillOpacity === 'number' ? d.style.fillOpacity : 0.14;
                        if (['rectangle', 'parallelChannel', 'arc'].includes(d.type) && window.ChartDrawings?.Coordinates) {
                            d.style.fillColor = window.ChartDrawings.Coordinates.toRgba(color, op);
                        }
                    });
                    syncSettingsModalControls(state.drawingManager.store.getDrawingById(settingsDrawingId));
                });
            });
            document.getElementById('mc-drw-set-color-custom')?.addEventListener('input', (ev) => {
                const color = ev.target.value;
                liveMutate(d => {
                    d.style = { ...(d.style || {}), color };
                    const op = typeof d.style.fillOpacity === 'number' ? d.style.fillOpacity : 0.14;
                    if (['rectangle', 'parallelChannel', 'arc'].includes(d.type) && window.ChartDrawings?.Coordinates) {
                        d.style.fillColor = window.ChartDrawings.Coordinates.toRgba(color, op);
                    }
                });
            });
            settingsModal.querySelectorAll('[data-set-width]').forEach(b => {
                b.addEventListener('click', () => {
                    const w = parseInt(b.getAttribute('data-set-width'), 10);
                    liveMutate(d => { d.style = { ...(d.style || {}), lineWidth: w }; });
                    syncSettingsModalControls(state.drawingManager.store.getDrawingById(settingsDrawingId));
                });
            });
            settingsModal.querySelectorAll('[data-set-style]').forEach(b => {
                b.addEventListener('click', () => {
                    const s = b.getAttribute('data-set-style');
                    liveMutate(d => { d.style = { ...(d.style || {}), lineStyle: s }; });
                    syncSettingsModalControls(state.drawingManager.store.getDrawingById(settingsDrawingId));
                });
            });
            document.getElementById('mc-drw-set-opacity')?.addEventListener('input', (ev) => {
                const pct = parseInt(ev.target.value, 10) || 0;
                const valEl = document.getElementById('mc-drw-set-opacity-val');
                if (valEl) valEl.textContent = `${pct}%`;
                liveMutate(d => {
                    const op = pct / 100;
                    d.style = { ...(d.style || {}), fillOpacity: op };
                    if (window.ChartDrawings?.Coordinates) {
                        d.style.fillColor = window.ChartDrawings.Coordinates.toRgba(d.style.color || '#3b82f6', op);
                    }
                });
            });
            document.getElementById('mc-drw-set-ext-left')?.addEventListener('change', (ev) => {
                liveMutate(d => { d.style = { ...(d.style || {}), extendLeft: ev.target.checked }; });
            });
            document.getElementById('mc-drw-set-ext-right')?.addEventListener('change', (ev) => {
                liveMutate(d => { d.style = { ...(d.style || {}), extendRight: ev.target.checked }; });
            });
            document.getElementById('mc-drw-set-price-tag')?.addEventListener('change', (ev) => {
                liveMutate(d => { d.style = { ...(d.style || {}), showPriceTag: ev.target.checked }; });
            });
            document.getElementById('mc-drw-set-fib-levels')?.addEventListener('input', (ev) => {
                const nums = ev.target.value.split(',').map(s => parseFloat(s.trim())).filter(n => isFinite(n) && n >= 0 && n <= 10);
                if (nums.length >= 2) {
                    liveMutate(d => { d.style = { ...(d.style || {}), customLevels: nums }; });
                }
            });
            document.getElementById('mc-drw-set-text')?.addEventListener('input', (ev) => {
                liveMutate(d => { d.text = ev.target.value; });
            });
            settingsModal.querySelectorAll('[data-set-align]').forEach(b => {
                b.addEventListener('click', () => {
                    const labelAlign = b.getAttribute('data-set-align');
                    liveMutate(d => { d.style = { ...(d.style || {}), labelAlign }; });
                    syncSettingsModalControls(state.drawingManager.store.getDrawingById(settingsDrawingId));
                });
            });
            document.getElementById('mc-drw-set-fontsize')?.addEventListener('change', (ev) => {
                liveMutate(d => { d.style = { ...(d.style || {}), fontSize: parseInt(ev.target.value, 10) || 12 }; });
            });
            settingsModal.querySelectorAll('input[name="mc-drw-vis"]').forEach(r => {
                r.addEventListener('change', (ev) => {
                    if (ev.target.checked) liveMutate(d => { d.visibility = ev.target.value; });
                });
            });
            document.getElementById('mc-drw-set-locked')?.addEventListener('change', (ev) => {
                liveMutate(d => { d.locked = ev.target.checked; });
            });
            document.getElementById('mc-drw-set-hidden')?.addEventListener('change', (ev) => {
                liveMutate(d => { d.hidden = ev.target.checked; });
            });

            const cancelSettings = () => {
                const mgr = state.drawingManager;
                if (mgr && settingsModalSnapshot && settingsDrawingId) {
                    const idx = mgr.store.drawings.findIndex(d => d.id === settingsDrawingId);
                    if (idx !== -1) mgr.store.drawings[idx] = settingsModalSnapshot;
                    mgr.requestRedraw();
                    mgr.notifyUI();
                }
                settingsModalSnapshot = null;
                settingsDrawingId = null;
                settingsModal.classList.remove('open');
            };

            document.getElementById('mc-drw-settings-close')?.addEventListener('click', cancelSettings);
            document.getElementById('mc-drw-set-cancel')?.addEventListener('click', cancelSettings);
            settingsModal.addEventListener('click', (ev) => {
                if (ev.target === settingsModal) cancelSettings();
            });
            document.getElementById('mc-drw-set-reset')?.addEventListener('click', () => {
                const mgr = state.drawingManager;
                const drw = mgr && settingsDrawingId ? mgr.store.getDrawingById(settingsDrawingId) : null;
                const tool = drw ? mgr.renderer.getTool(drw.type) : null;
                if (drw && tool && drw.points?.length) {
                    const def = tool.createDefault(drw.points[0], drw.points[1]);
                    if (def?.style) {
                        drw.style = { ...def.style };
                        mgr.requestRedraw();
                        syncSettingsModalControls(drw);
                    }
                }
            });
            document.getElementById('mc-drw-set-apply')?.addEventListener('click', () => {
                const mgr = state.drawingManager;
                const drw = mgr && settingsDrawingId ? mgr.store.getDrawingById(settingsDrawingId) : null;
                if (mgr && drw && settingsModalSnapshot) {
                    const currentClone = JSON.parse(JSON.stringify(drw));
                    const idx = mgr.store.drawings.findIndex(d => d.id === settingsDrawingId);
                    if (idx !== -1) {
                        mgr.store.drawings[idx] = settingsModalSnapshot;
                        mgr.store.updateDrawing(settingsDrawingId, currentClone, true, 'UPDATE');
                        mgr.store.saveToolPreset(drw.type, currentClone.style);
                    }
                    mgr.notifyUI();
                    mgr.requestRedraw();
                }
                settingsModalSnapshot = null;
                settingsDrawingId = null;
                settingsModal.classList.remove('open');
            });
        }

        // Initial UI sync
        syncAllDrawingBars();

        // Right Activity Icon Rail
        document.querySelectorAll('#mc-right-rail .mc-rail-btn').forEach(btn => {
            btn.addEventListener('click', () => openRightDrawer(btn.getAttribute('data-rail'), true));
        });

        // Watchlist Drawer Controls
        document.getElementById('mc-watchlist-select')?.addEventListener('change', (e) => {
            state.activeWatchlistId = e.target.value;
            if (window.safeStorage) window.safeStorage.setItem('tv_active_watchlist_id', state.activeWatchlistId);
            loadWatchlistItems(state.activeWatchlistId);
        });
        document.getElementById('mc-wl-filter-input')?.addEventListener('input', renderWatchlistQueue);
        document.getElementById('mc-wl-ss-toggle')?.addEventListener('click', async () => {
            state.wlStrongStartOnly = !state.wlStrongStartOnly;
            renderWatchlistQueue();
            updateCycleCounterUI();
            if (state.wlStrongStartOnly && state.watchlistItems.length) {
                await fetchOpen15mBatch(state.watchlistItems.map(i => i.ticker), false);
                renderWatchlistQueue();
                updateCycleCounterUI();
            }
        });
        document.getElementById('mc-rs-badge')?.addEventListener('click', () => {
            openRightDrawer('intel', false);
        });
        document.getElementById('mc-rs-nh-badge')?.addEventListener('click', () => {
            const ap = getActivePane();
            if (!state.indicators.mansfieldRs) {
                toggleIndicator('mansfieldRs');
            }
            const rsPane = ap?.subCharts?.mansfieldRs?.el;
            if (rsPane) {
                rsPane.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }
            const info = ap?.rsNhState;
            showToast(
                info?.latestDate
                    ? `RS New High Before Price on ${info.latestDate} (${info.latestPricePctFromHigh ?? ''}% below 52W price high)`
                    : 'Relative Strength hit a fresh 52-week high ahead of price',
                'info'
            );
        });
        document.getElementById('mc-earnings-warn')?.addEventListener('click', (e) => {
            const nextDate = e.currentTarget?.dataset?.nextDate || '';
            if (nextDate) {
                showToast(`Upcoming earnings scheduled for ${nextDate}. Review position size before results.`, 'info');
            }
            openRightDrawer('intel', false);
        });
        document.getElementById('mc-strong-start-pill')?.addEventListener('click', () => {
            openRightDrawer('cockpit', false);
            applySizerPreset('lod');
            if (!state.sizerPreviewActive) {
                state.sizerPreviewActive = true;
                document.getElementById('mc-sizer-preview-btn')?.classList.add('active');
            }
            renderSizerPreviewLines();
        });
        document.getElementById('mc-btn-prev-ticker')?.addEventListener('click', () => cycleTicker(-1));
        document.getElementById('mc-btn-next-ticker')?.addEventListener('click', () => cycleTicker(1));
        document.getElementById('mc-btn-watchlist')?.addEventListener('click', toggleCurrentInWatchlist);
        document.getElementById('mc-wl-btn-import')?.addEventListener('click', () => openBulkPasteModal(''));
        document.getElementById('mc-wl-btn-export')?.addEventListener('click', openExportWatchlistModal);
        document.getElementById('mc-bulk-paste-close')?.addEventListener('click', closeAllModals);
        document.getElementById('mc-bulk-paste-cancel')?.addEventListener('click', closeAllModals);
        document.getElementById('mc-bulk-paste-input')?.addEventListener('input', updateBulkPastePreview);
        document.getElementById('mc-bulk-paste-submit')?.addEventListener('click', submitBulkPasteImport);
        document.getElementById('mc-wl-export-close')?.addEventListener('click', closeAllModals);
        document.getElementById('mc-wl-export-sections')?.addEventListener('change', updateExportPreview);
        document.getElementById('mc-wl-export-copy')?.addEventListener('click', copyExportCsv);
        document.getElementById('mc-wl-export-download')?.addEventListener('click', downloadExportTxt);
        document.querySelectorAll('#mc-wl-flag-bar [data-flag-filter]').forEach(btn => {
            btn.addEventListener('click', () => setWatchlistFlagFilter(btn.getAttribute('data-flag-filter')));
        });
        document.addEventListener('paste', (e) => {
            const view = document.getElementById('view-charts');
            if (!view || !view.classList.contains('active')) return;
            const inInput = ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target?.tagName);
            if (inInput) return;
            if (state.activeDrawer !== 'watchlist') return;
            const text = e.clipboardData?.getData('text/plain') || '';
            if (!text.trim()) return;
            // Open Bulk Paste modal prefilled when user pastes symbols/### sections on Watchlist view
            if (/###|[A-Z0-9&_-]+[,;\s]+[A-Z0-9&_-]+/i.test(text) || /^NSE:|^BSE:/i.test(text.trim())) {
                e.preventDefault();
                openBulkPasteModal(text.trim());
            }
        });

        // Trade Cockpit & 1R Sizer Controls
        document.getElementById('mc-sizer-preset-lod')?.addEventListener('click', () => applySizerPreset('lod'));
        document.getElementById('mc-sizer-preset-atr')?.addEventListener('click', () => applySizerPreset('atr'));
        document.getElementById('mc-sizer-preset-pdl')?.addEventListener('click', () => applySizerPreset('pdl'));
        ['mc-sizer-entry', 'mc-sizer-stop', 'mc-sizer-risk'].forEach(id => {
            document.getElementById(id)?.addEventListener('input', () => {
                updateSizerMetrics();
                if (state.sizerPreviewActive) renderSizerPreviewLines();
            });
        });
        document.getElementById('mc-sizer-preview-btn')?.addEventListener('click', () => {
            state.sizerPreviewActive = !state.sizerPreviewActive;
            document.getElementById('mc-sizer-preview-btn')?.classList.toggle('active', state.sizerPreviewActive);
            if (state.sizerPreviewActive) renderSizerPreviewLines();
            else clearSizerPreviewLines();
        });
        document.getElementById('mc-sizer-log-btn')?.addEventListener('click', logSizerToJournal);

        // Price Alerts Drawer Controls
        document.getElementById('mc-alert-add-btn')?.addEventListener('click', () => {
            const cond = document.getElementById('mc-alert-cond')?.value || 'PRICE_ABOVE';
            const price = parseFloat(document.getElementById('mc-alert-price-input')?.value || '0');
            createPriceAlert(getActivePane()?.symbol || state.ticker, cond, price);
        });

        // AI Chart Analyst Trigger
        document.getElementById('mc-ai-run-btn')?.addEventListener('click', runAiChartRead);

        // Modals Close & Inputs
        document.querySelectorAll('#view-charts .mc-modal-backdrop').forEach(bd => {
            bd.addEventListener('click', (e) => { if (e.target === bd) closeAllModals(); });
        });
        document.getElementById('mc-search-modal-close')?.addEventListener('click', closeAllModals);
        document.getElementById('mc-ind-modal-close')?.addEventListener('click', closeAllModals);
        document.getElementById('mc-compare-modal-close')?.addEventListener('click', closeAllModals);

        let searchTimer = null;
        const searchInput = document.getElementById('mc-search-modal-input');
        searchInput?.addEventListener('input', () => {
            clearTimeout(searchTimer);
            searchTimer = setTimeout(() => querySymbols(searchInput.value), 140);
        });
        searchInput?.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                state.searchHighlight = Math.min(Math.max(0, state.searchItems.length - 1), state.searchHighlight + 1);
                renderSearchModalList();
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                state.searchHighlight = Math.max(0, state.searchHighlight - 1);
                renderSearchModalList();
            } else if (e.key === 'Enter') {
                e.preventDefault();
                const pick = state.searchItems[state.searchHighlight];
                const sym = pick ? cleanSym(pick.ticker || pick.symbol) : cleanSym(searchInput.value);
                closeAllModals();
                if (sym) switchSymbol(sym);
            } else if (e.key === 'Escape') {
                closeAllModals();
            }
        });

        document.getElementById('mc-ind-modal-search')?.addEventListener('input', renderIndicatorsModalList);
        document.querySelectorAll('#mc-ind-modal-tabs .mc-modal-tab').forEach(tab => {
            tab.addEventListener('click', () => {
                state.indCategory = tab.getAttribute('data-ind-cat') || 'all';
                document.querySelectorAll('#mc-ind-modal-tabs .mc-modal-tab').forEach(t => t.classList.toggle('active', t === tab));
                renderIndicatorsModalList();
            });
        });

        let cmpTimer = null;
        const cmpInput = document.getElementById('mc-compare-input');
        cmpInput?.addEventListener('input', () => {
            clearTimeout(cmpTimer);
            cmpTimer = setTimeout(() => renderCompareSearchResults(cmpInput.value), 150);
        });

        // Right-Click Context Menu Actions
        document.querySelectorAll('#mc-context-menu [data-ctx]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const action = btn.getAttribute('data-ctx');
                const { price, time, paneIdx } = state.ctxState;
                const pane = state.panes[paneIdx] || getActivePane();
                closeAllDropdowns();
                if (!pane) return;

                if (action === 'alert-above' && price != null) {
                    createPriceAlert(pane.symbol, 'PRICE_ABOVE', price);
                } else if (action === 'alert-below' && price != null) {
                    createPriceAlert(pane.symbol, 'PRICE_BELOW', price);
                } else if (action === 'add-watchlist') {
                    e.stopPropagation();
                    if (typeof window.addToWatchlist === 'function') {
                        window.addToWatchlist(pane.symbol, {
                            clientX: e.clientX,
                            clientY: e.clientY,
                            stopPropagation: () => {}
                        });
                    } else {
                        toggleCurrentInWatchlist();
                    }
                } else if (action === 'set-entry' && price != null) {
                    const el = document.getElementById('mc-sizer-entry');
                    if (el) el.value = price.toFixed(2);
                    updateSizerMetrics();
                    openRightDrawer('cockpit');
                    showToast(`1R Entry set to ₹${price.toFixed(2)}`, 'info');
                } else if (action === 'set-stop' && price != null) {
                    const el = document.getElementById('mc-sizer-stop');
                    if (el) el.value = price.toFixed(2);
                    updateSizerMetrics();
                    openRightDrawer('cockpit');
                    showToast(`1R Stop set to ₹${price.toFixed(2)}`, 'info');
                } else if (action === 'anchor-vwap' && time != null) {
                    addAnchoredVWAP(time, `Bar ${formatShortTime(time)}`);
                } else if (action === 'copy-price' && price != null) {
                    navigator.clipboard?.writeText(price.toFixed(2)).catch(() => {});
                    showToast(`Copied ₹${price.toFixed(2)}`, 'info');
                } else if (action === 'reset-view') {
                    pane.mainChart?.timeScale().fitContent();
                    pane.mainChart?.priceScale('right').applyOptions({ autoScale: true });
                } else if (action === 'snapshot') {
                    downloadChartSnapshot();
                }
            });
        });

        window.addEventListener('watchlist-updated', async (ev) => {
            state.wlItemsCache.clear();
            state.wlListsFetchedAt = 0;
            if (!state.isInitialized) return;
            const detail = ev?.detail || {};
            await fetchWatchlists(true, { keepActive: true });
            if (state.activeWatchlistId && (!detail.watchlistId || String(detail.watchlistId) === String(state.activeWatchlistId))) {
                loadWatchlistItems(state.activeWatchlistId, { forceRefresh: true });
            }
        });

        // Global Keyboard Shortcuts (Active only when #view-charts is visible)
        document.addEventListener('keydown', (e) => {
            const view = document.getElementById('view-charts');
            if (!view || !view.classList.contains('active')) return;
            const inInput = ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target?.tagName);

            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                openSearchModal('');
                return;
            }
            if ((e.ctrlKey || e.metaKey) && e.altKey && e.key.toLowerCase() === 's') {
                e.preventDefault();
                downloadChartSnapshot();
                return;
            }
            if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 's') {
                e.preventDefault();
                copyChartSnapshot();
                return;
            }
            if (e.key === 'Escape') {
                const hadEventPopover = Boolean(document.querySelector('#view-charts .mc-event-popover.open'));
                const hadProTrust = Boolean(document.querySelector('#mc-pro-trust-popover:not(.hidden)'));
                const hadOverlay = Boolean(
                    hadEventPopover ||
                    hadProTrust ||
                    document.querySelector('#view-charts .mc-modal-backdrop.open, #view-charts .mc-dropdown-menu.open, #view-charts .mc-context-menu.open, #mc-drawing-flyout.open') ||
                    state.avwapPickMode ||
                    (state.replay.pickingBar && !state.replay.active)
                );
                state.panes.forEach(p => p._hideEventPopover?.());
                closeAllModals();
                closeAllDropdowns();
                state.avwapPickMode = false;
                if (state.replay.pickingBar && !state.replay.active) exitReplay(true);
                setPickBanner(false);
                if (!hadOverlay && view.classList.contains('mc-fullscreen')) {
                    toggleFullscreen(false);
                }
                return;
            }
            if (inInput) return;

            // Alt-key drawing & cockpit shortcuts
            if (e.altKey) {
                const map = {
                    t: 'trendLine', y: 'ray', e: 'extendedLine',
                    h: 'horizontalLine', v: 'verticalLine', c: 'parallelChannel',
                    f: 'fibRetracement', u: 'arc', p: 'path',
                    l: 'longPosition', s: 'shortPosition', m: 'measure',
                    r: 'rectangle', w: 'arrow', b: 'brush',
                    n: 'text', q: 'callout'
                };
                const k = e.key.toLowerCase();
                if (map[k] && state.drawingManager) {
                    e.preventDefault();
                    state.drawingManager.selectTool(map[k]);
                    return;
                }
                if (k === 'a') {
                    e.preventDefault();
                    state.avwapPickMode = true;
                    setPickBanner(true, 'Anchored VWAP: Click any candle bar on chart to anchor');
                    return;
                }
                if (k === 'o') {
                    e.preventDefault();
                    openRightDrawer('cockpit', true);
                    return;
                }
            }

            if (e.ctrlKey || e.metaKey || e.altKey) return;

            // Replay Step / Play
            if (state.replay.active) {
                if (e.key === 'ArrowRight') { e.preventDefault(); stepReplayForward(); return; }
                if (e.key === ' ') { e.preventDefault(); toggleReplayPlayback(); return; }
            }

            // Watchlist Stepping
            if (e.key === 'ArrowDown') { e.preventDefault(); cycleTicker(1); return; }
            if (e.key === 'ArrowUp') { e.preventDefault(); cycleTicker(-1); return; }

            // Shift+1..6 Color Flag Bookmarks (Shift+0 clears active stock flag)
            if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
                const code = e.code || '';
                if (/^Digit[0-6]$/.test(code)) {
                    e.preventDefault();
                    const digit = code.replace('Digit', '');
                    const activeSym = getActivePane()?.symbol || state.ticker;
                    if (digit === '0') {
                        setSymbolFlag(activeSym, null);
                    } else {
                        const fm = WL_FLAGS.find(f => f.digit === digit);
                        if (fm) toggleSymbolFlag(activeSym, fm.key);
                    }
                    return;
                }
            }
            // Interval keys 1–7 (7 = 75m NSE Session)
            const tfMap = { '1': '5m', '2': '15m', '3': '1h', '4': '1d', '5': '1wk', '6': '1mo', '7': '75m' };
            if (tfMap[e.key]) { e.preventDefault(); setIntervalForActivePane(tfMap[e.key]); return; }

            // Indicators modal `/`
            if (e.key === '/') { e.preventDefault(); openIndicatorsModal(); return; }

            // TradingView "Type Anywhere" Quick Symbol Search (A-Z when no modal is open)
            const modalOpen = !!document.querySelector('#view-charts .mc-modal-backdrop.open');
            if (!modalOpen && /^[a-zA-Z]$/.test(e.key)) {
                const lk = e.key.toLowerCase();
                if (lk === 'j') { e.preventDefault(); cycleTicker(1); return; }
                if (lk === 'k') { e.preventDefault(); cycleTicker(-1); return; }
                if (lk === 'f') { e.preventDefault(); toggleFullscreen(); return; }
                if (lk === 'l') { e.preventDefault(); setScaleMode(state.scaleMode === 'log' ? 'normal' : 'log'); return; }
                e.preventDefault();
                openSearchModal(e.key.toUpperCase());
            }
        });
    }

    let mcNativeFullscreenRequested = false;

    function getNativeFullscreenEl() {
        return document.fullscreenElement || document.webkitFullscreenElement || null;
    }

    function syncNativeFullscreenExit() {
        const view = document.getElementById('view-charts');
        if (!view) return;
        if (mcNativeFullscreenRequested && !getNativeFullscreenEl()) {
            mcNativeFullscreenRequested = false;
            if (view.classList.contains('mc-fullscreen')) {
                toggleFullscreen(false);
            }
        }
        triggerChartFullResize();
    }

    function triggerChartFullResize() {
        const doResize = () => {
            state.panes.forEach(p => p.resize());
            if (window.__mcProHooks?.onResize) {
                try { window.__mcProHooks.onResize(); } catch (_) {}
            }
        };
        requestAnimationFrame(doResize);
        setTimeout(doResize, 60);
        setTimeout(doResize, 240);
    }

    function updateFullscreenButtonIcon(fsBtn, isFs) {
        if (!fsBtn) return;
        fsBtn.classList.toggle('active', isFs);
        fsBtn.title = isFs ? 'Exit Fullscreen (F / Esc)' : 'Fullscreen Mode (F)';
        fsBtn.setAttribute('aria-pressed', isFs ? 'true' : 'false');
        fsBtn.innerHTML = isFs
            ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3v3a2 2 0 0 1-2 2H3"/><path d="M21 8h-3a2 2 0 0 1-2-2V3"/><path d="M3 16h3a2 2 0 0 1 2 2v3"/><path d="M16 21v-3a2 2 0 0 1 2-2h3"/></svg>'
            : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/></svg>';
    }

    function toggleFullscreen(forceState) {
        const view = document.getElementById('view-charts');
        if (!view) return;
        const isFs = typeof forceState === 'boolean'
            ? view.classList.toggle('mc-fullscreen', forceState)
            : view.classList.toggle('mc-fullscreen');
        document.body.classList.toggle('mc-chart-fullscreen', isFs);
        const fsBtn = document.getElementById('mc-btn-fullscreen');
        updateFullscreenButtonIcon(fsBtn, isFs);

        // Also engage native Browser Fullscreen API so the chart takes the entire monitor when allowed,
        // while keeping CSS 100dvw x 100dvh fullscreen active as seamless fallback inside restricted iframes.
        try {
            const nativeEl = getNativeFullscreenEl();
            if (isFs && !nativeEl) {
                const targetEl = document.documentElement;
                const reqFn = targetEl.requestFullscreen || targetEl.webkitRequestFullscreen;
                if (typeof reqFn === 'function') {
                    Promise.resolve(reqFn.call(targetEl))
                        .then(() => {
                            mcNativeFullscreenRequested = true;
                            triggerChartFullResize();
                        })
                        .catch(() => {
                            mcNativeFullscreenRequested = false;
                        });
                }
            } else if (!isFs && nativeEl) {
                mcNativeFullscreenRequested = false;
                const exitFn = document.exitFullscreen || document.webkitExitFullscreen;
                if (typeof exitFn === 'function') {
                    Promise.resolve(exitFn.call(document)).catch(() => {});
                }
            }
        } catch (_) {
            mcNativeFullscreenRequested = false;
        }

        triggerChartFullResize();
    }

    function isChartLightTheme() {
        return (
            document.body?.getAttribute('data-theme') === 'light' ||
            document.documentElement?.getAttribute('data-theme') === 'light' ||
            document.body?.getAttribute('data-astryx-theme') === 'daylight'
        );
    }

    function getChartThemeOptions(isSubpane = false) {
        const isLight = isChartLightTheme();
        if (isLight) {
            return {
                layout: {
                    background: { type: 'solid', color: '#ffffff' },
                    textColor: '#334155',
                    fontFamily: '"JetBrains Mono", "IBM Plex Mono", monospace',
                    fontSize: isSubpane ? 10.5 : 11
                },
                grid: {
                    vertLines: { color: isSubpane ? 'rgba(15, 23, 42, 0.05)' : 'rgba(15, 23, 42, 0.07)' },
                    horzLines: { color: isSubpane ? 'rgba(15, 23, 42, 0.05)' : 'rgba(15, 23, 42, 0.07)' }
                },
                crosshair: {
                    vertLine: { color: 'rgba(15, 23, 42, 0.35)', width: 1, style: 2, labelBackgroundColor: '#0f172a' },
                    horzLine: { color: 'rgba(15, 23, 42, 0.35)', width: 1, style: 2, labelBackgroundColor: '#0f172a' }
                },
                borderColor: 'rgba(15, 23, 42, 0.14)',
                volumeSmaColor: 'rgba(51, 65, 85, 0.65)'
            };
        }
        return {
            layout: {
                background: { type: 'solid', color: '#090d16' },
                textColor: '#94a3b8',
                fontFamily: '"JetBrains Mono", "IBM Plex Mono", monospace',
                fontSize: isSubpane ? 10.5 : 11
            },
            grid: {
                vertLines: { color: isSubpane ? 'rgba(148, 163, 184, 0.05)' : 'rgba(148, 163, 184, 0.06)' },
                horzLines: { color: isSubpane ? 'rgba(148, 163, 184, 0.05)' : 'rgba(148, 163, 184, 0.06)' }
            },
            crosshair: {
                vertLine: { color: 'rgba(148, 163, 184, 0.4)', width: 1, style: 2, labelBackgroundColor: '#1e293b' },
                horzLine: { color: 'rgba(148, 163, 184, 0.4)', width: 1, style: 2, labelBackgroundColor: '#1e293b' }
            },
            borderColor: 'rgba(148, 163, 184, 0.14)',
            volumeSmaColor: 'rgba(226, 232, 240, 0.72)'
        };
    }

    function applyThemeToAllPanes() {
        const mainOpts = getChartThemeOptions(false);
        const subOpts = getChartThemeOptions(true);
        (state.panes || []).forEach(pane => {
            try {
                if (pane.mainChart) {
                    pane.mainChart.applyOptions({
                        layout: mainOpts.layout,
                        grid: mainOpts.grid,
                        crosshair: mainOpts.crosshair,
                        rightPriceScale: { borderColor: mainOpts.borderColor },
                        timeScale: { borderColor: mainOpts.borderColor }
                    });
                }
                if (pane.volumeSmaSeries) {
                    pane.volumeSmaSeries.applyOptions({ color: mainOpts.volumeSmaColor });
                }
                if (pane.subCharts) {
                    Object.values(pane.subCharts).forEach(sc => {
                        if (sc && sc.chart) {
                            sc.chart.applyOptions({
                                layout: subOpts.layout,
                                grid: subOpts.grid,
                                rightPriceScale: { borderColor: subOpts.borderColor },
                                timeScale: { borderColor: subOpts.borderColor }
                            });
                        }
                    });
                }
            } catch (_) {}
        });
        if (window.__mcProHooks?.onThemeChange) {
            try { window.__mcProHooks.onThemeChange(); } catch (_) {}
        }
    }

    // ==================== INITIALIZATION & PUBLIC HOOKS ====================
    function initWorkspace() {
        if (state.isInitialized) return;
        state.isInitialized = true;

        attachEvents();
        startIstClock();
        renderTemplatesMenu();

        if (state.activeDrawer) {
            openRightDrawer(state.activeDrawer, false);
        } else {
            document.getElementById('mc-right-drawer')?.classList.add('collapsed');
            document.querySelectorAll('#mc-right-rail .mc-rail-btn').forEach(b => b.classList.remove('active'));
        }

        buildLayoutGrid(state.layoutMode);
        fetchWatchlists();
        fetchAlerts();
        fetchOpenJournalTrades();

        // Live sync chart canvases whenever Dark <-> Daylight Slate theme toggles
        if (typeof MutationObserver !== 'undefined' && document.body && !state._themeObserverBound) {
            state._themeObserverBound = true;
            const mcThemeObs = new MutationObserver(() => {
                applyThemeToAllPanes();
            });
            mcThemeObs.observe(document.body, { attributes: true, attributeFilter: ['data-theme', 'data-astryx-theme'] });
        }

        if (window.lucide && typeof window.lucide.createIcons === 'function') {
            window.lucide.createIcons({ root: document.getElementById('view-charts') });
        }

        if (window.__mcProHooks?.onWorkspaceReady) {
            try { window.__mcProHooks.onWorkspaceReady(); } catch (_) {}
        }
    }

    window.__mcProBridge = {
        getActivePane: () => getActivePane(),
        getState: () => ({
            ticker: state.ticker,
            interval: state.interval,
            range: state.range,
            layoutMode: state.layoutMode,
            activeDrawer: state.activeDrawer,
            isInitialized: state.isInitialized,
            watchlistTickers: state.watchlistTickers || []
        }),
        openRightDrawer: (tabName, toggleIfActive = false) => openRightDrawer(tabName, toggleIfActive),
        toggleWatchlistCurrent: () => document.getElementById('mc-btn-watchlist')?.click(),
        getWatchlistButtonText: () => document.getElementById('mc-btn-watchlist-text')?.textContent || '+ Add',
        resizeAllPanes: () => requestAnimationFrame(() => state.panes.forEach(p => p.resize())),
        getChartThemeOptions: (isSub) => getChartThemeOptions(isSub),
        isLightTheme: () => isChartLightTheme(),
        isReplayActive: () => Boolean(state.replay.active),
        isEventMarkersEnabled: () => Boolean(state.indicators.eventMarkers),
        toggleEventMarkers: () => {
            state.indicators.eventMarkers = !state.indicators.eventMarkers;
            savePrefs();
            state.panes.forEach(p => { if (typeof p._scheduleEventRailUpdate === 'function') p._scheduleEventRailUpdate(); });
            if (window.__mcProHooks && typeof window.__mcProHooks.onEventMarkersChanged === 'function') {
                window.__mcProHooks.onEventMarkersChanged(Boolean(state.indicators.eventMarkers));
            }
            return Boolean(state.indicators.eventMarkers);
        },
        closeAllDropdowns: (skipProPopovers = false) => closeAllDropdowns(skipProPopovers),
        createSeriesSafe: (chart, type, opts) => createSeriesSafe(chart, type, opts)
    };

    window.downloadMomentumChartSnapshot = downloadChartSnapshot;
    window.copyMomentumChartSnapshot = copyChartSnapshot;
    window.openMomentumChartSnapshotInNewTab = openChartSnapshotInNewTab;
    window.startChartLivePolling = startLivePolling;
    window.stopChartLivePolling = stopLivePolling;

    window.onChartsWorkspaceActivated = function (targetTicker, forcedWlId = null) {
        const sym = cleanSym(targetTicker || getTickerFromURL() || state.ticker || 'RELIANCE');
        if (forcedWlId && window.safeStorage) {
            window.safeStorage.setItem('tv_active_watchlist_id', forcedWlId);
        }
        if (!state.isInitialized) {
            state.ticker = sym;
            initWorkspace();
        } else {
            if (forcedWlId && String(forcedWlId) !== String(state.activeWatchlistId)) {
                state.activeWatchlistId = forcedWlId;
                const sel = document.getElementById('mc-watchlist-select');
                if (sel) sel.value = forcedWlId;
                loadWatchlistItems(forcedWlId);
            } else if (state.watchlistItems.length && state.watchlistItems.some(it => !(Number(it.close) > 0))) {
                hydrateWatchlistQueueQuotes(state.watchlistItems.map(i => i.ticker), state.activeWatchlistId);
            }
            if (targetTicker && cleanSym(targetTicker) !== state.ticker) {
                switchSymbol(sym);
            } else {
                syncTopbarToActivePane();
                requestAnimationFrame(() => state.panes.forEach(p => p.resize()));
                startLivePolling();
            }
        }
    };

    window.openMomentumChart = function (ticker, options = {}) {
        if (!ticker) return;
        const sym = cleanSym(ticker);
        const view = document.getElementById('view-charts');
        const isCurrentlyInCharts = !!(view && view.classList.contains('active'));

        if (options.watchlistId && window.safeStorage) {
            window.safeStorage.setItem('tv_active_watchlist_id', options.watchlistId);
        }

        if (options.newTab === false || options.sameTab === true || (isCurrentlyInCharts && options.newTab !== true)) {
            if (!isCurrentlyInCharts && typeof window.switchWorkspace === 'function') {
                window.switchWorkspace('charts');
            }
            if (!state.isInitialized) {
                state.ticker = sym;
                initWorkspace();
            } else {
                switchSymbol(sym);
            }
            return;
        }

        if (typeof window.purgeBloatedAppCookies === 'function') {
            window.purgeBloatedAppCookies();
        }
        const wlParam = options.watchlistId ? `&watchlist_id=${encodeURIComponent(options.watchlistId)}` : '';
        const targetUrl = `/dashboard?view=charts&symbol=${encodeURIComponent(sym)}${wlParam}`;
        const link = document.createElement('a');
        link.href = targetUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    };

    window.loadMomentumChartQueue = function (queueItems, startTicker) {
        const normalized = [];
        const seen = new Set();
        (Array.isArray(queueItems) ? queueItems : []).forEach(item => {
            const rawSym = typeof item === 'string' ? item : (item?.clean_ticker || item?.ticker || item?.symbol);
            const sym = cleanSym(rawSym);
            if (!sym || seen.has(sym)) return;
            seen.add(sym);
            normalized.push({
                ticker: sym,
                close: Number(item?.close || item?.ltp || item?.price || 0),
                change_pct: Number(item?.change_pct ?? item?.change ?? 0)
            });
        });
        const target = cleanSym(startTicker || (normalized[0]?.ticker) || state.ticker || 'RELIANCE');
        const view = document.getElementById('view-charts');
        const isCurrentlyInCharts = !!(view && view.classList.contains('active'));
        if (!isCurrentlyInCharts && typeof window.switchWorkspace === 'function') {
            window.switchWorkspace('charts');
        }
        const applyQueue = () => {
            if (normalized.length > 0) {
                const reqSeq = ++state.wlLoadSeq;
                if (state.wlAbortCtrl) { try { state.wlAbortCtrl.abort(); } catch (_) {} }
                if (state.wlQuoteAbortCtrl) { try { state.wlQuoteAbortCtrl.abort(); } catch (_) {} }
                state.watchlistItems = normalized;
                state.watchlistTickers = normalized.map(i => i.ticker);
                renderWatchlistQueue();
                updateCycleCounterUI();
                updateWatchlistButtonState();
                const missing = normalized.filter(it => !(Number(it.close) > 0)).map(i => i.ticker);
                if (missing.length > 0) {
                    hydrateWatchlistQueueQuotes(missing, undefined, reqSeq);
                }
            }
            if (state.activeDrawer !== 'watchlist') {
                openRightDrawer('watchlist', false);
            }
        };
        if (!state.isInitialized) {
            state.ticker = target;
            initWorkspace();
            setTimeout(applyQueue, 120);
        } else {
            switchSymbol(target);
            applyQueue();
        }
    };

    const originalOpenTV = window.openTradingView;
    window.openTradingView = function (ticker, options = {}) {
        if (options && options.forceExternal) {
            if (typeof window.openExternalTradingViewTab === 'function') {
                return window.openExternalTradingViewTab(ticker);
            }
            if (typeof originalOpenTV === 'function') {
                return originalOpenTV(ticker, Object.assign({}, options, { forceExternal: true }));
            }
        }
        window.openMomentumChart(ticker, options);
    };

    document.addEventListener('visibilitychange', () => {
        if (document.hidden) stopLivePolling();
        else {
            const view = document.getElementById('view-charts');
            if (view && view.classList.contains('active') && !state.replay.active) startLivePolling();
        }
    });

    document.addEventListener('DOMContentLoaded', () => {
        const view = document.getElementById('view-charts');
        const urlParams = new URLSearchParams(window.location.search);
        if (urlParams.get('view') === 'charts' || (view && view.classList.contains('active'))) {
            const urlTicker = getTickerFromURL();
            if (urlTicker) state.ticker = urlTicker;
            const queueRaw = urlParams.get('queue') || '';
            const queueSyms = queueRaw
                ? queueRaw.split(',').map(s => cleanSym(s)).filter(Boolean).slice(0, 40)
                : [];
            const wantRv = urlParams.get('rv') === '1';
            setTimeout(() => {
                if (queueSyms.length >= 2 && typeof window.loadMomentumChartQueue === 'function') {
                    window.loadMomentumChartQueue(queueSyms, urlTicker || queueSyms[0]);
                } else {
                    initWorkspace();
                }
                if (wantRv && typeof window.openChartRvComp === 'function') {
                    const rvTarget = urlTicker || state.ticker;
                    setTimeout(() => {
                        try { window.openChartRvComp('rv', rvTarget); } catch (_) { /* ignore */ }
                    }, 320);
                }
            }, 40);
        }
    });
})();
