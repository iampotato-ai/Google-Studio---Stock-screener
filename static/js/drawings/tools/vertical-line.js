/**
 * VerticalLine Tool: Fixed at time t, extends vertically from top to bottom
 * Supports optional inline header tag and hover halo.
 */
(function (global) {
    'use strict';

    global.ChartDrawings = global.ChartDrawings || {};
    global.ChartDrawings.Tools = global.ChartDrawings.Tools || {};

    const Coordinates = global.ChartDrawings.Coordinates;

    const VerticalLine = {
        type: 'verticalLine',
        name: 'Vertical Line',
        minPoints: 1,

        createDefault(p1) {
            return {
                type: 'verticalLine',
                points: [p1],
                text: '',
                style: {
                    color: '#8b5cf6',
                    lineWidth: 2,
                    lineStyle: 'dashed',
                    fontSize: 11
                }
            };
        },

        render(ctx, drawing, chart, series, isSelected, previewPoint = null, mediaSize = null, layer = 'all', isHovered = false) {
            if (layer === 'background') return;
            const pData = previewPoint || drawing.points[0];
            if (!pData) return;

            const p = Coordinates.chartPointToCoordinate(chart, series, pData);
            if (!p) return;

            const chartHeight = mediaSize?.height || ctx.canvas?.height || 1000;
            const color = drawing.style?.color || '#8b5cf6';
            const lineWidth = drawing.style?.lineWidth || 2;
            const pal = Coordinates.getThemePalette();

            ctx.save();

            if (isHovered || isSelected) {
                ctx.beginPath();
                ctx.strokeStyle = Coordinates.toRgba(color, isSelected ? 0.24 : 0.18);
                ctx.lineWidth = lineWidth + 6;
                ctx.setLineDash([]);
                ctx.moveTo(p.x, 0);
                ctx.lineTo(p.x, chartHeight);
                ctx.stroke();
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

            ctx.beginPath();
            ctx.moveTo(p.x, 0);
            ctx.lineTo(p.x, chartHeight);
            ctx.stroke();

            if (drawing.text && String(drawing.text).trim()) {
                const label = String(drawing.text).trim();
                const fontSize = drawing.style?.fontSize || 11;
                ctx.setLineDash([]);
                ctx.font = `600 ${fontSize}px "Plus Jakarta Sans", -apple-system, sans-serif`;
                const tw = ctx.measureText(label).width;
                const boxW = tw + 12;
                const boxH = fontSize + 7;
                ctx.fillStyle = pal.badgeBg;
                ctx.strokeStyle = Coordinates.toRgba(color, 0.55);
                ctx.lineWidth = 1;
                ctx.beginPath();
                if (typeof ctx.roundRect === 'function') {
                    ctx.roundRect(p.x + 6, 12, boxW, boxH, 4);
                } else {
                    ctx.rect(p.x + 6, 12, boxW, boxH);
                }
                ctx.fill();
                ctx.stroke();
                ctx.fillStyle = color;
                ctx.textBaseline = 'middle';
                ctx.textAlign = 'left';
                ctx.fillText(label, p.x + 12, 12 + boxH / 2);
            }

            if (isSelected) {
                const midY = chartHeight / 2;
                if (isHovered) {
                    ctx.beginPath();
                    ctx.arc(p.x, midY, 9, 0, Math.PI * 2);
                    ctx.fillStyle = Coordinates.toRgba(color, 0.22);
                    ctx.fill();
                }
                ctx.beginPath();
                ctx.arc(p.x, midY, 5, 0, Math.PI * 2);
                ctx.fillStyle = pal.handleFill;
                ctx.fill();
                ctx.lineWidth = 2;
                ctx.strokeStyle = color;
                ctx.stroke();
            }

            ctx.restore();
        },

        hitTest(drawing, chart, series, mouseX, mouseY, tolerance = 7) {
            if (!drawing.points || drawing.points.length < 1) return false;
            const p = Coordinates.chartPointToCoordinate(chart, series, drawing.points[0]);
            if (!p) return false;

            if (Math.abs(mouseX - p.x) <= tolerance) {
                return { type: 'body', cursor: 'ew-resize' };
            }

            return false;
        }
    };

    global.ChartDrawings.Tools.VerticalLine = VerticalLine;
})(typeof window !== 'undefined' ? window : globalThis);
