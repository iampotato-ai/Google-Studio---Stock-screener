/**
 * Directional & Extended Line Tools:
 *  - Ray: P1 through P2 extending infinitely in P2 direction
 *  - ExtendedLine: Infinite line passing through P1 and P2 in both directions
 *  - Arrow: Two-point directional vector with crisp arrowhead
 */
(function (global) {
    'use strict';

    global.ChartDrawings = global.ChartDrawings || {};
    global.ChartDrawings.Tools = global.ChartDrawings.Tools || {};

    const Coordinates = global.ChartDrawings.Coordinates;

    function extendSegment(p1, p2, chartW, chartH, extendLeft, extendRight) {
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const len = Math.hypot(dx, dy);
        if (len < 0.001) return { a: p1, b: p2 };

        const ux = dx / len;
        const uy = dy / len;
        const reach = Math.hypot(chartW, chartH) + 400;

        return {
            a: extendLeft ? { x: p1.x - ux * reach, y: p1.y - uy * reach } : p1,
            b: extendRight ? { x: p2.x + ux * reach, y: p2.y + uy * reach } : p2
        };
    }

    function distToSegment(px, py, x1, y1, x2, y2) {
        const l2 = (x2 - x1) ** 2 + (y2 - y1) ** 2;
        if (l2 === 0) return Math.hypot(px - x1, py - y1);
        let t = ((px - x1) * (x2 - x1) + (py - y1) * (y2 - y1)) / l2;
        t = Math.max(0, Math.min(1, t));
        return Math.hypot(px - (x1 + t * (x2 - x1)), py - (y1 + t * (y2 - y1)));
    }

    function renderHandle(ctx, x, y, color, pal, isHovered = false) {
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
    }

    function drawInlineText(ctx, drawing, p1, p2, color, pal) {
        if (!drawing.text || !String(drawing.text).trim()) return;
        const label = String(drawing.text).trim();
        const fontSize = drawing.style?.fontSize || 11;
        const midX = (p1.x + p2.x) / 2;
        const midY = (p1.y + p2.y) / 2;

        ctx.save();
        ctx.setLineDash([]);
        ctx.font = `600 ${fontSize}px "Plus Jakarta Sans", -apple-system, sans-serif`;
        const tw = ctx.measureText(label).width;
        const padX = 7;
        const boxW = tw + padX * 2;
        const boxH = fontSize + 7;

        ctx.fillStyle = pal.badgeBg;
        ctx.strokeStyle = Coordinates.toRgba(color, 0.5);
        ctx.lineWidth = 1;
        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(midX - boxW / 2, midY - boxH - 6, boxW, boxH, 4);
        } else {
            ctx.rect(midX - boxW / 2, midY - boxH - 6, boxW, boxH);
        }
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = color;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, midX, midY - boxH / 2 - 6);
        ctx.restore();
    }

    function makeLinearTool(config) {
        return {
            type: config.type,
            name: config.name,
            minPoints: 2,

            createDefault(p1, p2) {
                return {
                    type: config.type,
                    points: [p1, p2],
                    text: '',
                    style: {
                        color: config.defaultColor,
                        lineWidth: 2,
                        lineStyle: 'solid',
                        extendLeft: config.extendLeft,
                        extendRight: config.extendRight,
                        fontSize: 11
                    }
                };
            },

            render(ctx, drawing, chart, series, isSelected, previewPoint = null, mediaSize = null, layer = 'all', isHovered = false) {
                if (layer === 'background') return;
                const p1Data = drawing.points[0];
                const p2Data = previewPoint || drawing.points[1];
                if (!p1Data || !p2Data) return;

                const p1 = Coordinates.chartPointToCoordinate(chart, series, p1Data);
                const p2 = Coordinates.chartPointToCoordinate(chart, series, p2Data);
                if (!p1 || !p2) return;

                const chartW = mediaSize?.width || ctx.canvas?.width || 1600;
                const chartH = mediaSize?.height || ctx.canvas?.height || 900;
                const color = drawing.style?.color || config.defaultColor;
                const lineWidth = drawing.style?.lineWidth || 2;
                const pal = Coordinates.getThemePalette();

                const extL = drawing.style?.extendLeft ?? config.extendLeft;
                const extR = drawing.style?.extendRight ?? config.extendRight;
                const seg = extendSegment(p1, p2, chartW, chartH, extL, extR);

                ctx.save();
                ctx.lineCap = 'round';

                if (isHovered || isSelected) {
                    ctx.beginPath();
                    ctx.strokeStyle = Coordinates.toRgba(color, isSelected ? 0.24 : 0.18);
                    ctx.lineWidth = lineWidth + 6;
                    ctx.setLineDash([]);
                    ctx.moveTo(seg.a.x, seg.a.y);
                    ctx.lineTo(seg.b.x, seg.b.y);
                    ctx.stroke();
                }

                ctx.strokeStyle = color;
                ctx.lineWidth = lineWidth;
                if (drawing.style?.lineStyle === 'dashed') ctx.setLineDash([6, 4]);
                else if (drawing.style?.lineStyle === 'dotted') ctx.setLineDash([2, 3]);
                else ctx.setLineDash([]);

                ctx.beginPath();
                ctx.moveTo(seg.a.x, seg.a.y);
                ctx.lineTo(seg.b.x, seg.b.y);
                ctx.stroke();

                if (config.hasArrow) {
                    const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
                    const headLen = Math.max(10, lineWidth * 4 + 4);
                    ctx.setLineDash([]);
                    ctx.fillStyle = color;
                    ctx.beginPath();
                    ctx.moveTo(p2.x, p2.y);
                    ctx.lineTo(
                        p2.x - headLen * Math.cos(angle - Math.PI / 6.5),
                        p2.y - headLen * Math.sin(angle - Math.PI / 6.5)
                    );
                    ctx.lineTo(
                        p2.x - headLen * 0.72 * Math.cos(angle),
                        p2.y - headLen * 0.72 * Math.sin(angle)
                    );
                    ctx.lineTo(
                        p2.x - headLen * Math.cos(angle + Math.PI / 6.5),
                        p2.y - headLen * Math.sin(angle + Math.PI / 6.5)
                    );
                    ctx.closePath();
                    ctx.fill();
                }

                drawInlineText(ctx, drawing, p1, p2, color, pal);

                if (isSelected) {
                    renderHandle(ctx, p1.x, p1.y, color, pal, isHovered);
                    renderHandle(ctx, p2.x, p2.y, color, pal, isHovered);
                }

                ctx.restore();
            },

            hitTest(drawing, chart, series, mouseX, mouseY, tolerance = 7) {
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

                const extL = drawing.style?.extendLeft ?? config.extendLeft;
                const extR = drawing.style?.extendRight ?? config.extendRight;
                const seg = extendSegment(p1, p2, 3000, 2000, extL, extR);

                if (distToSegment(mouseX, mouseY, seg.a.x, seg.a.y, seg.b.x, seg.b.y) <= tolerance) {
                    return { type: 'body', cursor: 'move' };
                }
                return false;
            }
        };
    }

    global.ChartDrawings.Tools.Ray = makeLinearTool({
        type: 'ray',
        name: 'Trend Ray',
        defaultColor: '#38bdf8',
        extendLeft: false,
        extendRight: true,
        hasArrow: false
    });

    global.ChartDrawings.Tools.ExtendedLine = makeLinearTool({
        type: 'extendedLine',
        name: 'Extended Line',
        defaultColor: '#a855f7',
        extendLeft: true,
        extendRight: true,
        hasArrow: false
    });

    global.ChartDrawings.Tools.Arrow = makeLinearTool({
        type: 'arrow',
        name: 'Arrow Vector',
        defaultColor: '#10b981',
        extendLeft: false,
        extendRight: false,
        hasArrow: true
    });
})(typeof window !== 'undefined' ? window : globalThis);
