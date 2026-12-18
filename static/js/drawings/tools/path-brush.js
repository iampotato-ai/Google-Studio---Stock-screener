/**
 * Multi-Point, Freehand & Pattern Tools:
 *  - Path: Multi-segment polyline with arrowheads on final leg (Elliott / VCP swings)
 *  - Brush: Smooth quadratic-interpolated freehand pen
 *  - Highlighter: Wide translucent marker rendered behind candles
 *  - Arc: Saucer / Cup & Handle parabolic curve with midpoint curvature handle
 */
(function (global) {
    'use strict';

    global.ChartDrawings = global.ChartDrawings || {};
    global.ChartDrawings.Tools = global.ChartDrawings.Tools || {};

    const Coordinates = global.ChartDrawings.Coordinates;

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
            ctx.arc(x, y, 8.5, 0, Math.PI * 2);
            ctx.fillStyle = Coordinates.toRgba(color, 0.22);
            ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(x, y, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = pal.handleFill;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = color;
        ctx.stroke();
        ctx.restore();
    }

    // ==================== 1. PATH (Multi-vertex Polyline) ====================
    const PathTool = {
        type: 'path',
        name: 'Path / Wave',
        minPoints: -1, // Multi-point until double-click or Enter/Esc

        createDefault(p1, p2) {
            const pts = Array.isArray(p1) ? p1 : (p2 ? [p1, p2] : [p1]);
            return {
                type: 'path',
                points: pts,
                style: {
                    color: '#38bdf8',
                    lineWidth: 2,
                    lineStyle: 'solid'
                }
            };
        },

        render(ctx, drawing, chart, series, isSelected, previewPoint = null, mediaSize = null, layer = 'all', isHovered = false) {
            if (layer === 'background') return;
            const rawPts = drawing.points ? [...drawing.points] : [];
            if (previewPoint) rawPts.push(previewPoint);
            if (rawPts.length < 2) return;

            const coords = rawPts
                .map(pt => Coordinates.chartPointToCoordinate(chart, series, pt))
                .filter(Boolean);
            if (coords.length < 2) return;

            const color = drawing.style?.color || '#38bdf8';
            const lineWidth = drawing.style?.lineWidth || 2;
            const pal = Coordinates.getThemePalette();

            ctx.save();
            ctx.lineJoin = 'round';
            ctx.lineCap = 'round';

            if (isHovered || isSelected) {
                ctx.beginPath();
                ctx.strokeStyle = Coordinates.toRgba(color, 0.22);
                ctx.lineWidth = lineWidth + 6;
                ctx.moveTo(coords[0].x, coords[0].y);
                for (let i = 1; i < coords.length; i++) ctx.lineTo(coords[i].x, coords[i].y);
                ctx.stroke();
            }

            ctx.strokeStyle = color;
            ctx.lineWidth = lineWidth;
            if (drawing.style?.lineStyle === 'dashed') ctx.setLineDash([6, 4]);
            else if (drawing.style?.lineStyle === 'dotted') ctx.setLineDash([2, 3]);
            else ctx.setLineDash([]);

            ctx.beginPath();
            ctx.moveTo(coords[0].x, coords[0].y);
            for (let i = 1; i < coords.length; i++) {
                ctx.lineTo(coords[i].x, coords[i].y);
            }
            ctx.stroke();

            // Directional arrowhead on final leg
            const a = coords[coords.length - 2];
            const b = coords[coords.length - 1];
            if (Math.hypot(b.x - a.x, b.y - a.y) > 8) {
                const ang = Math.atan2(b.y - a.y, b.x - a.x);
                const hl = Math.max(9, lineWidth * 3.5 + 4);
                ctx.setLineDash([]);
                ctx.fillStyle = color;
                ctx.beginPath();
                ctx.moveTo(b.x, b.y);
                ctx.lineTo(b.x - hl * Math.cos(ang - Math.PI / 6.5), b.y - hl * Math.sin(ang - Math.PI / 6.5));
                ctx.lineTo(b.x - hl * 0.72 * Math.cos(ang), b.y - hl * 0.72 * Math.sin(ang));
                ctx.lineTo(b.x - hl * Math.cos(ang + Math.PI / 6.5), b.y - hl * Math.sin(ang + Math.PI / 6.5));
                ctx.closePath();
                ctx.fill();
            }

            // Vertex dots on selected or while previewing
            if (isSelected || previewPoint) {
                coords.forEach(c => renderHandle(ctx, c.x, c.y, color, pal, isHovered));
            }

            ctx.restore();
        },

        hitTest(drawing, chart, series, x, y, tolerance = 7) {
            if (!drawing.points || drawing.points.length < 2) return false;
            const coords = drawing.points.map(pt => Coordinates.chartPointToCoordinate(chart, series, pt));
            for (let i = 0; i < coords.length; i++) {
                const c = coords[i];
                if (c && Math.hypot(x - c.x, y - c.y) <= tolerance + 3) {
                    return { type: 'handle', index: i, cursor: 'crosshair' };
                }
            }
            for (let i = 0; i < coords.length - 1; i++) {
                const a = coords[i];
                const b = coords[i + 1];
                if (a && b && distToSegment(x, y, a.x, a.y, b.x, b.y) <= tolerance) {
                    return { type: 'body', cursor: 'move' };
                }
            }
            return false;
        }
    };

    // ==================== 2. BRUSH & HIGHLIGHTER ====================
    function makeFreehandTool(isHighlighter) {
        const typeKey = isHighlighter ? 'highlighter' : 'brush';
        const defaultColor = isHighlighter ? '#f59e0b' : '#38bdf8';
        const defaultWidth = isHighlighter ? 14 : 2.5;

        return {
            type: typeKey,
            name: isHighlighter ? 'Highlighter' : 'Brush',
            minPoints: 0, // Freehand stroke

            createDefault(points) {
                const pts = Array.isArray(points) ? points : (points ? [points] : []);
                return {
                    type: typeKey,
                    points: pts,
                    style: {
                        color: defaultColor,
                        lineWidth: defaultWidth,
                        lineStyle: 'solid',
                        fillOpacity: isHighlighter ? 0.28 : 1
                    }
                };
            },

            render(ctx, drawing, chart, series, isSelected, previewPoint = null, mediaSize = null, layer = 'all', isHovered = false) {
                // Highlighter sits behind candles ('background'); Brush sits above ('foreground')
                if (isHighlighter && layer === 'foreground' && !isSelected) return;
                if (!isHighlighter && layer === 'background') return;

                const pts = drawing.points || [];
                if (pts.length < 2) return;

                const coords = pts
                    .map(pt => Coordinates.chartPointToCoordinate(chart, series, pt))
                    .filter(Boolean);
                if (coords.length < 2) return;

                const color = drawing.style?.color || defaultColor;
                const width = drawing.style?.lineWidth || defaultWidth;
                const alpha = isHighlighter ? (drawing.style?.fillOpacity ?? 0.28) : 1;
                const pal = Coordinates.getThemePalette();

                ctx.save();
                ctx.lineCap = 'round';
                ctx.lineJoin = 'round';

                const traceSmooth = () => {
                    ctx.beginPath();
                    ctx.moveTo(coords[0].x, coords[0].y);
                    for (let i = 1; i < coords.length - 1; i++) {
                        const xc = (coords[i].x + coords[i + 1].x) / 2;
                        const yc = (coords[i].y + coords[i + 1].y) / 2;
                        ctx.quadraticCurveTo(coords[i].x, coords[i].y, xc, yc);
                    }
                    const last = coords[coords.length - 1];
                    ctx.lineTo(last.x, last.y);
                };

                if ((isHighlighter && (layer === 'background' || layer === 'all')) || (!isHighlighter && (layer === 'foreground' || layer === 'all'))) {
                    if (isHovered && !isHighlighter) {
                        traceSmooth();
                        ctx.strokeStyle = Coordinates.toRgba(color, 0.22);
                        ctx.lineWidth = width + 6;
                        ctx.stroke();
                    }
                    traceSmooth();
                    ctx.strokeStyle = isHighlighter ? Coordinates.toRgba(color, alpha) : color;
                    ctx.lineWidth = isHighlighter ? Math.max(10, width * 4) : width;
                    ctx.stroke();
                }

                if (isSelected && (layer === 'foreground' || layer === 'all')) {
                    renderHandle(ctx, coords[0].x, coords[0].y, color, pal, isHovered);
                    renderHandle(ctx, coords[coords.length - 1].x, coords[coords.length - 1].y, color, pal, isHovered);
                }

                ctx.restore();
            },

            hitTest(drawing, chart, series, x, y, tolerance = 8) {
                if (!drawing.points || drawing.points.length < 2) return false;
                const coords = drawing.points.map(pt => Coordinates.chartPointToCoordinate(chart, series, pt));
                const hitTol = isHighlighter ? Math.max(tolerance, 14) : tolerance;
                for (let i = 0; i < coords.length - 1; i++) {
                    const a = coords[i];
                    const b = coords[i + 1];
                    if (a && b && distToSegment(x, y, a.x, a.y, b.x, b.y) <= hitTol) {
                        return { type: 'body', cursor: 'move' };
                    }
                }
                return false;
            }
        };
    }

    // ==================== 3. ARC / CUP CURVE ====================
    const ArcTool = {
        type: 'arc',
        name: 'Cup / Arc Curve',
        minPoints: 2,

        createDefault(p1, p2) {
            const pr1 = Number(p1.price) || 100;
            const pr2 = p2 ? Number(p2.price) : pr1;
            const midPrice = (pr1 + pr2) / 2;
            const sag = Math.max(Math.abs(pr2 - pr1) * 0.45, midPrice * 0.06);
            return {
                type: 'arc',
                points: [
                    p1,
                    p2 || p1,
                    { time: (p2 && p2.time != null) ? p2.time : p1.time, price: +(midPrice - sag).toFixed(2) }
                ],
                text: '',
                style: {
                    color: '#06b6d4',
                    fillColor: 'rgba(6, 182, 212, 0.10)',
                    fillOpacity: 0.10,
                    lineWidth: 2,
                    lineStyle: 'solid'
                }
            };
        },

        getCurveGeometry(p1, p2, yApex) {
            const mx = (p1.x + p2.x) / 2;
            const my = (p1.y + p2.y) / 2;
            // For a quadratic Bezier B(0.5) = 0.25*P1 + 0.5*C + 0.25*P2 => Cy = 2*apexY - my
            const cx = mx;
            const cy = 2 * yApex - my;
            return { cx, cy, apex: { x: mx, y: yApex } };
        },

        render(ctx, drawing, chart, series, isSelected, previewPoint = null, mediaSize = null, layer = 'all', isHovered = false) {
            const p1Data = drawing.points[0];
            const p2Data = previewPoint || drawing.points[1];
            if (!p1Data || !p2Data) return;

            const p1 = Coordinates.chartPointToCoordinate(chart, series, p1Data);
            const p2 = Coordinates.chartPointToCoordinate(chart, series, p2Data);
            if (!p1 || !p2) return;

            let yApex;
            if (!previewPoint && drawing.points[2]) {
                yApex = Coordinates.priceToY(series, drawing.points[2].price);
            }
            if (yApex == null || !isFinite(yApex)) {
                const spanX = Math.abs(p2.x - p1.x);
                yApex = Math.max(p1.y, p2.y) + Math.max(28, spanX * 0.28);
            }

            const { cx, cy, apex } = this.getCurveGeometry(p1, p2, yApex);
            const color = drawing.style?.color || '#06b6d4';
            const fillOpacity = drawing.style?.fillOpacity ?? 0.10;
            const lineWidth = drawing.style?.lineWidth || 2;
            const pal = Coordinates.getThemePalette();

            const drawBg = layer === 'all' || layer === 'background';
            const drawFg = layer === 'all' || layer === 'foreground';

            ctx.save();

            if (drawBg) {
                ctx.beginPath();
                ctx.moveTo(p1.x, p1.y);
                ctx.quadraticCurveTo(cx, cy, p2.x, p2.y);
                ctx.closePath();
                ctx.fillStyle = Coordinates.toRgba(color, fillOpacity);
                ctx.fill();
            }

            if (drawFg) {
                if (isHovered || isSelected) {
                    ctx.beginPath();
                    ctx.moveTo(p1.x, p1.y);
                    ctx.quadraticCurveTo(cx, cy, p2.x, p2.y);
                    ctx.strokeStyle = Coordinates.toRgba(color, 0.24);
                    ctx.lineWidth = lineWidth + 6;
                    ctx.stroke();
                }

                // Dashed rim baseline
                ctx.beginPath();
                ctx.setLineDash([4, 4]);
                ctx.strokeStyle = Coordinates.toRgba(color, 0.42);
                ctx.lineWidth = 1;
                ctx.moveTo(p1.x, p1.y);
                ctx.lineTo(p2.x, p2.y);
                ctx.stroke();

                // Main Arc Curve
                ctx.beginPath();
                if (drawing.style?.lineStyle === 'dashed') ctx.setLineDash([6, 4]);
                else if (drawing.style?.lineStyle === 'dotted') ctx.setLineDash([2, 3]);
                else ctx.setLineDash([]);
                ctx.strokeStyle = color;
                ctx.lineWidth = lineWidth;
                ctx.moveTo(p1.x, p1.y);
                ctx.quadraticCurveTo(cx, cy, p2.x, p2.y);
                ctx.stroke();

                // Optional inline label
                if (drawing.text && String(drawing.text).trim()) {
                    const lbl = String(drawing.text).trim();
                    ctx.setLineDash([]);
                    ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
                    const tw = ctx.measureText(lbl).width;
                    ctx.fillStyle = pal.badgeBg;
                    ctx.strokeStyle = Coordinates.toRgba(color, 0.5);
                    ctx.lineWidth = 1;
                    ctx.beginPath();
                    if (typeof ctx.roundRect === 'function') {
                        ctx.roundRect(apex.x - tw / 2 - 7, apex.y + 6, tw + 14, 20, 4);
                    } else {
                        ctx.rect(apex.x - tw / 2 - 7, apex.y + 6, tw + 14, 20);
                    }
                    ctx.fill();
                    ctx.stroke();
                    ctx.fillStyle = color;
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(lbl, apex.x, apex.y + 16);
                }

                if (isSelected) {
                    renderHandle(ctx, p1.x, p1.y, color, pal, isHovered);
                    renderHandle(ctx, p2.x, p2.y, color, pal, isHovered);
                    renderHandle(ctx, apex.x, apex.y, '#f59e0b', pal, isHovered);
                }
            }

            ctx.restore();
        },

        hitTest(drawing, chart, series, x, y, tolerance = 8) {
            if (!drawing.points || drawing.points.length < 2) return false;
            const p1 = Coordinates.chartPointToCoordinate(chart, series, drawing.points[0]);
            const p2 = Coordinates.chartPointToCoordinate(chart, series, drawing.points[1]);
            if (!p1 || !p2) return false;

            const yApex = drawing.points[2]
                ? Coordinates.priceToY(series, drawing.points[2].price)
                : Math.max(p1.y, p2.y) + 32;
            const { cx, cy, apex } = this.getCurveGeometry(p1, p2, yApex ?? p1.y);

            if (Math.hypot(x - p1.x, y - p1.y) <= tolerance + 3) return { type: 'handle', index: 0, cursor: 'crosshair' };
            if (Math.hypot(x - p2.x, y - p2.y) <= tolerance + 3) return { type: 'handle', index: 1, cursor: 'crosshair' };
            if (Math.hypot(x - apex.x, y - apex.y) <= tolerance + 3) return { type: 'handle', index: 2, cursor: 'ns-resize' };

            // Sample quadratic curve segments
            const steps = 20;
            let prev = p1;
            for (let i = 1; i <= steps; i++) {
                const t = i / steps;
                const mt = 1 - t;
                const cur = {
                    x: mt * mt * p1.x + 2 * mt * t * cx + t * t * p2.x,
                    y: mt * mt * p1.y + 2 * mt * t * cy + t * t * p2.y
                };
                if (distToSegment(x, y, prev.x, prev.y, cur.x, cur.y) <= tolerance) {
                    return { type: 'body', cursor: 'move' };
                }
                prev = cur;
            }
            if (distToSegment(x, y, p1.x, p1.y, p2.x, p2.y) <= tolerance) {
                return { type: 'body', cursor: 'move' };
            }
            return false;
        }
    };

    global.ChartDrawings.Tools.Path = PathTool;
    global.ChartDrawings.Tools.Brush = makeFreehandTool(false);
    global.ChartDrawings.Tools.Highlighter = makeFreehandTool(true);
    global.ChartDrawings.Tools.Arc = ArcTool;
})(typeof window !== 'undefined' ? window : globalThis);
