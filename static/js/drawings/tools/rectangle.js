/**
 * Rectangle Tool: Two-point diagonal zone box (supply/demand, base consolidation)
 * Supports fillOpacity slider, inline label, hover halo, and dual-layer rendering.
 */
(function (global) {
    'use strict';

    global.ChartDrawings = global.ChartDrawings || {};
    global.ChartDrawings.Tools = global.ChartDrawings.Tools || {};

    const Coordinates = global.ChartDrawings.Coordinates;

    function estimateBarDelta(chart, x1, x2) {
        try {
            if (!chart || !chart.timeScale) return null;
            const ts = chart.timeScale();
            if (typeof ts.coordinateToLogical === 'function') {
                const l1 = ts.coordinateToLogical(x1);
                const l2 = ts.coordinateToLogical(x2);
                if (l1 !== null && l2 !== null && isFinite(l1) && isFinite(l2)) {
                    return Math.abs(Math.round(l2 - l1));
                }
            }
        } catch (_) {}
        return null;
    }

    const Rectangle = {
        type: 'rectangle',
        name: 'Rectangle',
        minPoints: 2,

        createDefault(p1, p2) {
            return {
                type: 'rectangle',
                points: [p1, p2],
                text: '',
                style: {
                    color: '#3b82f6',
                    fillColor: 'rgba(59, 130, 246, 0.14)',
                    fillOpacity: 0.14,
                    lineWidth: 1.5,
                    lineStyle: 'solid',
                    labelAlign: 'left',
                    fontSize: 11,
                    showBaseMetrics: true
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

            const left = Math.min(p1.x, p2.x);
            const top = Math.min(p1.y, p2.y);
            const width = Math.abs(p2.x - p1.x);
            const height = Math.abs(p2.y - p1.y);

            const color = drawing.style?.color || '#3b82f6';
            const fillOpacity = drawing.style?.fillOpacity;
            const fillStyle = (typeof fillOpacity === 'number' && isFinite(fillOpacity))
                ? Coordinates.toRgba(color, fillOpacity)
                : (drawing.style?.fillColor || Coordinates.toRgba(color, 0.14));
            const lineWidth = drawing.style?.lineWidth || 1.5;
            const pal = Coordinates.getThemePalette();

            const drawBg = layer === 'all' || layer === 'background';
            const drawFg = layer === 'all' || layer === 'foreground';

            ctx.save();

            if (drawBg) {
                ctx.fillStyle = fillStyle;
                ctx.fillRect(left, top, width, height);
            }

            if (drawFg) {
                if (isHovered || isSelected) {
                    ctx.strokeStyle = Coordinates.toRgba(color, isSelected ? 0.24 : 0.18);
                    ctx.lineWidth = lineWidth + 5;
                    ctx.setLineDash([]);
                    ctx.strokeRect(left, top, width, height);
                }

                ctx.strokeStyle = color;
                ctx.lineWidth = lineWidth;

                if (drawing.style?.lineStyle === 'dashed') {
                    ctx.setLineDash([6, 4]);
                } else if (drawing.style?.lineStyle === 'dotted') {
                    ctx.setLineDash([2, 3]);
                } else {
                    ctx.setLineDash([]);
                }

                ctx.strokeRect(left, top, width, height);

                // Build automatic Base Depth % & Bar Count label (for VCP / base consolidation screening)
                const showBase = drawing.style?.showBaseMetrics !== false;
                const hiPrice = Math.max(Number(p1Data.price) || 0, Number(p2Data.price) || 0);
                const loPrice = Math.min(Number(p1Data.price) || 0, Number(p2Data.price) || 0);
                let baseLabel = '';
                if (showBase && hiPrice > 0 && loPrice > 0 && width >= 36 && height >= 14) {
                    const depthPct = ((hiPrice - loPrice) / hiPrice) * 100;
                    const barDelta = estimateBarDelta(chart, p1.x, p2.x);
                    const barsCount = barDelta !== null && isFinite(barDelta) ? barDelta + 1 : null;
                    baseLabel = barsCount !== null
                        ? `Base: ${depthPct.toFixed(1)}% | ${barsCount}b`
                        : `Base: ${depthPct.toFixed(1)}%`;
                }

                const customLabel = drawing.text ? String(drawing.text).trim() : '';
                const combinedLabel = customLabel && baseLabel
                    ? `${customLabel} · ${baseLabel}`
                    : (customLabel || baseLabel);

                // Inline Zone / Base Metrics Label
                if (combinedLabel) {
                    const fontSize = drawing.style?.fontSize || 11;
                    ctx.setLineDash([]);
                    ctx.font = `600 ${fontSize}px "JetBrains Mono", "Plus Jakarta Sans", -apple-system, sans-serif`;
                    const tw = ctx.measureText(combinedLabel).width;
                    const align = drawing.style?.labelAlign || 'left';
                    let tx = left + 8;
                    if (align === 'center') tx = left + Math.max(8, (width - tw) / 2);
                    else if (align === 'right') tx = Math.max(left + 8, left + width - tw - 8);
                    // Sit neatly above the top edge when space permits, otherwise inside top
                    const badgeH = fontSize + 6;
                    const ty = top >= badgeH + 6 ? (top - badgeH - 4) : (top + 6);
                    ctx.fillStyle = pal.badgeBg;
                    ctx.strokeStyle = Coordinates.toRgba(color, 0.52);
                    ctx.lineWidth = 1;
                    ctx.beginPath();
                    if (typeof ctx.roundRect === 'function') {
                        ctx.roundRect(tx - 5, ty, tw + 10, badgeH, 4);
                    } else {
                        ctx.rect(tx - 5, ty, tw + 10, badgeH);
                    }
                    ctx.fill();
                    ctx.stroke();
                    ctx.fillStyle = color;
                    ctx.textAlign = 'left';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(combinedLabel, tx, ty + badgeH / 2);
                }

                if (isSelected) {
                    this.renderHandle(ctx, left, top, color, pal, isHovered);
                    this.renderHandle(ctx, left + width, top, color, pal, isHovered);
                    this.renderHandle(ctx, left + width, top + height, color, pal, isHovered);
                    this.renderHandle(ctx, left, top + height, color, pal, isHovered);
                }
            }

            ctx.restore();
        },

        renderHandle(ctx, x, y, color = '#3b82f6', pal = Coordinates.getThemePalette(), isHovered = false, radius = 5) {
            ctx.save();
            if (isHovered) {
                ctx.beginPath();
                ctx.arc(x, y, radius + 3.5, 0, Math.PI * 2);
                ctx.fillStyle = Coordinates.toRgba(color, 0.22);
                ctx.fill();
            }
            ctx.beginPath();
            ctx.arc(x, y, radius, 0, Math.PI * 2);
            ctx.fillStyle = pal.handleFill;
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = color;
            ctx.stroke();
            ctx.restore();
        },

        hitTest(drawing, chart, series, mouseX, mouseY, tolerance = 7) {
            if (!drawing.points || drawing.points.length < 2) return false;
            const p1 = Coordinates.chartPointToCoordinate(chart, series, drawing.points[0]);
            const p2 = Coordinates.chartPointToCoordinate(chart, series, drawing.points[1]);
            if (!p1 || !p2) return false;

            const left = Math.min(p1.x, p2.x);
            const right = Math.max(p1.x, p2.x);
            const top = Math.min(p1.y, p2.y);
            const bottom = Math.max(p1.y, p2.y);

            const corners = [
                { x: left, y: top, cursor: 'nwse-resize', corner: 'tl' },
                { x: right, y: top, cursor: 'nesw-resize', corner: 'tr' },
                { x: right, y: bottom, cursor: 'nwse-resize', corner: 'br' },
                { x: left, y: bottom, cursor: 'nesw-resize', corner: 'bl' }
            ];

            for (let i = 0; i < corners.length; i++) {
                if (Math.hypot(mouseX - corners[i].x, mouseY - corners[i].y) <= tolerance + 3) {
                    return { type: 'handle', index: i, corner: corners[i].corner, cursor: corners[i].cursor };
                }
            }

            if (mouseX >= left - tolerance && mouseX <= right + tolerance &&
                mouseY >= top - tolerance && mouseY <= bottom + tolerance) {
                return { type: 'body', cursor: 'move' };
            }

            return false;
        }
    };

    global.ChartDrawings.Tools.Rectangle = Rectangle;
})(typeof window !== 'undefined' ? window : globalThis);
