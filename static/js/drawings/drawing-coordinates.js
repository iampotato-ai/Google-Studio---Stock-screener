/**
 * DrawingCoordinates: Adapter between chart coordinates (time, price)
 * and screen/canvas pixels (x, y) using Lightweight Charts APIs.
 * Includes cross-timeframe timestamp resolution, theme-aware canvas palettes,
 * Shift-angle snapping, and color conversion helpers.
 */
(function (global) {
    'use strict';

    global.ChartDrawings = global.ChartDrawings || {};

    let _candlesProvider = null;

    function toEpochSeconds(t) {
        if (typeof t === 'number' && isFinite(t)) return t;
        if (typeof t === 'string') {
            const m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
            if (m) {
                return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 9, 15, 0) / 1000);
            }
            const parsed = Date.parse(t);
            return isFinite(parsed) ? Math.floor(parsed / 1000) : null;
        }
        if (t && typeof t === 'object' && t.year != null) {
            return Math.floor(Date.UTC(Number(t.year), Number(t.month) - 1, Number(t.day), 9, 15, 0) / 1000);
        }
        return null;
    }

    function toDayKey(t) {
        if (typeof t === 'string') {
            const m = t.match(/^(\d{4}-\d{2}-\d{2})/);
            if (m) return m[1];
        }
        if (typeof t === 'number' && isFinite(t)) {
            const d = new Date(t * 1000 + 19800000);
            const y = d.getUTCFullYear();
            const m = String(d.getUTCMonth() + 1).padStart(2, '0');
            const day = String(d.getUTCDate()).padStart(2, '0');
            return `${y}-${m}-${day}`;
        }
        if (t && typeof t === 'object' && t.year != null) {
            return `${t.year}-${String(t.month).padStart(2, '0')}-${String(t.day).padStart(2, '0')}`;
        }
        return null;
    }

    const Coordinates = {
        setCandlesProvider(fn) {
            _candlesProvider = typeof fn === 'function' ? fn : null;
        },

        getCandles() {
            return typeof _candlesProvider === 'function' ? (_candlesProvider() || []) : [];
        },

        isLightTheme() {
            if (typeof document === 'undefined') return false;
            const b = document.body;
            const h = document.documentElement;
            return (b && (b.getAttribute('data-theme') === 'light' || b.getAttribute('data-astryx-theme') === 'daylight'))
                || (h && h.getAttribute('data-theme') === 'light');
        },

        getThemePalette() {
            const light = this.isLightTheme();
            return {
                isLight: light,
                handleFill: light ? '#ffffff' : '#0f172a',
                handleGlow: light ? 'rgba(37, 99, 235, 0.20)' : 'rgba(56, 189, 248, 0.26)',
                badgeBg: light ? 'rgba(255, 255, 255, 0.96)' : 'rgba(10, 15, 29, 0.94)',
                badgeBorder: light ? 'rgba(15, 23, 42, 0.16)' : 'rgba(148, 163, 184, 0.34)',
                textPrimary: light ? '#0f172a' : '#f8fafc',
                textMuted: light ? '#475569' : '#94a3b8',
                entryDivider: light ? '#334155' : '#e2e8f0',
                targetText: light ? '#042f1c' : '#04130d',
                hudBg: light ? 'rgba(255, 255, 255, 0.95)' : 'rgba(9, 13, 22, 0.92)',
                hudBorder: light ? 'rgba(15, 23, 42, 0.18)' : 'rgba(148, 163, 184, 0.28)',
                hudText: light ? '#0f172a' : '#f1f5f9'
            };
        },

        toRgba(color, alpha = 0.16) {
            const a = Math.max(0, Math.min(1, Number(alpha)));
            if (!color || typeof color !== 'string') return `rgba(59, 130, 246, ${a})`;
            const c = color.trim();
            if (c.startsWith('rgba(') || c.startsWith('rgb(')) {
                const nums = c.match(/[\d.]+/g);
                if (nums && nums.length >= 3) {
                    return `rgba(${nums[0]}, ${nums[1]}, ${nums[2]}, ${a})`;
                }
            }
            if (c.startsWith('#')) {
                let h = c.slice(1);
                if (h.length === 3) h = h.split('').map(x => x + x).join('');
                if (h.length >= 6) {
                    const num = parseInt(h.slice(0, 6), 16);
                    if (!isNaN(num)) {
                        return `rgba(${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255}, ${a})`;
                    }
                }
            }
            return `rgba(59, 130, 246, ${a})`;
        },

        resolveTimeToX(chart, time) {
            if (!chart || time == null) return null;
            try {
                const timeScale = chart.timeScale();
                if (!timeScale) return null;

                let x = timeScale.timeToCoordinate(time);
                if (x !== null && !isNaN(x)) return x;

                // Cross-timeframe fallback: align daily string <-> intraday epoch via active candles
                const candles = this.getCandles();
                if (!candles.length) return null;

                const targetDay = toDayKey(time);
                const targetEpoch = toEpochSeconds(time);

                // First check exact day match (handles daily <-> intraday seamlessly)
                if (targetDay) {
                    for (let i = 0; i < candles.length; i++) {
                        if (toDayKey(candles[i].time) === targetDay) {
                            x = timeScale.timeToCoordinate(candles[i].time);
                            if (x !== null && !isNaN(x)) return x;
                        }
                    }
                }

                // Nearest timestamp fallback by epoch distance
                if (targetEpoch !== null) {
                    let bestTime = null;
                    let bestDiff = Infinity;
                    for (let i = 0; i < candles.length; i++) {
                        const ce = toEpochSeconds(candles[i].time);
                        if (ce === null) continue;
                        const d = Math.abs(ce - targetEpoch);
                        if (d < bestDiff) {
                            bestDiff = d;
                            bestTime = candles[i].time;
                        }
                    }
                    if (bestTime !== null) {
                        x = timeScale.timeToCoordinate(bestTime);
                        if (x !== null && !isNaN(x)) return x;
                    }
                }
                return null;
            } catch (_) {
                return null;
            }
        },

        /**
         * Convert a logical chart point { time, price } to canvas pixel coordinates { x, y }
         */
        chartPointToCoordinate(chart, series, point) {
            if (!chart || !series || !point) return null;
            try {
                const x = this.resolveTimeToX(chart, point.time);
                const y = typeof series.priceToCoordinate === 'function'
                    ? series.priceToCoordinate(point.price)
                    : null;

                if (x === null || y === null || isNaN(x) || isNaN(y)) {
                    return null;
                }

                return { x, y };
            } catch (e) {
                return null;
            }
        },

        /**
         * Convert canvas pixel coordinates { x, y } to logical chart coordinates { time, price }
         */
        coordinateToChartPoint(chart, series, x, y) {
            if (!chart || !series) return null;
            try {
                const timeScale = chart.timeScale();
                if (!timeScale) return null;

                let time = timeScale.coordinateToTime(x);
                const price = typeof series.coordinateToPrice === 'function'
                    ? series.coordinateToPrice(y)
                    : null;

                if (price === null || isNaN(price)) return null;

                // If user clicked in future whitespace beyond last bar, extrapolate time via logical index
                if (time === null && typeof timeScale.coordinateToLogical === 'function') {
                    const candles = this.getCandles();
                    const logical = timeScale.coordinateToLogical(x);
                    if (logical !== null && isFinite(logical) && candles.length >= 2) {
                        const clampedIdx = Math.max(0, Math.min(candles.length - 1, Math.round(logical)));
                        const baseCandle = candles[clampedIdx];
                        if (baseCandle) {
                            const deltaBars = Math.round(logical) - clampedIdx;
                            if (deltaBars === 0) {
                                time = baseCandle.time;
                            } else if (typeof baseCandle.time === 'number') {
                                const step = Math.max(60, Math.abs(Number(candles[candles.length - 1].time) - Number(candles[candles.length - 2].time)) || 300);
                                time = Math.round(baseCandle.time + deltaBars * step);
                            } else if (typeof baseCandle.time === 'string') {
                                const d = new Date(baseCandle.time + 'T00:00:00Z');
                                if (!isNaN(d.getTime())) {
                                    d.setUTCDate(d.getUTCDate() + deltaBars);
                                    time = d.toISOString().slice(0, 10);
                                }
                            }
                        }
                    }
                }

                if (time === null) return null;

                return {
                    time,
                    price: +price.toFixed(2)
                };
            } catch (e) {
                return null;
            }
        },

        /**
         * Shift-key angle snap (0°, 45°, 90°) for two-point tools
         */
        applyAngleSnap(chart, series, p1Data, pointerX, pointerY, rawChartPoint) {
            if (!chart || !series || !p1Data || !rawChartPoint) return rawChartPoint;
            const p1 = this.chartPointToCoordinate(chart, series, p1Data);
            if (!p1) return rawChartPoint;

            const dx = pointerX - p1.x;
            const dy = pointerY - p1.y;
            const dist = Math.hypot(dx, dy);
            if (dist < 4) return rawChartPoint;

            const angle = Math.atan2(dy, dx);
            const snapRad = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
            const snX = p1.x + Math.cos(snapRad) * dist;
            const snY = p1.y + Math.sin(snapRad) * dist;

            // Pure horizontal lock preserves exact p1 price; pure vertical preserves exact p1 time
            const snappedDeg = Math.abs(Math.round((snapRad * 180) / Math.PI)) % 180;
            if (snappedDeg === 0) {
                return { time: rawChartPoint.time, price: +Number(p1Data.price).toFixed(2) };
            }
            if (snappedDeg === 90) {
                const snPrice = this.yToPrice(series, pointerY);
                return { time: p1Data.time, price: snPrice !== null ? snPrice : rawChartPoint.price };
            }
            const pt = this.coordinateToChartPoint(chart, series, snX, snY);
            return pt || rawChartPoint;
        },

        formatTimeLabel(time) {
            if (time == null) return '';
            const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
            if (typeof time === 'number' && isFinite(time)) {
                const d = new Date(time * 1000 + 19800000);
                const dd = String(d.getUTCDate()).padStart(2, '0');
                const mon = MONTHS[d.getUTCMonth()] || '';
                const hh = String(d.getUTCHours()).padStart(2, '0');
                const mm = String(d.getUTCMinutes()).padStart(2, '0');
                return `${dd} ${mon} ${hh}:${mm}`;
            }
            if (typeof time === 'string') {
                const m = time.match(/^(\d{4})-(\d{2})-(\d{2})/);
                if (m) {
                    return `${m[3]} ${MONTHS[(Number(m[2]) - 1) % 12] || ''} '${m[1].slice(-2)}`;
                }
            }
            return String(time);
        },

        timeToX(chart, time) {
            return this.resolveTimeToX(chart, time);
        },

        xToTime(chart, x) {
            if (!chart) return null;
            try {
                return chart.timeScale().coordinateToTime(x);
            } catch (e) {
                return null;
            }
        },

        priceToY(series, price) {
            if (!series || typeof series.priceToCoordinate !== 'function') return null;
            try {
                return series.priceToCoordinate(price);
            } catch (e) {
                return null;
            }
        },

        yToPrice(series, y) {
            if (!series || typeof series.coordinateToPrice !== 'function') return null;
            try {
                const p = series.coordinateToPrice(y);
                return p !== null && !isNaN(p) ? +p.toFixed(2) : null;
            } catch (e) {
                return null;
            }
        }
    };

    global.ChartDrawings.Coordinates = Coordinates;
})(typeof window !== 'undefined' ? window : globalThis);
