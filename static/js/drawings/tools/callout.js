/**
 * Callout Tool: Two-point anchored callout note
 * points[0]: Anchor point on price candle
 * points[1]: Floating callout box origin
 */
(function (global) {
    'use strict';

    global.ChartDrawings = global.ChartDrawings || {};
    global.ChartDrawings.Tools = global.ChartDrawings.Tools || {};

    const Coordinates = global.ChartDrawings.Coordinates;

    const CalloutTool = {
        type: 'callout',
        name: 'Price Callout',
        minPoints: 2,

        createDefault(p1, p2, text = 'Key level note') {
            return {
                type: 'callout',
                points: [p1, p2 || p1],
                text: text,
                style: {
                    color: '#38bdf8',
                    fontSize: 12,
                    fontFamily: '"Plus Jakarta Sans", -apple-system, sans-serif',
                    padding: 8,
                    borderRadius: 6
                }
            };
        },

        getBoxMetrics(ctx, drawing, p2) {
            const text = drawing.text || 'Key level note';
            const fontSize = drawing.style?.fontSize || 12;
            const padding = drawing.style?.padding || 8;
            ctx.font = `600 ${fontSize}px ${drawing.style?.fontFamily || 'sans-serif'}`;
            const lines = String(text).split('\n');
            let maxW = 0;
            for (const line of lines) {
                maxW = Math.max(maxW, ctx.measureText(line).width);
            }
            const lineH = fontSize * 1.35;
            const boxW = Math.max(64, maxW + padding * 2);
            const boxH = lines.length * lineH + padding * 1.6;
            const boxX = p2.x - boxW / 2;
            const boxY = p2.y - boxH / 2;
            return { lines, lineH, boxX, boxY, boxW, boxH, padding, fontSize };
        },

        render(ctx, drawing, chart, series, isSelected, previewPoint = null, mediaSize = null, layer = 'all', isHovered = false) {
            if (layer === 'background') return;
            const p1Data = drawing.points[0];
            const p2Data = previewPoint || drawing.points[1] || p1Data;
            if (!p1Data || !p2Data) return;

            const p1 = Coordinates.chartPointToCoordinate(chart, series, p1Data);
            const p2 = Coordinates.chartPointToCoordinate(chart, series, p2Data);
            if (!p1 || !p2) return;

            const color = drawing.style?.color || '#38bdf8';
            const pal = Coordinates.getThemePalette();

            ctx.save();
            const m = this.getBoxMetrics(ctx, drawing, p2);
            const cx = m.boxX + m.boxW / 2;
            const cy = m.boxY + m.boxH / 2;

            // Pointer leader line from anchor to box center
            if (isHovered || isSelected) {
                ctx.beginPath();
                ctx.strokeStyle = Coordinates.toRgba(color, 0.24);
                ctx.lineWidth = 6;
                ctx.moveTo(p1.x, p1.y);
                ctx.lineTo(cx, cy);
                ctx.stroke();
            }

            ctx.beginPath();
            ctx.strokeStyle = color;
            ctx.lineWidth = drawing.style?.lineWidth || 1.5;
            ctx.setLineDash([]);
            ctx.moveTo(p1.x, p1.y);
            ctx.lineTo(cx, cy);
            ctx.stroke();

            // Anchor dot
            ctx.beginPath();
            ctx.arc(p1.x, p1.y, isSelected ? 5 : 3.5, 0, Math.PI * 2);
            ctx.fillStyle = color;
            ctx.fill();
            if (isSelected) {
                ctx.lineWidth = 2;
                ctx.strokeStyle = pal.handleFill;
                ctx.stroke();
            }

            // Callout card
            ctx.fillStyle = pal.badgeBg;
            ctx.strokeStyle = isSelected ? color : Coordinates.toRgba(color, 0.72);
            ctx.lineWidth = isSelected ? 1.75 : 1.25;
            ctx.beginPath();
            if (typeof ctx.roundRect === 'function') {
                ctx.roundRect(m.boxX, m.boxY, m.boxW, m.boxH, drawing.style?.borderRadius || 6);
            } else {
                ctx.rect(m.boxX, m.boxY, m.boxW, m.boxH);
            }
            ctx.fill();
            ctx.stroke();

            // Text
            ctx.fillStyle = pal.textPrimary;
            ctx.font = `600 ${m.fontSize}px ${drawing.style?.fontFamily || 'sans-serif'}`;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            m.lines.forEach((line, idx) => {
                ctx.fillText(line, m.boxX + m.padding, m.boxY + m.padding * 0.8 + idx * m.lineH);
            });

            if (isSelected) {
                ctx.beginPath();
                ctx.arc(m.boxX + m.boxW, m.boxY + m.boxH / 2, 4.5, 0, Math.PI * 2);
                ctx.fillStyle = pal.handleFill;
                ctx.fill();
                ctx.strokeStyle = color;
                ctx.lineWidth = 2;
                ctx.stroke();
            }

            ctx.restore();
        },

        hitTest(drawing, chart, series, mouseX, mouseY, tolerance = 8) {
            if (!drawing.points || drawing.points.length < 1) return false;
            const p1 = Coordinates.chartPointToCoordinate(chart, series, drawing.points[0]);
            const p2 = Coordinates.chartPointToCoordinate(chart, series, drawing.points[1] || drawing.points[0]);
            if (!p1 || !p2) return false;

            if (Math.hypot(mouseX - p1.x, mouseY - p1.y) <= tolerance + 3) {
                return { type: 'handle', index: 0, cursor: 'crosshair' };
            }

            const text = drawing.text || 'Key level note';
            const fontSize = drawing.style?.fontSize || 12;
            const padding = drawing.style?.padding || 8;
            const boxW = Math.max(64, text.length * 7.2 + padding * 2);
            const boxH = fontSize * 1.35 + padding * 1.6;
            const boxX = p2.x - boxW / 2;
            const boxY = p2.y - boxH / 2;

            if (Math.hypot(mouseX - (boxX + boxW), mouseY - p2.y) <= tolerance + 3) {
                return { type: 'handle', index: 1, cursor: 'move' };
            }

            if (mouseX >= boxX - tolerance && mouseX <= boxX + boxW + tolerance &&
                mouseY >= boxY - tolerance && mouseY <= boxY + boxH + tolerance) {
                return { type: 'body', cursor: 'move', isText: true };
            }
            return false;
        }
    };

    global.ChartDrawings.Tools.Callout = CalloutTool;
})(typeof window !== 'undefined' ? window : globalThis);
