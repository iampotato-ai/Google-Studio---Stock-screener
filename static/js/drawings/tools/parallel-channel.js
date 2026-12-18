/**
 * ParallelChannel Tool: Two parallel trendlines with translucent fill and dashed median line
 * Supports fillOpacity, extendLeft/extendRight, inline label, hover halo, and theme-adaptive handles.
 */
(function (global) {
    'use strict';

    global.ChartDrawings = global.ChartDrawings || {};
    global.ChartDrawings.Tools = global.ChartDrawings.Tools || {};

    const Coordinates = global.ChartDrawings.Coordinates;

    function extendSegment(p1, p2, chartW, chartH, extL, extR) {
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const len = Math.hypot(dx, dy);
        if (len < 0.001) return { a: p1, b: p2 };
        const ux = dx / len;
        const uy = dy / len;
        const reach = Math.hypot(chartW, chartH) + 400;
        return {
            a: extL ? { x: p1.x - ux * reach, y: p1.y - uy * reach } : p1,
            b: extR ? { x: p2.x + ux * reach, y: p2.y + uy * reach } : p2
        };
    }

    const ParallelChannel = {
        type: 'parallelChannel',
        name: 'Parallel Channel',
        minPoints: 2,

        createDefault(p1, p2) {
            const p1Price = Number(p1.price) || 100;
            const p2Price = p2 ? Number(p2.price) : p1Price;
            const offset = Math.max(0.5, +(Math.abs(p2Price - p1Price) * 0.35 || p1Price * 0.03).toFixed(2));
            return {
                type: 'parallelChannel',
                points: [
                    { time: p1.time, price: +p1Price.toFixed(2) },
                    { time: (p2 && p2.time != null) ? p2.time : p1.time, price: +p2Price.toFixed(2) },
                    { time: p1.time, price: +(p1Price + offset).toFixed(2) }
                ],
                text: '',
                style: {
                    color: '#38bdf8',
                    fillColor: 'rgba(56, 189, 248, 0.12)',
                    fillOpacity: 0.12,
                    lineWidth: 1.5,
                    lineStyle: 'solid',
                    extendLeft: false,
                    extendRight: false,
                    fontSize: 11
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

            const p3Data = drawing.points[2] || {
                time: p1Data.time,
                price: Number(p1Data.price) * 1.03
            };
            const y3 = Coordinates.priceToY(series, p3Data.price);
            if (y3 === null) return;

            const dy = y3 - p1.y;
            const chartW = mediaSize?.width || ctx.canvas?.width || 1600;
            const chartH = mediaSize?.height || ctx.canvas?.height || 900;
            const extL = Boolean(drawing.style?.extendLeft);
            const extR = Boolean(drawing.style?.extendRight);

            const segTop = extendSegment(p1, p2, chartW, chartH, extL, extR);
            const segBot = extendSegment(
                { x: p1.x, y: p1.y + dy },
                { x: p2.x, y: p2.y + dy },
                chartW, chartH, extL, extR
            );
            const segMid = extendSegment(
                { x: p1.x, y: p1.y + dy / 2 },
                { x: p2.x, y: p2.y + dy / 2 },
                chartW, chartH, extL, extR
            );

            const color = drawing.style?.color || '#38bdf8';
            const fillOpacity = drawing.style?.fillOpacity;
            const fillColor = (typeof fillOpacity === 'number' && isFinite(fillOpacity))
                ? Coordinates.toRgba(color, fillOpacity)
                : (drawing.style?.fillColor || Coordinates.toRgba(color, 0.12));
            const lineWidth = drawing.style?.lineWidth || 1.5;
            const lineStyle = drawing.style?.lineStyle || 'solid';
            const pal = Coordinates.getThemePalette();

            const drawBg = layer === 'all' || layer === 'background';
            const drawFg = layer === 'all' || layer === 'foreground';

            ctx.save();

            if (drawBg) {
                ctx.beginPath();
                ctx.moveTo(segTop.a.x, segTop.a.y);
                ctx.lineTo(segTop.b.x, segTop.b.y);
                ctx.lineTo(segBot.b.x, segBot.b.y);
                ctx.lineTo(segBot.a.x, segBot.a.y);
                ctx.closePath();
                ctx.fillStyle = fillColor;
                ctx.fill();
            }

            if (drawFg) {
                if (isHovered || isSelected) {
                    ctx.beginPath();
                    ctx.strokeStyle = Coordinates.toRgba(color, isSelected ? 0.22 : 0.16);
                    ctx.lineWidth = lineWidth + 5;
                    ctx.setLineDash([]);
                    ctx.moveTo(segTop.a.x, segTop.a.y);
                    ctx.lineTo(segTop.b.x, segTop.b.y);
                    ctx.moveTo(segBot.a.x, segBot.a.y);
                    ctx.lineTo(segBot.b.x, segBot.b.y);
                    ctx.stroke();
                }

                // Primary & parallel edges
                ctx.strokeStyle = color;
                ctx.lineWidth = lineWidth;
                if (lineStyle === 'dashed') ctx.setLineDash([6, 4]);
                else if (lineStyle === 'dotted') ctx.setLineDash([2, 3]);
                else ctx.setLineDash([]);

                ctx.beginPath();
                ctx.moveTo(segTop.a.x, segTop.a.y);
                ctx.lineTo(segTop.b.x, segTop.b.y);
                ctx.moveTo(segBot.a.x, segBot.a.y);
                ctx.lineTo(segBot.b.x, segBot.b.y);
                ctx.stroke();

                // Dashed median centerline
                ctx.beginPath();
                ctx.setLineDash([4, 4]);
                ctx.lineWidth = 1;
                ctx.globalAlpha = 0.7;
                ctx.moveTo(segMid.a.x, segMid.a.y);
                ctx.lineTo(segMid.b.x, segMid.b.y);
                ctx.stroke();
                ctx.globalAlpha = 1;
                ctx.setLineDash([]);

                // Inline Channel Label
                if (drawing.text && String(drawing.text).trim()) {
                    const label = String(drawing.text).trim();
                    const fontSize = drawing.style?.fontSize || 11;
                    const midX = (p1.x + p2.x) / 2;
                    const midY = (p1.y + p2.y) / 2 + dy / 2;
                    ctx.font = `600 ${fontSize}px "Plus Jakarta Sans", -apple-system, sans-serif`;
                    const tw = ctx.measureText(label).width;
                    const boxW = tw + 14;
                    const boxH = fontSize + 7;
                    ctx.fillStyle = pal.badgeBg;
                    ctx.strokeStyle = Coordinates.toRgba(color, 0.5);
                    ctx.lineWidth = 1;
                    ctx.beginPath();
                    if (typeof ctx.roundRect === 'function') {
                        ctx.roundRect(midX - boxW / 2, midY - boxH / 2, boxW, boxH, 4);
                    } else {
                        ctx.rect(midX - boxW / 2, midY - boxH / 2, boxW, boxH);
                    }
                    ctx.fill();
                    ctx.stroke();
                    ctx.fillStyle = color;
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(label, midX, midY);
                }

                if (isSelected) {
                    const p1b = { x: p1.x, y: p1.y + dy };
                    const p2b = { x: p2.x, y: p2.y + dy };
                    const widthHandle = { x: (p1b.x + p2b.x) / 2, y: (p1b.y + p2b.y) / 2 };
                    [p1, p2, widthHandle].forEach((pt, idx) => {
                        if (isHovered) {
                            ctx.beginPath();
                            ctx.arc(pt.x, pt.y, 8.5, 0, Math.PI * 2);
                            ctx.fillStyle = Coordinates.toRgba(idx === 2 ? '#f59e0b' : color, 0.22);
                            ctx.fill();
                        }
                        ctx.beginPath();
                        ctx.arc(pt.x, pt.y, 5, 0, Math.PI * 2);
                        ctx.fillStyle = pal.handleFill;
                        ctx.fill();
                        ctx.strokeStyle = idx === 2 ? '#f59e0b' : color;
                        ctx.lineWidth = 2;
                        ctx.stroke();
                    });
                }
            }

            ctx.restore();
        },

        hitTest(drawing, chart, series, x, y) {
            if (!drawing.points || drawing.points.length < 3) return null;
            const p1 = Coordinates.chartPointToCoordinate(chart, series, drawing.points[0]);
            const p2 = Coordinates.chartPointToCoordinate(chart, series, drawing.points[1]);
            const y3 = Coordinates.priceToY(series, drawing.points[2].price);
            if (!p1 || !p2 || y3 === null) return null;

            const dy = y3 - p1.y;
            const p1b = { x: p1.x, y: p1.y + dy };
            const p2b = { x: p2.x, y: p2.y + dy };
            const widthHandle = { x: (p1b.x + p2b.x) / 2, y: (p1b.y + p2b.y) / 2 };

            if (Math.hypot(x - p1.x, y - p1.y) <= 10) return { type: 'handle', index: 0, cursor: 'crosshair' };
            if (Math.hypot(x - p2.x, y - p2.y) <= 10) return { type: 'handle', index: 1, cursor: 'crosshair' };
            if (Math.hypot(x - widthHandle.x, y - widthHandle.y) <= 10) return { type: 'handle', index: 2, cursor: 'ns-resize' };

            const segTop = extendSegment(p1, p2, 3000, 2000, Boolean(drawing.style?.extendLeft), Boolean(drawing.style?.extendRight));
            const segBot = extendSegment(p1b, p2b, 3000, 2000, Boolean(drawing.style?.extendLeft), Boolean(drawing.style?.extendRight));

            const distToSeg = (ax, ay, bx, by) => {
                const dx = bx - ax;
                const ddy = by - ay;
                const l2 = dx * dx + ddy * ddy;
                if (l2 === 0) return Math.hypot(x - ax, y - ay);
                const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * ddy) / l2));
                return Math.hypot(x - (ax + t * dx), y - (ay + t * ddy));
            };

            if (distToSeg(segTop.a.x, segTop.a.y, segTop.b.x, segTop.b.y) <= 7 ||
                distToSeg(segBot.a.x, segBot.a.y, segBot.b.x, segBot.b.y) <= 7) {
                return { type: 'body', cursor: 'move' };
            }

            const minX = Math.min(segTop.a.x, segTop.b.x);
            const maxX = Math.max(segTop.a.x, segTop.b.x);
            if (x >= minX && x <= maxX && Math.abs(p2.x - p1.x) > 0.001) {
                const t = (x - p1.x) / (p2.x - p1.x);
                const yTopLine = p1.y + t * (p2.y - p1.y);
                const yBotLine = yTopLine + dy;
                if (y >= Math.min(yTopLine, yBotLine) && y <= Math.max(yTopLine, yBotLine)) {
                    return { type: 'body', cursor: 'move' };
                }
            }
            return null;
        }
    };

    global.ChartDrawings.Tools.ParallelChannel = ParallelChannel;
})(typeof window !== 'undefined' ? window : globalThis);
