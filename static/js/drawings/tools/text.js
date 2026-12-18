/**
 * Text Tool: Single-point anchor with theme-adaptive text note badge
 */
(function (global) {
    'use strict';

    global.ChartDrawings = global.ChartDrawings || {};
    global.ChartDrawings.Tools = global.ChartDrawings.Tools || {};

    const Coordinates = global.ChartDrawings.Coordinates;

    const TextTool = {
        type: 'text',
        name: 'Text Note',
        minPoints: 1,

        createDefault(p1, text = 'Text note') {
            return {
                type: 'text',
                points: [p1],
                text: text,
                style: {
                    color: '#38bdf8',
                    fontSize: 13,
                    fontFamily: '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif',
                    padding: 7,
                    borderRadius: 6
                }
            };
        },

        render(ctx, drawing, chart, series, isSelected, previewPoint = null, mediaSize = null, layer = 'all', isHovered = false) {
            if (layer === 'background') return;
            const pData = previewPoint || drawing.points[0];
            if (!pData) return;

            const p = Coordinates.chartPointToCoordinate(chart, series, pData);
            if (!p) return;

            const text = drawing.text || 'Text note';
            const fontSize = drawing.style?.fontSize || 13;
            const font = `600 ${fontSize}px ${drawing.style?.fontFamily || 'sans-serif'}`;
            const padding = drawing.style?.padding || 7;
            const radius = drawing.style?.borderRadius || 6;
            const pal = Coordinates.getThemePalette();
            const rawColor = drawing.style?.color || '#38bdf8';
            // Prevent illegible white-on-white when legacy text notes used #f8fafc on Daylight theme
            const textColor = (pal.isLight && (rawColor.toLowerCase() === '#f8fafc' || rawColor.toLowerCase() === '#ffffff'))
                ? '#0f172a'
                : rawColor;
            const borderColor = isSelected ? '#3b82f6' : Coordinates.toRgba(textColor, isHovered ? 0.8 : 0.45);

            ctx.save();
            ctx.font = font;
            const lines = String(text).split('\n');
            let textWidth = 0;
            for (const line of lines) textWidth = Math.max(textWidth, ctx.measureText(line).width);
            const lineH = fontSize * 1.3;
            const textHeight = lines.length * lineH;

            const boxX = p.x;
            const boxY = p.y - textHeight - padding * 2;
            const boxWidth = Math.max(40, textWidth + padding * 2);
            const boxHeight = textHeight + padding * 2;

            // Background badge
            ctx.fillStyle = pal.badgeBg;
            this.roundRect(ctx, boxX, boxY, boxWidth, boxHeight, radius);
            ctx.fill();

            // Border
            ctx.strokeStyle = borderColor;
            ctx.lineWidth = (isSelected || isHovered) ? 1.5 : 1;
            ctx.stroke();

            // Text
            ctx.fillStyle = textColor;
            ctx.textBaseline = 'top';
            ctx.textAlign = 'left';
            lines.forEach((line, idx) => {
                ctx.fillText(line, boxX + padding, boxY + padding + idx * lineH);
            });

            // Small anchor dot
            ctx.beginPath();
            ctx.arc(p.x, p.y, isSelected ? 4.5 : 2.5, 0, Math.PI * 2);
            ctx.fillStyle = '#3b82f6';
            ctx.fill();

            if (isSelected) {
                this.renderHandle(ctx, boxX, boxY, pal);
                this.renderHandle(ctx, boxX + boxWidth, boxY, pal);
            }

            ctx.restore();
        },

        roundRect(ctx, x, y, w, h, r) {
            if (w < 2 * r) r = w / 2;
            if (h < 2 * r) r = h / 2;
            ctx.beginPath();
            ctx.moveTo(x + r, y);
            ctx.arcTo(x + w, y, x + w, y + h, r);
            ctx.arcTo(x + w, y + h, x, y + h, r);
            ctx.arcTo(x, y + h, x, y, r);
            ctx.arcTo(x, y, x + w, y, r);
            ctx.closePath();
        },

        renderHandle(ctx, x, y, pal = Coordinates.getThemePalette(), radius = 4) {
            ctx.save();
            ctx.beginPath();
            ctx.arc(x, y, radius, 0, Math.PI * 2);
            ctx.fillStyle = pal.handleFill;
            ctx.fill();
            ctx.lineWidth = 1.75;
            ctx.strokeStyle = '#3b82f6';
            ctx.stroke();
            ctx.restore();
        },

        hitTest(drawing, chart, series, mouseX, mouseY, tolerance = 7) {
            if (!drawing.points || drawing.points.length < 1) return false;
            const p = Coordinates.chartPointToCoordinate(chart, series, drawing.points[0]);
            if (!p) return false;

            const text = drawing.text || 'Text note';
            const fontSize = drawing.style?.fontSize || 13;
            const padding = drawing.style?.padding || 7;
            const lines = String(text).split('\n');
            const maxChars = Math.max(...lines.map(l => l.length));
            const textWidth = Math.max(30, maxChars * (fontSize * 0.58));
            const textHeight = lines.length * fontSize * 1.3;

            const boxX = p.x;
            const boxY = p.y - textHeight - padding * 2;
            const boxWidth = textWidth + padding * 2;
            const boxHeight = textHeight + padding * 2;

            if (Math.hypot(mouseX - p.x, mouseY - p.y) <= tolerance + 3) {
                return { type: 'handle', index: 0, cursor: 'move' };
            }

            if (mouseX >= boxX - tolerance && mouseX <= boxX + boxWidth + tolerance &&
                mouseY >= boxY - tolerance && mouseY <= boxY + boxHeight + tolerance) {
                return { type: 'body', cursor: 'move', isText: true };
            }

            return false;
        }
    };

    global.ChartDrawings.Tools.Text = TextTool;
})(typeof window !== 'undefined' ? window : globalThis);
