/**
 * PositionBox Tools: Institutional Long & Short Position Risk-Reward Boxes
 * Supports custom fillOpacity, hover glow halo, inline plan label, and Daylight/Dark theme contrast.
 */
(function (global) {
    'use strict';

    global.ChartDrawings = global.ChartDrawings || {};
    global.ChartDrawings.Tools = global.ChartDrawings.Tools || {};

    const Coordinates = global.ChartDrawings.Coordinates;

    function createPositionTool(direction) {
        const isLong = direction === 'long';
        const typeKey = isLong ? 'longPosition' : 'shortPosition';

        return {
            type: typeKey,
            name: isLong ? 'Long Position (R:R)' : 'Short Position (R:R)',
            minPoints: 2,

            createDefault(p1, p2) {
                const entry = Number(p1.price) || 100;
                const dragPrice = p2 ? Number(p2.price) : entry;
                const endTime = (p2 && p2.time != null) ? p2.time : p1.time;

                let stopPrice;
                let targetPrice;
                const defaultRisk = Math.max(0.5, +(entry * 0.03).toFixed(2));

                if (isLong) {
                    if (dragPrice < entry - 0.05) {
                        stopPrice = +dragPrice.toFixed(2);
                        targetPrice = +(entry + (entry - stopPrice) * 2).toFixed(2);
                    } else if (dragPrice > entry + 0.05) {
                        targetPrice = +dragPrice.toFixed(2);
                        stopPrice = +(entry - (targetPrice - entry) * 0.5).toFixed(2);
                    } else {
                        stopPrice = +(entry - defaultRisk).toFixed(2);
                        targetPrice = +(entry + defaultRisk * 2).toFixed(2);
                    }
                } else {
                    if (dragPrice > entry + 0.05) {
                        stopPrice = +dragPrice.toFixed(2);
                        targetPrice = +(entry - (stopPrice - entry) * 2).toFixed(2);
                    } else if (dragPrice < entry - 0.05) {
                        targetPrice = +dragPrice.toFixed(2);
                        stopPrice = +(entry + (entry - targetPrice) * 0.5).toFixed(2);
                    } else {
                        stopPrice = +(entry + defaultRisk).toFixed(2);
                        targetPrice = +(entry - defaultRisk * 2).toFixed(2);
                    }
                }

                return {
                    type: typeKey,
                    direction,
                    points: [
                        { time: p1.time, price: +entry.toFixed(2) },
                        { time: endTime, price: targetPrice },
                        { time: p1.time, price: stopPrice }
                    ],
                    text: '',
                    style: {
                        color: isLong ? '#10b981' : '#ef4444',
                        fillOpacity: 0.14,
                        lineWidth: 1.5,
                        lineStyle: 'solid',
                        showPriceTag: true
                    }
                };
            },

            render(ctx, drawing, chart, series, isSelected, previewPoint = null, mediaSize = null, layer = 'all', isHovered = false) {
                if (!drawing.points || drawing.points.length < 2) return;
                const pEntryData = drawing.points[0];
                const pTargetData = previewPoint || drawing.points[1];
                const pStopData = drawing.points[2] || {
                    time: pEntryData.time,
                    price: isLong ? pEntryData.price * 0.97 : pEntryData.price * 1.03
                };

                const pEntry = Coordinates.chartPointToCoordinate(chart, series, pEntryData);
                const pTarget = Coordinates.chartPointToCoordinate(chart, series, pTargetData);
                const yStop = Coordinates.priceToY(series, pStopData.price);
                if (!pEntry || !pTarget || yStop === null) return;

                const leftX = Math.min(pEntry.x, pTarget.x);
                const rightX = Math.max(pEntry.x, pTarget.x, leftX + 90);
                const width = Math.max(90, rightX - leftX);
                const yEntry = pEntry.y;
                const yTarget = pTarget.y;

                const entryPrice = Number(pEntryData.price) || 0;
                const targetPrice = Number(pTargetData.price) || 0;
                const stopPrice = Number(pStopData.price) || 0;

                const rewardDiff = isLong ? (targetPrice - entryPrice) : (entryPrice - targetPrice);
                const riskDiff = isLong ? (entryPrice - stopPrice) : (stopPrice - entryPrice);
                const rewardPct = entryPrice > 0 ? (rewardDiff / entryPrice) * 100 : 0;
                const riskPct = entryPrice > 0 ? (riskDiff / entryPrice) * 100 : 0;
                const rr = riskDiff > 0 ? (rewardDiff / riskDiff) : 0;

                const rwTop = Math.min(yEntry, yTarget);
                const rwH = Math.abs(yTarget - yEntry);
                const rkTop = Math.min(yEntry, yStop);
                const rkH = Math.abs(yStop - yEntry);

                const fillAlpha = (typeof drawing.style?.fillOpacity === 'number' && isFinite(drawing.style.fillOpacity))
                    ? drawing.style.fillOpacity
                    : 0.14;
                const pal = Coordinates.getThemePalette();

                const drawBg = layer === 'all' || layer === 'background';
                const drawFg = layer === 'all' || layer === 'foreground';

                ctx.save();

                if (drawBg) {
                    ctx.fillStyle = `rgba(16, 185, 129, ${fillAlpha})`;
                    ctx.fillRect(leftX, rwTop, width, Math.max(1, rwH));
                    ctx.fillStyle = `rgba(239, 68, 68, ${fillAlpha})`;
                    ctx.fillRect(leftX, rkTop, width, Math.max(1, rkH));
                }

                if (drawFg) {
                    if (isHovered || isSelected) {
                        const allTop = Math.min(rwTop, rkTop);
                        const allH = Math.max(rwTop + rwH, rkTop + rkH) - allTop;
                        ctx.strokeStyle = Coordinates.toRgba(isLong ? '#10b981' : '#ef4444', 0.22);
                        ctx.lineWidth = 4;
                        ctx.strokeRect(leftX, allTop, width, Math.max(1, allH));
                    }

                    ctx.strokeStyle = 'rgba(16, 185, 129, 0.68)';
                    ctx.lineWidth = 1;
                    ctx.strokeRect(leftX, rwTop, width, Math.max(1, rwH));

                    ctx.strokeStyle = 'rgba(239, 68, 68, 0.68)';
                    ctx.lineWidth = 1;
                    ctx.strokeRect(leftX, rkTop, width, Math.max(1, rkH));

                    // Entry Divider Line (theme-adaptive ink)
                    ctx.beginPath();
                    ctx.strokeStyle = pal.entryDivider;
                    ctx.lineWidth = drawing.style?.lineWidth || 1.5;
                    ctx.moveTo(leftX, yEntry);
                    ctx.lineTo(rightX, yEntry);
                    ctx.stroke();

                    ctx.font = '600 10.5px "IBM Plex Mono", ui-monospace, monospace';
                    ctx.textAlign = 'left';
                    ctx.textBaseline = 'middle';

                    // Target Banner
                    const tgtText = `Target ₹${targetPrice.toFixed(2)} (${rewardPct >= 0 ? '+' : ''}${rewardPct.toFixed(2)}%)`;
                    const tgtBarY = isLong ? (yTarget - 11) : (yTarget + 11);
                    const tgtW = ctx.measureText(tgtText).width + 12;
                    ctx.fillStyle = 'rgba(16, 185, 129, 0.94)';
                    ctx.fillRect(leftX, tgtBarY - 9, tgtW, 18);
                    ctx.fillStyle = '#042f1c';
                    ctx.fillText(tgtText, leftX + 6, tgtBarY);

                    // Stop Banner
                    const stpText = `Stop ₹${stopPrice.toFixed(2)} (-${Math.abs(riskPct).toFixed(2)}%)`;
                    const stpBarY = isLong ? (yStop + 11) : (yStop - 11);
                    const stpW = ctx.measureText(stpText).width + 12;
                    ctx.fillStyle = 'rgba(239, 68, 68, 0.94)';
                    ctx.fillRect(leftX, stpBarY - 9, stpW, 18);
                    ctx.fillStyle = '#ffffff';
                    ctx.fillText(stpText, leftX + 6, stpBarY);

                    // Center Entry & R:R Card
                    const customNote = (drawing.text && String(drawing.text).trim()) ? ` · ${String(drawing.text).trim()}` : '';
                    const rrText = `${isLong ? 'LONG' : 'SHORT'} ₹${entryPrice.toFixed(2)} · R:R ${rr > 0 ? rr.toFixed(2) : '--'}${customNote}`;
                    const rrW = ctx.measureText(rrText).width + 14;
                    const rrX = leftX + Math.max(6, (width - rrW) / 2);
                    ctx.fillStyle = pal.badgeBg;
                    ctx.strokeStyle = isSelected ? '#3b82f6' : pal.badgeBorder;
                    ctx.lineWidth = 1;
                    ctx.fillRect(rrX, yEntry - 10, rrW, 20);
                    ctx.strokeRect(rrX, yEntry - 10, rrW, 20);
                    ctx.fillStyle = pal.textPrimary;
                    ctx.fillText(rrText, rrX + 7, yEntry);

                    if (isSelected) {
                        const handles = [
                            { x: leftX, y: yEntry, color: '#3b82f6' },
                            { x: leftX + width / 2, y: yTarget, color: '#10b981' },
                            { x: leftX + width / 2, y: yStop, color: '#ef4444' },
                            { x: rightX, y: yEntry, color: '#94a3b8' }
                        ];
                        handles.forEach(h => {
                            if (isHovered) {
                                ctx.beginPath();
                                ctx.arc(h.x, h.y, 8.5, 0, Math.PI * 2);
                                ctx.fillStyle = Coordinates.toRgba(h.color, 0.22);
                                ctx.fill();
                            }
                            ctx.beginPath();
                            ctx.arc(h.x, h.y, 5, 0, Math.PI * 2);
                            ctx.fillStyle = pal.handleFill;
                            ctx.fill();
                            ctx.strokeStyle = h.color;
                            ctx.lineWidth = 2;
                            ctx.stroke();
                        });
                    }
                }

                ctx.restore();
            },

            hitTest(drawing, chart, series, x, y) {
                if (!drawing.points || drawing.points.length < 3) return null;
                const pEntry = Coordinates.chartPointToCoordinate(chart, series, drawing.points[0]);
                const pTarget = Coordinates.chartPointToCoordinate(chart, series, drawing.points[1]);
                const yStop = Coordinates.priceToY(series, drawing.points[2].price);
                if (!pEntry || !pTarget || yStop === null) return null;

                const leftX = Math.min(pEntry.x, pTarget.x);
                const rightX = Math.max(pEntry.x, pTarget.x, leftX + 90);
                const width = Math.max(90, rightX - leftX);
                const yEntry = pEntry.y;
                const yTarget = pTarget.y;

                const r = 10;
                if (Math.hypot(x - (leftX + width / 2), y - yTarget) <= r || (x >= leftX && x <= rightX && Math.abs(y - yTarget) <= 6)) {
                    return { type: 'handle', index: 1, role: 'target', cursor: 'ns-resize' };
                }
                if (Math.hypot(x - (leftX + width / 2), y - yStop) <= r || (x >= leftX && x <= rightX && Math.abs(y - yStop) <= 6)) {
                    return { type: 'handle', index: 2, role: 'stop', cursor: 'ns-resize' };
                }
                if (Math.hypot(x - rightX, y - yEntry) <= r) {
                    return { type: 'handle', index: 3, role: 'right', cursor: 'ew-resize' };
                }
                if (Math.hypot(x - leftX, y - yEntry) <= r) {
                    return { type: 'handle', index: 0, role: 'entry', cursor: 'move' };
                }

                const minY = Math.min(yEntry, yTarget, yStop) - 4;
                const maxY = Math.max(yEntry, yTarget, yStop) + 4;
                if (x >= leftX && x <= rightX && y >= minY && y <= maxY) {
                    return { type: 'body', cursor: 'move' };
                }
                return null;
            }
        };
    }

    global.ChartDrawings.Tools.LongPosition = createPositionTool('long');
    global.ChartDrawings.Tools.ShortPosition = createPositionTool('short');
})(typeof window !== 'undefined' ? window : globalThis);
