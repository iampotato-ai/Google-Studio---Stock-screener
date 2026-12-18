/**
 * Measure / Risk-Reward Ruler Tool: Two-point span measuring price %, ₹ delta, bar count, and 2R level
 * Supports fillOpacity, hover halo, optional note, and theme-adaptive badge rendering.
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

    const Measure = {
        type: 'measure',
        name: 'Measure / R:R',
        minPoints: 2,

        createDefault(p1, p2) {
            return {
                type: 'measure',
                points: [p1, p2],
                text: '',
                style: {
                    color: '#38bdf8',
                    fillOpacity: 0.12,
                    lineWidth: 1.5,
                    lineStyle: 'dashed'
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

            const price1 = Number(p1Data.price) || 0;
            const price2 = Number(p2Data.price) || 0;
            const diff = price2 - price1;
            const pct = price1 > 0 ? (diff / price1) * 100 : 0;
            const isUp = diff >= 0;

            const pal = Coordinates.getThemePalette();
            const accent = isUp ? (pal.isLight ? '#059669' : '#10b981') : (pal.isLight ? '#dc2626' : '#ef4444');
            const fillOpacity = (typeof drawing.style?.fillOpacity === 'number' && isFinite(drawing.style.fillOpacity))
                ? drawing.style.fillOpacity
                : 0.12;
            const fill = isUp ? `rgba(16, 185, 129, ${fillOpacity})` : `rgba(239, 68, 68, ${fillOpacity})`;
            const border = isUp ? 'rgba(16, 185, 129, 0.78)' : 'rgba(239, 68, 68, 0.78)';

            const drawBg = layer === 'all' || layer === 'background';
            const drawFg = layer === 'all' || layer === 'foreground';

            ctx.save();

            if (drawBg) {
                ctx.fillStyle = fill;
                ctx.fillRect(left, top, Math.max(1, width), Math.max(1, height));
            }

            if (drawFg) {
                const lineStyle = drawing.style?.lineStyle || 'dashed';
                const lineWidth = drawing.style?.lineWidth || 1.5;

                if (isHovered || isSelected) {
                    ctx.strokeStyle = isUp ? 'rgba(16, 185, 129, 0.24)' : 'rgba(239, 68, 68, 0.24)';
                    ctx.lineWidth = lineWidth + 4;
                    ctx.setLineDash([]);
                    ctx.strokeRect(left, top, Math.max(1, width), Math.max(1, height));
                }

                ctx.strokeStyle = border;
                ctx.lineWidth = lineWidth;
                if (lineStyle === 'solid') ctx.setLineDash([]);
                else if (lineStyle === 'dotted') ctx.setLineDash([2, 3]);
                else ctx.setLineDash([4, 3]);
                ctx.strokeRect(left, top, Math.max(1, width), Math.max(1, height));

                // Crosshair centerlines
                const midX = left + width / 2;
                const midY = top + height / 2;
                ctx.beginPath();
                ctx.moveTo(left, midY);
                ctx.lineTo(left + width, midY);
                ctx.moveTo(midX, top);
                ctx.lineTo(midX, top + height);
                ctx.strokeStyle = isUp ? 'rgba(16, 185, 129, 0.45)' : 'rgba(239, 68, 68, 0.45)';
                ctx.setLineDash([4, 3]);
                ctx.stroke();

                // Measurement Callout Card
                const barDelta = estimateBarDelta(chart, p1.x, p2.x);
                const sign = diff >= 0 ? '+' : '';
                const customNote = (drawing.text && String(drawing.text).trim()) ? ` · ${String(drawing.text).trim()}` : '';
                const primaryText = `${sign}₹${diff.toFixed(2)} (${sign}${pct.toFixed(2)}%)${customNote}`;
                const riskPerUnit = Math.abs(diff);
                const rr2Price = isUp ? (price2 + riskPerUnit * 2) : Math.max(0, price1 + riskPerUnit * 2);
                const subParts = [];
                if (barDelta !== null) subParts.push(`${barDelta} bars`);
                if (riskPerUnit > 0) subParts.push(`2R @ ₹${rr2Price.toFixed(2)}`);
                const secondaryText = subParts.join(' · ');

                ctx.setLineDash([]);
                ctx.font = '700 11px "IBM Plex Mono", ui-monospace, monospace';
                const w1 = ctx.measureText(primaryText).width;
                ctx.font = '500 10px "IBM Plex Mono", ui-monospace, monospace';
                const w2 = secondaryText ? ctx.measureText(secondaryText).width : 0;

                const boxW = Math.max(w1, w2) + 18;
                const boxH = secondaryText ? 38 : 22;

                const maxW = (mediaSize && mediaSize.width) ? mediaSize.width : 1200;
                const maxH = (mediaSize && mediaSize.height) ? mediaSize.height : 600;
                const labelX = Math.max(8, Math.min(maxW - boxW - 8, midX - boxW / 2));
                let labelY = isUp ? (top - boxH - 8) : (top + height + 8);
                if (labelY < 8) labelY = top + height + 8;
                if (labelY + boxH > maxH - 8) labelY = Math.max(8, top - boxH - 8);

                ctx.fillStyle = pal.badgeBg;
                ctx.strokeStyle = accent;
                ctx.lineWidth = 1;
                ctx.beginPath();
                if (typeof ctx.roundRect === 'function') {
                    ctx.roundRect(labelX, labelY, boxW, boxH, 5);
                } else {
                    ctx.rect(labelX, labelY, boxW, boxH);
                }
                ctx.fill();
                ctx.stroke();

                ctx.font = '700 11px "IBM Plex Mono", ui-monospace, monospace';
                ctx.fillStyle = accent;
                ctx.textBaseline = 'top';
                ctx.textAlign = 'left';
                ctx.fillText(primaryText, labelX + 9, labelY + 5);

                if (secondaryText) {
                    ctx.font = '500 10px "IBM Plex Mono", ui-monospace, monospace';
                    ctx.fillStyle = pal.textMuted;
                    ctx.fillText(secondaryText, labelX + 9, labelY + 21);
                }

                if (isSelected) {
                    this.renderHandle(ctx, p1.x, p1.y, accent, pal, isHovered);
                    this.renderHandle(ctx, p2.x, p2.y, accent, pal, isHovered);
                }
            }

            ctx.restore();
        },

        renderHandle(ctx, x, y, stroke = '#38bdf8', pal = Coordinates.getThemePalette(), isHovered = false, radius = 5) {
            ctx.save();
            if (isHovered) {
                ctx.beginPath();
                ctx.arc(x, y, radius + 3.5, 0, Math.PI * 2);
                ctx.fillStyle = Coordinates.toRgba(stroke, 0.22);
                ctx.fill();
            }
            ctx.beginPath();
            ctx.arc(x, y, radius, 0, Math.PI * 2);
            ctx.fillStyle = pal.handleFill;
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = stroke;
            ctx.stroke();
            ctx.restore();
        },

        hitTest(drawing, chart, series, mouseX, mouseY, tolerance = 8) {
            if (!drawing.points || drawing.points.length < 2) return false;
            const p1 = Coordinates.chartPointToCoordinate(chart, series, drawing.points[0]);
            const p2 = Coordinates.chartPointToCoordinate(chart, series, drawing.points[1]);
            if (!p1 || !p2) return false;

            if (Math.hypot(mouseX - p1.x, mouseY - p1.y) <= tolerance + 3) {
                return { type: 'handle', index: 0, cursor: 'crosshair' };
            }
            if (Math.hypot(mouseX - p2.x, mouseY - p2.y) <= tolerance + 3) {
                return { type: 'handle', index: 1, cursor: 'crosshair' };
            }

            const left = Math.min(p1.x, p2.x);
            const right = Math.max(p1.x, p2.x);
            const top = Math.min(p1.y, p2.y);
            const bottom = Math.max(p1.y, p2.y);

            if (mouseX >= left - tolerance && mouseX <= right + tolerance &&
                mouseY >= top - tolerance && mouseY <= bottom + tolerance) {
                return { type: 'body', cursor: 'move' };
            }
            return false;
        }
    };

    global.ChartDrawings.Tools.Measure = Measure;
})(typeof window !== 'undefined' ? window : globalThis);
