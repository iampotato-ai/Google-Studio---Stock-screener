/* ============================================================================
   MomentumScan — Simple Volume with Pocket Pivots Engine
   Faithful implementation of TradingView's "Simple Volume with Pocket Pivots"
   (JkB0iCFp) with noise-muted below-average bars, institutional Pocket Pivots,
   above-MA accumulation/distribution, Volume Dry-Up, HVE/HV1 extremes,
   Up/Down Volume Ratio, and shared theme-aware settings across every chart.
   ============================================================================ */
(function initMomentumSimpleVolume(global) {
    'use strict';

    const STORAGE_KEY = 'ms_simple_volume_pp_v1';
    const SETTINGS_EVENT = 'momentum:volume-settings-changed';

    const DEFAULT_SETTINGS = Object.freeze({
        mode: 'simple_pp',       // 'simple_pp' | 'standard'
        maLength: 50,            // 5..200 (presets: 20, 50, 100)
        ppLookback: 10,          // 3..50  (presets: 5, 10, 20)
        showPocketPivots: true,  // Blue Pocket Pivot bars
        showDryUp: true,         // Orange Volume Dry-Up bars
        showExtremes: true,      // HVE (Violet) & HV1 (Indigo)
        showMaLine: true,        // Volume SMA overlay line
        showStatsHud: true       // Compact tabular Volume Stats HUD
    });

    function clampInt(val, min, max, fallback) {
        const n = Math.round(Number(val));
        if (!Number.isFinite(n)) return fallback;
        return Math.max(min, Math.min(max, n));
    }

    function normalizeSettings(raw) {
        const src = raw && typeof raw === 'object' ? raw : {};
        return {
            mode: src.mode === 'standard' ? 'standard' : 'simple_pp',
            maLength: clampInt(src.maLength, 5, 200, DEFAULT_SETTINGS.maLength),
            ppLookback: clampInt(src.ppLookback, 3, 50, DEFAULT_SETTINGS.ppLookback),
            showPocketPivots: src.showPocketPivots !== undefined ? !!src.showPocketPivots : DEFAULT_SETTINGS.showPocketPivots,
            showDryUp: src.showDryUp !== undefined ? !!src.showDryUp : DEFAULT_SETTINGS.showDryUp,
            showExtremes: src.showExtremes !== undefined ? !!src.showExtremes : DEFAULT_SETTINGS.showExtremes,
            showMaLine: src.showMaLine !== undefined ? !!src.showMaLine : DEFAULT_SETTINGS.showMaLine,
            showStatsHud: src.showStatsHud !== undefined ? !!src.showStatsHud : DEFAULT_SETTINGS.showStatsHud
        };
    }

    let currentSettings = (function loadInitialSettings() {
        try {
            const raw = global.localStorage ? global.localStorage.getItem(STORAGE_KEY) : null;
            if (raw) return normalizeSettings(JSON.parse(raw));
        } catch (_) {}
        return normalizeSettings(DEFAULT_SETTINGS);
    })();

    function getSettings() {
        return { ...currentSettings };
    }

    function persistAndBroadcast(next) {
        currentSettings = normalizeSettings(next);
        try {
            if (global.localStorage) {
                global.localStorage.setItem(STORAGE_KEY, JSON.stringify(currentSettings));
            }
        } catch (_) {}
        try {
            global.dispatchEvent(new CustomEvent(SETTINGS_EVENT, { detail: getSettings() }));
        } catch (_) {}
        return getSettings();
    }

    function updateSettings(partial) {
        return persistAndBroadcast({ ...currentSettings, ...(partial || {}) });
    }

    function resetSettings() {
        return persistAndBroadcast(DEFAULT_SETTINGS);
    }

    function isLightTheme() {
        try {
            const docEl = global.document && global.document.documentElement;
            const body = global.document && global.document.body;
            return (
                (docEl && docEl.getAttribute('data-theme') === 'light') ||
                (body && body.getAttribute('data-theme') === 'light')
            );
        } catch (_) {
            return false;
        }
    }

    function getPalette(forceLight) {
        const light = typeof forceLight === 'boolean' ? forceLight : isLightTheme();
        if (light) {
            return {
                isLight: true,
                noise: 'rgba(148, 163, 184, 0.44)',
                pp: '#0284c7',
                upAboveMa: '#16a34a',
                downAboveMa: '#dc2626',
                vdu: '#d97706',
                hve: '#9333ea',
                hv1: '#4f46e5',
                stdUp: 'rgba(22, 163, 74, 0.44)',
                stdDown: 'rgba(220, 38, 38, 0.44)',
                maLine: 'rgba(51, 65, 85, 0.78)',
                maLineStd: 'rgba(100, 116, 139, 0.52)',
                textMuted: '#64748b'
            };
        }
        return {
            isLight: false,
            noise: 'rgba(100, 116, 139, 0.30)',
            pp: '#38bdf8',
            upAboveMa: '#22c55e',
            downAboveMa: '#ef4444',
            vdu: '#f59e0b',
            hve: '#a855f7',
            hv1: '#818cf8',
            stdUp: 'rgba(16, 185, 129, 0.42)',
            stdDown: 'rgba(239, 68, 68, 0.42)',
            maLine: 'rgba(226, 232, 240, 0.74)',
            maLineStd: 'rgba(148, 163, 184, 0.46)',
            textMuted: '#94a3b8'
        };
    }

    function formatVolume(val) {
        const v = Number(val) || 0;
        if (v >= 1e7) return (v / 1e7).toFixed(2) + 'Cr';
        if (v >= 1e5) return (v / 1e5).toFixed(2) + 'L';
        if (v >= 1e3) return (v / 1e3).toFixed(1) + 'K';
        return String(Math.round(v));
    }

    function escapeHtml(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function isIntradayInterval(interval) {
        const tf = String(interval || '1d').toLowerCase();
        return tf === '1m' || tf === '3m' || tf === '5m' || tf === '15m' || tf === '30m' || tf === '60m' || tf === '1h';
    }

    function getNseIntradayElapsedFraction() {
        try {
            // Compute IST cleanly via UTC+5:30 offset (avoids browser locale string parsing quirks)
            const ist = new Date(Date.now() + 5.5 * 3600_000);
            const dow = ist.getUTCDay();
            const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
            const dateStr = ist.toISOString().slice(0, 10);
            const isWeekday = dow >= 1 && dow <= 5;
            const minsFromOpen = mins - 555; // 09:15 IST = 555 mins
            const totalMins = 375;           // 09:15 -> 15:30 IST
            if (!isWeekday || minsFromOpen < 10 || minsFromOpen >= totalMins - 3) {
                return { isLive: false, dateStr, elapsedFrac: 1, elapsedMins: isWeekday ? Math.max(0, Math.min(totalMins, minsFromOpen)) : 375 };
            }
            // U-shaped NSE cash session participation curve (heavier open/close, calmer midday)
            const curve = [
                [0, 0.0],
                [30, 0.21],   // 09:45
                [135, 0.45],  // 11:30
                [285, 0.71],  // 14:00
                [345, 0.86],  // 15:00
                [375, 1.0]    // 15:30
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
            return {
                isLive: true,
                dateStr,
                elapsedFrac: Math.max(0.07, Math.min(0.99, frac)),
                elapsedMins: minsFromOpen
            };
        } catch (_) {
            return { isLive: false, dateStr: '', elapsedFrac: 1, elapsedMins: 375 };
        }
    }

    function candleTimeToIstDateStr(t) {
        if (typeof t === 'string') return t.slice(0, 10);
        if (typeof t === 'number' && Number.isFinite(t)) {
            const ms = t > 1e12 ? t : t * 1000;
            return new Date(ms + 5.5 * 3600_000).toISOString().slice(0, 10);
        }
        return '';
    }

    /**
     * Core Simple Volume with Pocket Pivots computation.
     *
     * @param {Array} rawCandles - Array of { time|date, open, high, low, close, volume }
     * @param {Object} options
     *   - interval: '1d' | '1wk' | '1mo' | '5m' | '15m' | '1h' (default '1d')
     *   - settingsOverride: partial settings object
     *   - forceMode: optional 'simple_pp' | 'standard'
     *   - isReplayActive: boolean (disables live projected ghost bar)
     *   - adaptIntradayMa: boolean (default true — clamps MA on intraday charts to 20 when default 50 is active)
     *   - isLight: optional boolean theme override
     */
    function computeProfile(rawCandles, options) {
        const opts = options && typeof options === 'object' ? options : {};
        const interval = String(opts.interval || '1d').toLowerCase();
        const isIntra = isIntradayInterval(interval);
        const cfg = normalizeSettings({ ...currentSettings, ...(opts.settingsOverride || {}) });
        if (opts.forceMode === 'standard' || opts.forceMode === 'simple_pp') {
            cfg.mode = opts.forceMode;
        }
        const isSimple = cfg.mode === 'simple_pp';
        const palette = getPalette(opts.isLight);

        const bars = [];
        const maPoints = [];
        const sigMap = new Map();

        const candles = Array.isArray(rawCandles) ? rawCandles : [];
        const n = candles.length;

        let effMaLen = cfg.maLength;
        if (isIntra && opts.adaptIntradayMa !== false) {
            effMaLen = Math.min(cfg.maLength, 20);
        } else if (interval === '1wk') {
            effMaLen = Math.min(cfg.maLength, 20);
        } else if (interval === '1mo') {
            effMaLen = Math.min(cfg.maLength, 12);
        }

        const maUnit = isIntra ? 'B' : (interval === '1wk' ? 'W' : (interval === '1mo' ? 'M' : 'D'));
        const maLabel = `${effMaLen}${maUnit} MA`;
        const effectiveHistoryShort = n > 0 && n < effMaLen;
        const displayMaLabel = effectiveHistoryShort ? `${Math.max(1, n)}${maUnit} Avg` : maLabel;

        const emptySummary = {
            mode: cfg.mode,
            maLength: effMaLen,
            ppLookback: cfg.ppLookback,
            maLabel: displayMaLabel,
            latestVol: 0,
            volMa: null,
            rvol: null,
            udRatio: null,
            upVolSum: 0,
            downVolSum: 0,
            recentPpCount: 0,
            latestCategory: 'noise',
            latestLabel: 'No Data',
            latestColor: palette.noise,
            latestTags: [],
            projectedVol: null,
            projectedRvol: null,
            shortHistory: effectiveHistoryShort
        };

        if (!n) {
            return { bars, maPoints, sigMap, projected: null, maLabel: displayMaLabel, summary: emptySummary, palette, settings: cfg };
        }

        const vols = new Array(n);
        const closes = new Array(n);
        const opens = new Array(n);
        const rangesPct = new Array(n);
        const upFlags = new Array(n);

        for (let i = 0; i < n; i++) {
            const c = candles[i];
            const v = Math.max(0, Number(c.volume) || 0);
            const o = Number(c.open) || 0;
            const h = Number(c.high) || o;
            const l = Number(c.low) || o;
            const cl = Number(c.close) || o;
            vols[i] = v;
            opens[i] = o;
            closes[i] = cl;
            rangesPct[i] = cl > 0 ? Math.abs(h - l) / cl : 0;
            // Morales & Kacher + TradingView Simple Volume standard: up day = close >= prior close
            upFlags[i] = i > 0 ? (cl >= closes[i - 1]) : (cl >= o);
        }

        // Running Simple Moving Average of volume
        const volMaArr = new Array(n).fill(null);
        let sumV = 0;
        const maPlotStart = n >= effMaLen + 3 ? (effMaLen - 1) : Math.min(5, Math.max(1, n - 1));
        for (let i = 0; i < n; i++) {
            sumV += vols[i];
            if (i >= effMaLen) sumV -= vols[i - effMaLen];
            const denom = Math.min(i + 1, effMaLen);
            if (i >= Math.min(4, effMaLen - 1)) {
                const avg = sumV / denom;
                volMaArr[i] = avg;
                if (cfg.showMaLine && i >= maPlotStart) {
                    const tVal = candles[i].time !== undefined ? candles[i].time : candles[i].date;
                    maPoints.push({ time: tVal, value: Math.round(avg) });
                }
            }
        }

        const sessionInfo = (interval === '1d' && !opts.isReplayActive) ? getNseIntradayElapsedFraction() : { isLive: false, dateStr: '' };
        const yrLookback = interval === '1wk' ? 52 : (interval === '1mo' ? 12 : 252);
        const ppLookback = cfg.ppLookback;
        const vduLookback = Math.min(10, Math.max(5, ppLookback));
        let maxVolEver = 0;
        let recentPpCount = 0;
        const recentWindowStart = Math.max(0, n - 10);

        for (let i = 0; i < n; i++) {
            const c = candles[i];
            const tVal = c.time !== undefined ? c.time : c.date;
            const v = vols[i];
            const isUp = upFlags[i];
            const maV = volMaArr[i] || 0;
            const rvol = maV > 0 ? v / maV : null;

            let isHve = false;
            let isHv1 = false;
            let isPp = false;
            let isVdu = false;
            let isLowestQ = false;
            let isLowestY = false;
            let isAboveMaUp = false;
            let isAboveMaDown = false;
            const tags = [];

            if (isSimple && v > 0) {
                // 1. Extremes: Highest Volume Ever (HVE) & Highest Volume 1-Year (HV1)
                if (cfg.showExtremes && !isIntra) {
                    if (i >= 20 && v > maxVolEver && (maV <= 0 || v >= maV * 1.4)) {
                        isHve = true;
                    } else if (i >= Math.min(60, yrLookback)) {
                        const startYr = Math.max(0, i - yrLookback);
                        let max1y = 0;
                        for (let j = startYr; j < i; j++) {
                            if (vols[j] > max1y) max1y = vols[j];
                        }
                        if (v > max1y && (maV <= 0 || v >= maV * 1.3)) {
                            isHv1 = true;
                        }
                    }
                }

                // 2. Pocket Pivot (Blue): Up session with volume > max down-session volume in prior ppLookback bars
                if (cfg.showPocketPivots && isUp && i >= 1) {
                    const startPp = Math.max(0, i - ppLookback);
                    let maxDownVol = 0;
                    let downCount = 0;
                    for (let j = startPp; j < i; j++) {
                        if (!upFlags[j]) {
                            downCount++;
                            if (vols[j] > maxDownVol) maxDownVol = vols[j];
                        }
                    }
                    if (downCount > 0 && maxDownVol > 0 && v > maxDownVol) {
                        isPp = true;
                        if (i >= recentWindowStart) recentPpCount++;
                    }
                }

                // 3. Above-Average Volume vs Volume SMA
                if (maV > 0 && v > maV) {
                    if (isUp) isAboveMaUp = true;
                    else isAboveMaDown = true;
                }

                // 4. Volume Dry-Up (Orange): Lowest volume over recent consolidation window & well below SMA
                if (cfg.showDryUp && maV > 0 && v < maV * 0.65 && i >= 5) {
                    const startVdu = Math.max(0, i - vduLookback);
                    let minVolWin = Infinity;
                    let avgRange = 0;
                    let cnt = 0;
                    for (let j = startVdu; j < i; j++) {
                        if (vols[j] > 0 && vols[j] < minVolWin) minVolWin = vols[j];
                        avgRange += rangesPct[j];
                        cnt++;
                    }
                    avgRange = cnt > 0 ? avgRange / cnt : rangesPct[i];
                    const isLowest = v <= minVolWin;
                    const isUltraDry = v < maV * 0.45 && rangesPct[i] <= avgRange * 1.15;
                    if ((isLowest && rangesPct[i] <= avgRange * 1.35) || isUltraDry) {
                        isVdu = true;
                    }
                }

                // 5. Lowest Volume of Quarter (Q, 63D) & Year (Y, 252D) — strictly Daily (1D), volume > 0,
                //    suppressed on live incomplete intraday bar; Y takes precedence over Q.
                if (interval === '1d' && v > 0) {
                    const isLiveIncomplete = sessionInfo.isLive && candleTimeToIstDateStr(tVal) === sessionInfo.dateStr;
                    if (!isLiveIncomplete) {
                        if (i >= 126) {
                            const startY = Math.max(0, i - 251);
                            let minY = Infinity;
                            let posCntY = 0;
                            for (let j = startY; j < i; j++) {
                                if (vols[j] > 0) {
                                    posCntY++;
                                    if (vols[j] < minY) minY = vols[j];
                                }
                            }
                            if (posCntY >= 126 && v <= minY) isLowestY = true;
                        }
                        if (!isLowestY && i >= 30) {
                            const startQ = Math.max(0, i - 62);
                            let minQ = Infinity;
                            let posCntQ = 0;
                            for (let j = startQ; j < i; j++) {
                                if (vols[j] > 0) {
                                    posCntQ++;
                                    if (vols[j] < minQ) minQ = vols[j];
                                }
                            }
                            if (posCntQ >= 30 && v <= minQ) isLowestQ = true;
                        }
                    }
                }
            }

            if (isHve) tags.push('HVE');
            else if (isHv1) tags.push('HV1');
            if (isPp) tags.push('PP');
            if (isLowestY) tags.push('Y');
            else if (isLowestQ) tags.push('Q');
            if (isVdu) tags.push('VDU');

            // Color & category precedence:
            // Standard mode: classic green/red
            // Simple PP mode: HVE > HV1 > PP (Blue) > Above-MA Up (Green) / Down (Red) > VDU (Orange) > Noise (Grey)
            let barColor;
            let category;
            let label;

            if (!isSimple) {
                const candleUp = closes[i] >= opens[i];
                barColor = candleUp ? palette.stdUp : palette.stdDown;
                category = candleUp ? 'std_up' : 'std_down';
                label = candleUp ? 'Up Volume' : 'Down Volume';
            } else if (isHve) {
                barColor = palette.hve;
                category = 'hve';
                label = isPp ? 'HVE · Pocket Pivot' : 'Highest Vol Ever';
            } else if (isHv1) {
                barColor = palette.hv1;
                category = 'hv1';
                label = isPp ? 'HV1 · Pocket Pivot' : '1Y High Volume';
            } else if (isPp) {
                barColor = palette.pp;
                category = 'pp';
                label = 'Pocket Pivot';
            } else if (isAboveMaUp) {
                barColor = palette.upAboveMa;
                category = 'above_up';
                label = 'Above Avg Up';
            } else if (isAboveMaDown) {
                barColor = palette.downAboveMa;
                category = 'above_down';
                label = 'Above Avg Down';
            } else if (isVdu) {
                barColor = palette.vdu;
                category = 'vdu';
                label = 'Volume Dry-Up';
            } else {
                barColor = palette.noise;
                category = 'noise';
                label = 'Below Avg';
            }

            if (v > maxVolEver) maxVolEver = v;

            bars.push({ time: tVal, value: v, color: barColor });
            sigMap.set(String(tVal), {
                category,
                label,
                tags,
                vol: v,
                volMa: maV > 0 ? Math.round(maV) : null,
                rvol: rvol != null ? +rvol.toFixed(2) : null,
                isUp,
                isPp,
                isPocketPivot: isPp,
                isVdu,
                isLowestQ,
                isLowestY,
                lowestPeriod: isLowestY ? 'Y' : (isLowestQ ? 'Q' : null),
                isHve,
                isHv1,
                isAboveMaUp,
                isAboveMaDown,
                swatchColor: barColor,
                maLabel: displayMaLabel,
                projectedVol: null,
                projectedRvol: null
            });
        }

        // Rolling Up/Down Volume Ratio over last effMaLen bars
        let upVolSum = 0;
        let downVolSum = 0;
        const udStart = Math.max(0, n - effMaLen);
        for (let i = udStart; i < n; i++) {
            if (upFlags[i]) upVolSum += vols[i];
            else downVolSum += vols[i];
        }
        let udRatio = null;
        if (downVolSum > 0) {
            udRatio = +(upVolSum / downVolSum).toFixed(2);
        } else if (upVolSum > 0) {
            udRatio = 9.99;
        }

        // Intraday Projected Volume ("Ghost Bar") during live NSE cash session on Daily view
        let projected = null;
        if (isSimple && interval === '1d' && !opts.isReplayActive && n > 0) {
            const session = getNseIntradayElapsedFraction();
            const last = candles[n - 1];
            const lastTime = last.time !== undefined ? last.time : last.date;
            const lastDateStr = candleTimeToIstDateStr(lastTime);
            const lastVol = vols[n - 1];
            if (session.isLive && lastDateStr === session.dateStr && lastVol > 0) {
                const projVol = Math.round(lastVol / session.elapsedFrac);
                const maV = volMaArr[n - 1] || 0;
                const projRvol = maV > 0 ? +(projVol / maV).toFixed(2) : null;
                if (projVol > lastVol * 1.03) {
                    projected = {
                        time: lastTime,
                        actualVol: lastVol,
                        projectedVol: projVol,
                        projectedRvol: projRvol,
                        elapsedPct: Math.round(session.elapsedFrac * 100),
                        isUp: upFlags[n - 1]
                    };
                    const lastSig = sigMap.get(String(lastTime));
                    if (lastSig) {
                        lastSig.projectedVol = projVol;
                        lastSig.projectedRvol = projRvol;
                    }
                }
            }
        }

        const lastTimeKey = String(candles[n - 1].time !== undefined ? candles[n - 1].time : candles[n - 1].date);
        const latestSig = sigMap.get(lastTimeKey);

        const summary = {
            mode: cfg.mode,
            maLength: effMaLen,
            ppLookback: cfg.ppLookback,
            maLabel: displayMaLabel,
            latestVol: vols[n - 1] || 0,
            volMa: latestSig ? latestSig.volMa : null,
            rvol: latestSig ? latestSig.rvol : null,
            udRatio,
            upVolSum,
            downVolSum,
            recentPpCount,
            latestCategory: latestSig ? latestSig.category : 'noise',
            latestLabel: latestSig ? latestSig.label : 'Below Avg',
            latestColor: latestSig ? latestSig.swatchColor : palette.noise,
            latestTags: latestSig ? latestSig.tags : [],
            projectedVol: projected ? projected.projectedVol : null,
            projectedRvol: projected ? projected.projectedRvol : null,
            shortHistory: effectiveHistoryShort
        };

        return {
            bars,
            maPoints,
            sigMap,
            projected,
            maLabel: displayMaLabel,
            summary,
            palette,
            settings: cfg
        };
    }

    /**
     * Render clean, unboxed tabular Volume Stats HUD HTML.
     * Supports both full HUD (Main Charts) and compact 1-line strip (Inspector / Modals).
     */
    function renderHudHtml(summary, barSig, opts) {
        const cfg = opts && opts.settings ? opts.settings : currentSettings;
        if (!summary || !cfg.showStatsHud) return '';
        const compact = !!(opts && opts.compact);
        const active = barSig || null;

        const volVal = active ? active.vol : summary.latestVol;
        const volMa = active ? active.volMa : summary.volMa;
        const rvol = active ? active.rvol : summary.rvol;
        const label = active ? active.label : summary.latestLabel;
        const color = active ? active.swatchColor : summary.latestColor;
        const category = active ? active.category : summary.latestCategory;
        const maLbl = active && active.maLabel ? active.maLabel : summary.maLabel;
        const isHover = !!active;

        const udStr = summary.udRatio != null ? `${summary.udRatio.toFixed(2)}x` : '—';
        const udCls = summary.udRatio != null
            ? (summary.udRatio >= 1.25 ? 'is-bull' : (summary.udRatio <= 0.85 ? 'is-bear' : ''))
            : '';
        const rvolStr = rvol != null ? `${rvol.toFixed(2)}x` : '—';
        const rvolCls = rvol != null ? (rvol >= 1.5 ? 'is-bull' : (rvol < 0.65 ? 'is-muted' : '')) : '';

        const ppHtml = (!compact && summary.mode === 'simple_pp' && summary.recentPpCount > 0)
            ? `<span class="svpp-sep" aria-hidden="true">·</span><span class="svpp-item" title="Pocket Pivots in last 10 sessions"><span class="svpp-k">PP 10D</span><span class="svpp-v is-pp">${summary.recentPpCount}</span></span>`
            : '';

        const projHtml = (!compact && !isHover && summary.projectedVol && summary.projectedVol > volVal)
            ? `<span class="svpp-sep" aria-hidden="true">·</span><span class="svpp-item" title="Projected full-day NSE run-rate volume"><span class="svpp-k">Proj</span><span class="svpp-v is-pp">${formatVolume(summary.projectedVol)}${summary.projectedRvol != null ? ` (${summary.projectedRvol.toFixed(1)}x)` : ''}</span></span>`
            : '';

        const modeHint = summary.mode === 'standard' ? 'Std Vol' : label;

        return `
            <span class="svpp-sig svpp-cat-${escapeHtml(category)}">
                <span class="svpp-swatch" style="background:${escapeHtml(color)};" aria-hidden="true"></span>
                <span class="svpp-sig-text">${escapeHtml(modeHint)}</span>
            </span>
            <span class="svpp-sep" aria-hidden="true">·</span>
            <span class="svpp-item"><span class="svpp-k">Vol</span><span class="svpp-v">${formatVolume(volVal)}</span></span>
            <span class="svpp-sep" aria-hidden="true">·</span>
            <span class="svpp-item"><span class="svpp-k">${escapeHtml(maLbl)}</span><span class="svpp-v">${volMa != null ? formatVolume(volMa) : '—'}</span></span>
            <span class="svpp-sep" aria-hidden="true">·</span>
            <span class="svpp-item"><span class="svpp-k">RVOL</span><span class="svpp-v ${rvolCls}">${rvolStr}</span></span>
            <span class="svpp-sep" aria-hidden="true">·</span>
            <span class="svpp-item" title="${summary.maLength}-bar Up-Volume / Down-Volume Accumulation Ratio"><span class="svpp-k">U/D</span><span class="svpp-v ${udCls}">${udStr}</span></span>
            ${ppHtml}
            ${projHtml}
        `;
    }

    function onChange(handler) {
        if (typeof handler !== 'function') return function noop() {};
        const onSettings = (e) => handler(e && e.detail ? e.detail : getSettings(), 'settings');
        const onTheme = () => handler(getSettings(), 'theme');
        global.addEventListener(SETTINGS_EVENT, onSettings);
        global.document && global.document.addEventListener('astryx:theme-changed', onTheme);
        return function unsubscribe() {
            global.removeEventListener(SETTINGS_EVENT, onSettings);
            global.document && global.document.removeEventListener('astryx:theme-changed', onTheme);
        };
    }

    function attachLightweightChart(chartInst, hostEl, candlesArr, opts) {
        const cfgOpts = opts || {};
        const lc = global.LightweightCharts;
        if (!chartInst || !lc) return null;
        const scaleId = cfgOpts.priceScaleId || 'svpp_vol';
        const interval = cfgOpts.interval || '1d';
        const topMargin = cfgOpts.topMargin != null ? cfgOpts.topMargin : 0.78;
        const addSeries = (type, seriesOpts) => {
            if (lc[type + 'Series'] && typeof chartInst.addSeries === 'function') {
                return chartInst.addSeries(lc[type + 'Series'], seriesOpts);
            }
            const legacy = 'add' + type + 'Series';
            return typeof chartInst[legacy] === 'function' ? chartInst[legacy](seriesOpts) : null;
        };

        const volSeries = addSeries('Histogram', {
            color: '#26a69a',
            priceFormat: { type: 'volume' },
            priceScaleId: scaleId,
            lastValueVisible: false,
            priceLineVisible: false
        });
        if (!volSeries) return null;
        try {
            chartInst.priceScale(scaleId).applyOptions({ scaleMargins: { top: topMargin, bottom: 0 } });
        } catch (_) {}

        const maSeries = addSeries('Line', {
            color: getPalette().maLine,
            lineWidth: 1.25,
            priceScaleId: scaleId,
            lastValueVisible: false,
            priceLineVisible: false,
            crosshairMarkerVisible: false
        });

        let hudEl = null;
        if (hostEl) {
            try {
                if (global.getComputedStyle(hostEl).position === 'static') hostEl.style.position = 'relative';
            } catch (_) {}
            hudEl = global.document.createElement('div');
            hudEl.className = 'svpp-hud svpp-hud-compact hidden';
            hostEl.appendChild(hudEl);
        }

        let latestProf = null;
        function paint(hoverKey) {
            latestProf = computeProfile(candlesArr, { interval });
            volSeries.setData(latestProf.bars);
            if (maSeries) {
                maSeries.applyOptions({
                    color: latestProf.settings.mode === 'simple_pp' ? latestProf.palette.maLine : latestProf.palette.maLineStd
                });
                maSeries.setData(latestProf.maPoints);
            }
            if (hudEl) {
                const sig = hoverKey ? latestProf.sigMap.get(String(hoverKey)) : null;
                const html = renderHudHtml(latestProf.summary, sig, { compact: true, settings: latestProf.settings });
                if (html) {
                    hudEl.innerHTML = html;
                    hudEl.classList.remove('hidden');
                } else {
                    hudEl.classList.add('hidden');
                    hudEl.innerHTML = '';
                }
            }
        }

        paint(null);
        if (typeof chartInst.subscribeCrosshairMove === 'function' && hudEl) {
            chartInst.subscribeCrosshairMove((param) => {
                if (!latestProf) return;
                const cfg = getSettings();
                if (!cfg.showStatsHud) return;
                const sig = param && param.time != null ? latestProf.sigMap.get(String(param.time)) : null;
                const html = renderHudHtml(latestProf.summary, sig, { compact: true, settings: cfg });
                if (html) {
                    hudEl.innerHTML = html;
                    hudEl.classList.remove('hidden');
                }
            });
        }

        const unsub = onChange(() => {
            if (hostEl && !hostEl.isConnected) {
                unsub();
                return;
            }
            try { paint(null); } catch (_) { unsub(); }
        });
        return { volSeries, maSeries, hudEl, unsub };
    }

    global.MomentumSimpleVolume = {
        STORAGE_KEY,
        SETTINGS_EVENT,
        DEFAULT_SETTINGS,
        getSettings,
        updateSettings,
        resetSettings,
        isLightTheme,
        getPalette,
        formatVolume,
        getNseIntradayElapsedFraction,
        computeProfile,
        renderHudHtml,
        attachLightweightChart,
        onChange
    };
    global.__msAttachSimpleVolume = attachLightweightChart;
})(window);
