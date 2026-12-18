/**
 * HorizontalRay Tool: Starts at (t1, p1) and extends horizontally to the right chart edge
 * Supports hover halo, inline label, and theme-adaptive handle.
 */
(function (global) {
    'use strict';

    global.ChartDrawings = global.ChartDrawings || {};
    global.ChartDrawings.Tools = global.ChartDrawings.Tools || {};

    const Coordinates = global.ChartDrawings.Coordinates;

    const HorizontalRay = {
        type: 'horizontalRay',
        name: 'Horizontal Ray',
        minPoints: 1,

        createDefault(p1) {
            return {
                type: 'horizontalRay',
                points: [p1],
                text: '',
                style: {
                    color: '#f59e0b',
                    lineWidth: 2,
                    lineStyle: 'solid',
                    showPriceTag: true,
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

            const chartWidth = mediaSize?.width || ctx.canvas?.width || 2000;
            const color = drawing.style?.color || '#f59e0b';
            const lineWidth = drawing.style?.lineWidth || 2;
            const pal = Coordinates.getThemePalette();

            ctx.save();

            if (isHovered || isSelected) {
                ctx.beginPath();
                ctx.strokeStyle = Coordinates.toRgba(color, isSelected ? 0.24 : 0.18);
                ctx.lineWidth = lineWidth + 6;
                ctx.setLineDash([]);
                ctx.moveTo(p.x, p.y);
                ctx.lineTo(chartWidth, p.y);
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
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(chartWidth, p.y);
            ctx.stroke();

            if (drawing.text && String(drawing.text).trim()) {
                const label = String(drawing.text).trim();
                const fontSize = drawing.style?.fontSize || 11;
                ctx.setLineDash([]);
                ctx.font = `600 ${fontSize}px "Plus Jakarta Sans", -apple-system, sans-serif`;
                const tw = ctx.measureText(label).width;
                const boxW = tw + 12;
                const boxH = fontSize + 7;
                const lx = p.x + 12;
                const ly = p.y - boxH - 4;
                ctx.fillStyle = pal.badgeBg;
                ctx.strokeStyle = Coordinates.toRgba(color, 0.55);
                ctx.lineWidth = 1;
                ctx.beginPath();
                if (typeof ctx.roundRect === 'function') {
                    ctx.roundRect(lx, ly, boxW, boxH, 4);
                } else {
                    ctx.rect(lx, ly, boxW, boxH);
                }
                ctx.fill();
                ctx.stroke();
                ctx.fillStyle = color;
                ctx.textBaseline = 'middle';
                ctx.textAlign = 'left';
                ctx.fillText(label, lx + 6, ly + boxH / 2);
            }

            // Anchor handle
            if (isHovered && isSelected) {
                ctx.beginPath();
                ctx.arc(p.x, p.y, 9, 0, Math.PI * 2);
                ctx.fillStyle = Coordinates.toRgba(color, 0.22);
                ctx.fill();
            }
            ctx.beginPath();
            ctx.arc(p.x, p.y, isSelected ? 5 : 3.2, 0, Math.PI * 2);
            ctx.fillStyle = isSelected ? pal.handleFill : color;
            ctx.fill();
            if (isSelected) {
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

            if (Math.hypot(mouseX - p.x, mouseY - p.y) <= tolerance + 3) {
                return { type: 'handle', index: 0, cursor: 'crosshair' };
            }

            if (Math.abs(mouseY - p.y) <= tolerance && mouseX >= p.x - tolerance) {
                return { type: 'body', cursor: 'ns-resize' };
            }

            return false;
        }
    };

    global.ChartDrawings.Tools.HorizontalRay = HorizontalRay;
})(typeof window !== 'undefined' ? window : globalThis);
