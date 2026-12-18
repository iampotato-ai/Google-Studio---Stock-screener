/**
 * FibRetracement Tool: Institutional Fibonacci Retracement & Extension
 * Supports custom Fib ratios, fillOpacity band shading, extendLeft/extendRight,
 * hover halo, and dual-theme contrast pills on ratio labels.
 */
(function (global) {
    'use strict';

    global.ChartDrawings = global.ChartDrawings || {};
    global.ChartDrawings.Tools = global.ChartDrawings.Tools || {};

    const Coordinates = global.ChartDrawings.Coordinates;

    const FIB_LEVELS = [
        { ratio: 0,     label: '0',     color: '#94a3b8' },
        { ratio: 0.236, label: '0.236', color: '#ef4444' },
        { ratio: 0.382, label: '0.382', color: '#f59e0b' },
        { ratio: 0.5,   label: '0.5',   color: '#10b981' },
        { ratio: 0.618, label: '0.618', color: '#06b6d4' },
        { ratio: 0.786, label: '0.786', color: '#3b82f6' },
        { ratio: 1,     label: '1',     color: '#94a3b8' },
        { ratio: 1.618, label: '1.618', color: '#8b5cf6' }
    ];

    const RATIO_PALETTE = ['#94a3b8', '#ef4444', '#f59e0b', '#10b981', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899'];

    function resolveLevels(drawing) {
        const custom = drawing?.style?.customLevels;
        if (Array.isArray(custom) && custom.length >= 2) {
            return custom
                .map((r, idx) => {
                    const num = Number(r);
                    if (!isFinite(num)) return null;
                    const preset = FIB_LEVELS.find(lv => Math.abs(lv.ratio - num) < 0.0005);
                    return {
                        ratio: num,
                        label: preset ? preset.label : String(num),
                        color: preset ? preset.color : RATIO_PALETTE[idx % RATIO_PALETTE.length]
                    };
                })
                .filter(Boolean)
                .sort((a, b) => a.ratio - b.ratio);
        }
        return FIB_LEVELS;
    }

    const FibRetracement = {
        type: 'fibRetracement',
        name: 'Fib Retracement',
        minPoints: 2,
        DEFAULT_RATIOS: FIB_LEVELS.map(lv => lv.ratio),

        createDefault(p1, p2) {
            return {
                type: 'fibRetracement',
                points: [p1, p2],
                style: {
                    color: '#3b82f6',
                    fillOpacity: 0.07,
                    lineWidth: 1,
                    lineStyle: 'solid',
                    extendLeft: false,
                    extendRight: false,
                    customLevels: null
                }
            };
        },

        render(ctx, drawing, chart, series, isSelected, previewPoint = null, mediaSize = null, layer = 'all', isHovered = false) {
            const p1Data = drawing.points[0];
            const p2Data = previewPoint || drawing.points[1];
            if (!p1Data || !p2Data) return;

            const p1 = Coordinates.chartPointToCoordinate(chart, series, p1Data);
            const p2 = Coordinates.chartPointToCoordinate(chart, series, p2Data);
            if (!p1 || !p2) return;

            const maxW = (mediaSize && mediaSize.width) ? mediaSize.width : 1400;
            const leftX = drawing.style?.extendLeft ? 0 : Math.min(p1.x, p2.x);
            const rightX = drawing.style?.extendRight ? (maxW - 64) : Math.max(p1.x, p2.x, leftX + 60);

            const price1 = Number(p1Data.price);
            const price2 = Number(p2Data.price);
            const priceDelta = price1 - price2;
            const levels = resolveLevels(drawing);
            const fillOpacity = (typeof drawing.style?.fillOpacity === 'number' && isFinite(drawing.style.fillOpacity))
                ? drawing.style.fillOpacity
                : 0.07;
            const pal = Coordinates.getThemePalette();

            const levelCoords = levels.map(lv => {
                const lvPrice = price2 + priceDelta * lv.ratio;
                const y = Coordinates.priceToY(series, lvPrice);
                return { ...lv, price: lvPrice, y };
            }).filter(lv => lv.y !== null && isFinite(lv.y));

            const drawBg = layer === 'all' || layer === 'background';
            const drawFg = layer === 'all' || layer === 'foreground';

            ctx.save();

            if (drawBg && fillOpacity > 0) {
                ctx.setLineDash([]);
                for (let i = 0; i < levelCoords.length - 1; i++) {
                    const a = levelCoords[i];
                    const b = levelCoords[i + 1];
                    const top = Math.min(a.y, b.y);
                    const h = Math.abs(b.y - a.y);
                    if (h < 0.5) continue;
                    ctx.fillStyle = Coordinates.toRgba(b.color, fillOpacity);
                    ctx.fillRect(leftX, top, Math.max(1, rightX - leftX), h);
                }
            }

            if (drawFg) {
                // 1. Diagonal anchor guide
                ctx.beginPath();
                ctx.strokeStyle = isHovered ? Coordinates.toRgba(drawing.style?.color || '#3b82f6', 0.85) : 'rgba(148, 163, 184, 0.55)';
                ctx.lineWidth = isHovered ? 1.75 : 1;
                ctx.setLineDash([4, 4]);
                ctx.moveTo(p1.x, p1.y);
                ctx.lineTo(p2.x, p2.y);
                ctx.stroke();

                // 2. Horizontal lines + tabular labels
                const lineWidth = drawing.style?.lineWidth || 1;
                const lineStyle = drawing.style?.lineStyle || 'solid';
                ctx.font = '600 10px "IBM Plex Mono", ui-monospace, monospace';
                ctx.textBaseline = 'bottom';

                for (let i = 0; i < levelCoords.length; i++) {
                    const lv = levelCoords[i];
                    if (isHovered || isSelected) {
                        ctx.beginPath();
                        ctx.strokeStyle = Coordinates.toRgba(lv.color, 0.16);
                        ctx.lineWidth = lineWidth + 4;
                        ctx.setLineDash([]);
                        ctx.moveTo(leftX, lv.y);
                        ctx.lineTo(rightX, lv.y);
                        ctx.stroke();
                    }

                    ctx.beginPath();
                    ctx.strokeStyle = lv.color;
                    ctx.lineWidth = (lv.ratio === 0.5 || lv.ratio === 0.618) ? Math.max(1.5, lineWidth) : lineWidth;
                    if (lineStyle === 'dashed') ctx.setLineDash([6, 4]);
                    else if (lineStyle === 'dotted') ctx.setLineDash([2, 3]);
                    else ctx.setLineDash([]);

                    ctx.moveTo(leftX, lv.y);
                    ctx.lineTo(rightX, lv.y);
                    ctx.stroke();

                    const lbl = `${lv.label} (₹${lv.price.toFixed(2)})`;
                    ctx.setLineDash([]);
                    const lw = ctx.measureText(lbl).width + 8;
                    const lx = Math.max(4, leftX + 4);
                    if (pal.isLight) {
                        ctx.fillStyle = pal.badgeBg;
                        ctx.fillRect(lx - 2, lv.y - 14, lw, 13);
                    }
                    ctx.fillStyle = pal.isLight && lv.color === '#94a3b8' ? '#475569' : lv.color;
                    ctx.textAlign = 'left';
                    ctx.fillText(lbl, lx + 2, lv.y - 2);
                }

                // 3. Selection handles
                if (isSelected) {
                    const hCol = drawing.style?.color || '#3b82f6';
                    [p1, p2].forEach(pt => {
                        if (isHovered) {
                            ctx.beginPath();
                            ctx.arc(pt.x, pt.y, 8.5, 0, Math.PI * 2);
                            ctx.fillStyle = Coordinates.toRgba(hCol, 0.22);
                            ctx.fill();
                        }
                        ctx.beginPath();
                        ctx.arc(pt.x, pt.y, 5, 0, Math.PI * 2);
                        ctx.fillStyle = pal.handleFill;
                        ctx.fill();
                        ctx.strokeStyle = hCol;
                        ctx.lineWidth = 2;
                        ctx.stroke();
                    });
                }
            }

            ctx.restore();
        },

        hitTest(drawing, chart, series, x, y) {
            if (!drawing.points || drawing.points.length < 2) return null;
            const p1 = Coordinates.chartPointToCoordinate(chart, series, drawing.points[0]);
            const p2 = Coordinates.chartPointToCoordinate(chart, series, drawing.points[1]);
            if (!p1 || !p2) return null;

            const handleRadius = 10;
            if (Math.hypot(x - p1.x, y - p1.y) <= handleRadius) {
                return { type: 'handle', index: 0, cursor: 'crosshair' };
            }
            if (Math.hypot(x - p2.x, y - p2.y) <= handleRadius) {
                return { type: 'handle', index: 1, cursor: 'crosshair' };
            }

            const leftX = drawing.style?.extendLeft ? 0 : (Math.min(p1.x, p2.x) - 6);
            const rightX = drawing.style?.extendRight ? 3000 : (Math.max(p1.x, p2.x, leftX + 60) + 6);
            if (x < leftX || x > rightX) return null;

            const price1 = Number(drawing.points[0].price);
            const price2 = Number(drawing.points[1].price);
            const priceDelta = price1 - price2;
            const levels = resolveLevels(drawing);

            for (let i = 0; i < levels.length; i++) {
                const lvPrice = price2 + priceDelta * levels[i].ratio;
                const ly = Coordinates.priceToY(series, lvPrice);
                if (ly !== null && Math.abs(y - ly) <= 6) {
                    return { type: 'body', cursor: 'move' };
                }
            }

            const dx = p2.x - p1.x;
            const dy = p2.y - p1.y;
            const lenSq = dx * dx + dy * dy;
            if (lenSq > 0) {
                const t = Math.max(0, Math.min(1, ((x - p1.x) * dx + (y - p1.y) * dy) / lenSq));
                const projX = p1.x + t * dx;
                const projY = p1.y + t * dy;
                if (Math.hypot(x - projX, y - projY) <= 7) {
                    return { type: 'body', cursor: 'move' };
                }
            }
            return null;
        }
    };

    global.ChartDrawings.Tools.FibRetracement = FibRetracement;
})(typeof window !== 'undefined' ? window : globalThis);
