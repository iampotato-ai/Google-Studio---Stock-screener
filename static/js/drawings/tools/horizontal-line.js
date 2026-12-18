/**
 * HorizontalLine Tool: Full-width horizontal price level across the entire pane
 * Supports inline labels, custom alignment, hover glow, and native Y-axis price tag.
 */
(function (global) {
    'use strict';

    global.ChartDrawings = global.ChartDrawings || {};
    global.ChartDrawings.Tools = global.ChartDrawings.Tools || {};

    const Coordinates = global.ChartDrawings.Coordinates;

    const HorizontalLine = {
        type: 'horizontalLine',
        name: 'Horizontal Line',
        minPoints: 1,

        createDefault(p1) {
            return {
                type: 'horizontalLine',
                points: [p1],
                text: '',
                style: {
                    color: '#38bdf8',
                    lineWidth: 1.5,
                    lineStyle: 'solid',
                    showPriceTag: true,
                    labelAlign: 'left',
                    fontSize: 11
                }
            };
        },

        render(ctx, drawing, chart, series, isSelected, previewPoint = null, mediaSize = null, layer = 'all', isHovered = false) {
            if (layer === 'background') return;
            const pData = previewPoint || drawing.points[0];
            if (!pData) return;

            const y = Coordinates.priceToY(series, pData.price);
            if (y === null || !isFinite(y)) return;

            const chartWidth = mediaSize?.width || ctx.canvas?.width || 1600;
            const color = drawing.style?.color || '#38bdf8';
            const lineWidth = drawing.style?.lineWidth || 1.5;
            const pal = Coordinates.getThemePalette();

            ctx.save();

            // Subtle hover / selection halo
            if (isHovered || isSelected) {
                ctx.beginPath();
                ctx.strokeStyle = Coordinates.toRgba(color, isSelected ? 0.24 : 0.18);
                ctx.lineWidth = lineWidth + 6;
                ctx.setLineDash([]);
                ctx.moveTo(0, y);
                ctx.lineTo(chartWidth, y);
                ctx.stroke();
            }

            ctx.strokeStyle = color;
            ctx.lineWidth = lineWidth;
            if (drawing.style?.lineStyle === 'dashed') ctx.setLineDash([6, 4]);
            else if (drawing.style?.lineStyle === 'dotted') ctx.setLineDash([2, 3]);
            else ctx.setLineDash([]);

            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(chartWidth, y);
            ctx.stroke();

            // Inline text label (if present)
            if (drawing.text && String(drawing.text).trim()) {
                const labelText = String(drawing.text).trim();
                const fontSize = drawing.style?.fontSize || 11;
                ctx.setLineDash([]);
                ctx.font = `600 ${fontSize}px "Plus Jakarta Sans", -apple-system, sans-serif`;
                const tw = ctx.measureText(labelText).width;
                const align = drawing.style?.labelAlign || 'left';
                let lx = 14;
                if (align === 'center') lx = Math.max(14, (chartWidth - tw) / 2);
                else if (align === 'right') lx = Math.max(14, chartWidth - tw - 18);

                const padX = 7;
                const boxH = fontSize + 8;
                const boxY = y - boxH - 4;

                ctx.fillStyle = pal.badgeBg;
                ctx.strokeStyle = Coordinates.toRgba(color, 0.55);
                ctx.lineWidth = 1;
                ctx.beginPath();
                if (typeof ctx.roundRect === 'function') {
                    ctx.roundRect(lx - padX, boxY, tw + padX * 2, boxH, 4);
                } else {
                    ctx.rect(lx - padX, boxY, tw + padX * 2, boxH);
                }
                ctx.fill();
                ctx.stroke();

                ctx.fillStyle = color;
                ctx.textBaseline = 'middle';
                ctx.textAlign = 'left';
                ctx.fillText(labelText, lx, boxY + boxH / 2);
            }

            if (isSelected) {
                const anchorX = Coordinates.resolveTimeToX(chart, pData.time);
                const hx = (anchorX !== null && isFinite(anchorX)) ? anchorX : Math.round(chartWidth * 0.5);
                this.renderHandle(ctx, hx, y, color, pal, isHovered);
            }

            ctx.restore();
        },

        renderHandle(ctx, x, y, color, pal, isHovered = false) {
            ctx.save();
            if (isHovered) {
                ctx.beginPath();
                ctx.arc(x, y, 9, 0, Math.PI * 2);
                ctx.fillStyle = Coordinates.toRgba(color, 0.22);
                ctx.fill();
            }
            ctx.beginPath();
            ctx.arc(x, y, 5, 0, Math.PI * 2);
            ctx.fillStyle = pal.handleFill;
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = color;
            ctx.stroke();
            ctx.restore();
        },

        hitTest(drawing, chart, series, mouseX, mouseY, tolerance = 7) {
            if (!drawing.points || drawing.points.length < 1) return false;
            const y = Coordinates.priceToY(series, drawing.points[0].price);
            if (y === null || !isFinite(y)) return false;

            const anchorX = Coordinates.resolveTimeToX(chart, drawing.points[0].time);
            if (anchorX !== null && Math.hypot(mouseX - anchorX, mouseY - y) <= tolerance + 4) {
                return { type: 'handle', index: 0, cursor: 'ns-resize' };
            }

            if (Math.abs(mouseY - y) <= tolerance) {
                return { type: 'body', cursor: 'ns-resize' };
            }
            return false;
        }
    };

    global.ChartDrawings.Tools.HorizontalLine = HorizontalLine;
})(typeof window !== 'undefined' ? window : globalThis);
