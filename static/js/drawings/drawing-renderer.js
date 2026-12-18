/**
 * DrawingRenderer: Central rendering engine
 * Coordinates dual-layer rendering ('bottom' fills / 'top' geometry),
 * hover halos, multi-point/freehand previews, OHLC magnet snap rings,
 * and live monospace Coordinate HUD readouts.
 */
(function (global) {
    'use strict';

    global.ChartDrawings = global.ChartDrawings || {};

    const Coordinates = global.ChartDrawings.Coordinates;

    class DrawingRenderer {
        constructor(manager) {
            this.manager = manager;
        }

        render(ctx, mediaSize, options = {}) {
            if (!ctx || !this.manager) return;

            const chart = this.manager.chart;
            const series = this.manager.series;
            if (!chart || !series) return;

            const activeTf = this.manager.store.timeframe;
            const drawings = this.manager.store.getVisibleDrawings(activeTf);
            const hideSel = Boolean(options && options.hideSelection);
            const selectedId = hideSel ? null : this.manager.selectedDrawingId;
            const interaction = this.manager.interaction;
            const hoveredId = (!hideSel && interaction) ? interaction.hoveredDrawingId : null;
            const layer = (options && options.layer) || 'all';

            ctx.save();

            // 1. Render all visible committed drawings in Z-order
            if (!this.manager.hideAllDrawings) {
                for (let i = 0; i < drawings.length; i++) {
                    const drawing = drawings[i];
                    const tool = this.getTool(drawing.type);
                    if (!tool) continue;

                    const isSelected = !hideSel && (drawing.id === selectedId);
                    const isHovered = !hideSel && (drawing.id === hoveredId);
                    tool.render(ctx, drawing, chart, series, isSelected, null, mediaSize, layer, isHovered);
                }
            }

            // 2. Render active drawing in-progress preview (skipped during snapshot exports)
            const skipPreview = Boolean(options && options.skipPreview);
            if (!skipPreview && interaction && interaction.isInProgress()) {
                const preview = interaction.getPreviewState();
                if (preview && preview.toolType) {
                    const tool = this.getTool(preview.toolType);
                    if (tool) {
                        let tempDrawing = null;
                        if (preview.toolType === 'brush' || preview.toolType === 'highlighter') {
                            if (preview.points && preview.points.length >= 2) {
                                tempDrawing = tool.createDefault(preview.points);
                            }
                        } else if (preview.toolType === 'path') {
                            if (preview.points && preview.points.length >= 1) {
                                tempDrawing = tool.createDefault(preview.points);
                            }
                        } else if (preview.p1) {
                            tempDrawing = tool.createDefault(preview.p1, preview.currentPoint);
                        }

                        if (tempDrawing) {
                            const preset = this.manager.store.getToolPreset(preview.toolType);
                            if (preset) tempDrawing.style = { ...(tempDrawing.style || {}), ...preset };
                            const previewTip = (preview.toolType === 'brush' || preview.toolType === 'highlighter')
                                ? null
                                : preview.currentPoint;
                            tool.render(ctx, tempDrawing, chart, series, false, previewTip, mediaSize, layer, false);
                        }
                    }
                }
            }

            // 3. Foreground Canvas Feedback: Magnet Snap Ring + Live Coordinate HUD
            if (!skipPreview && (layer === 'all' || layer === 'foreground') && interaction) {
                this.renderFeedbackOverlay(ctx, mediaSize, interaction);
            }

            ctx.restore();
        }

        renderFeedbackOverlay(ctx, mediaSize, interaction) {
            const state = interaction.state;
            const isDrawing = state === 'DRAWING';
            const isManipulating = state === 'MOVING' || state === 'RESIZING';
            if (!isDrawing && !isManipulating) return;

            const pal = Coordinates.getThemePalette();

            // 3a. OHLC Magnet Snap Target Ring
            const snap = interaction.lastSnapInfo;
            if (snap && snap.snapped && snap.x != null && snap.y != null) {
                ctx.save();
                ctx.beginPath();
                ctx.arc(snap.x, snap.y, 7.5, 0, Math.PI * 2);
                ctx.strokeStyle = '#f59e0b';
                ctx.lineWidth = 1.75;
                ctx.stroke();

                ctx.beginPath();
                ctx.arc(snap.x, snap.y, 2.5, 0, Math.PI * 2);
                ctx.fillStyle = '#f59e0b';
                ctx.fill();

                if (snap.label) {
                    ctx.font = '700 9.5px "IBM Plex Mono", ui-monospace, monospace';
                    ctx.fillStyle = '#f59e0b';
                    ctx.textAlign = 'left';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(snap.label, snap.x + 11, snap.y);
                }
                ctx.restore();
            }

            // 3b. Live Monospace Coordinate HUD while placing or dragging
            const px = interaction.lastCursorPixel;
            const pt = interaction.lastCursorChartPoint;
            const showHud = Boolean(px && pt && (isManipulating || (isDrawing && (interaction.p1 || (interaction.pathPoints && interaction.pathPoints.length)))));
            if (!showHud) return;

            const parts = [`₹${Number(pt.price).toFixed(2)}`];
            const dateStr = Coordinates.formatTimeLabel(pt.time);
            if (dateStr) parts.push(dateStr);

            // Span delta if p1 exists
            const anchor = interaction.p1 || (interaction.pathPoints && interaction.pathPoints[interaction.pathPoints.length - 1]);
            if (anchor && Number(anchor.price) > 0 && isDrawing) {
                const diff = Number(pt.price) - Number(anchor.price);
                const pct = (diff / Number(anchor.price)) * 100;
                const sign = diff >= 0 ? '+' : '';
                parts.push(`${sign}${pct.toFixed(2)}%`);
            }

            const hudText = parts.join(' · ');
            ctx.save();
            ctx.font = '600 10.5px "IBM Plex Mono", ui-monospace, monospace';
            const tw = ctx.measureText(hudText).width;
            const boxW = tw + 16;
            const boxH = 22;
            const maxW = mediaSize?.width || 1200;
            const maxH = mediaSize?.height || 600;

            let hx = px.x + 16;
            let hy = px.y + 16;
            if (hx + boxW > maxW - 68) hx = Math.max(8, px.x - boxW - 14);
            if (hy + boxH > maxH - 28) hy = Math.max(8, px.y - boxH - 12);

            ctx.fillStyle = pal.hudBg;
            ctx.strokeStyle = pal.hudBorder;
            ctx.lineWidth = 1;
            ctx.beginPath();
            if (typeof ctx.roundRect === 'function') {
                ctx.roundRect(hx, hy, boxW, boxH, 5);
            } else {
                ctx.rect(hx, hy, boxW, boxH);
            }
            ctx.fill();
            ctx.stroke();

            ctx.fillStyle = pal.hudText;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(hudText, hx + 8, hy + boxH / 2);
            ctx.restore();
        }

        getTool(type) {
            const tools = global.ChartDrawings.Tools || {};
            switch (type) {
                case 'trendLine': return tools.TrendLine;
                case 'ray': return tools.Ray;
                case 'extendedLine': return tools.ExtendedLine;
                case 'arrow': return tools.Arrow;
                case 'horizontalLine': return tools.HorizontalLine;
                case 'horizontalRay': return tools.HorizontalRay;
                case 'verticalLine': return tools.VerticalLine;
                case 'parallelChannel': return tools.ParallelChannel;
                case 'fibRetracement': return tools.FibRetracement;
                case 'arc': return tools.Arc;
                case 'path': return tools.Path;
                case 'longPosition': return tools.LongPosition;
                case 'shortPosition': return tools.ShortPosition;
                case 'measure': return tools.Measure;
                case 'rectangle': return tools.Rectangle;
                case 'brush': return tools.Brush;
                case 'highlighter': return tools.Highlighter;
                case 'text': return tools.Text;
                case 'callout': return tools.Callout;
                default: return null;
            }
        }
    }

    global.ChartDrawings.DrawingRenderer = DrawingRenderer;
})(typeof window !== 'undefined' ? window : globalThis);
