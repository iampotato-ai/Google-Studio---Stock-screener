/**
 * DrawingInteraction: Pro State Machine & Event Handling
 * Supports click-click & click-drag placement, Shift-angle lock, multi-point Path,
 * freehand Brush/Highlighter, OHLC Magnet snap target tracking, hover halo state,
 * double-click Settings modal / inline editor, right-click Drawing Context Menu,
 * Stay-in-Drawing continuous mode, and Ctrl+D clone shortcut.
 */
(function (global) {
    'use strict';

    global.ChartDrawings = global.ChartDrawings || {};

    const Coordinates = global.ChartDrawings.Coordinates;

    const ANGLE_LOCK_TOOLS = new Set(['trendLine', 'ray', 'extendedLine', 'arrow', 'parallelChannel', 'path']);

    class DrawingInteraction {
        constructor(manager) {
            this.manager = manager;
            this.state = 'IDLE'; // 'IDLE' | 'DRAWING' | 'SELECTED' | 'MOVING' | 'RESIZING'

            this.activeTool = null;
            this.p1 = null;
            this.currentPoint = null;
            this.pathPoints = [];
            this.freehandPoints = [];
            this.isFreehandDrawing = false;

            // Click-drag placement detection
            this.dragCreateStartPx = null;
            this.lastFreehandPx = null;

            // Hover & Live HUD telemetry
            this.hoveredDrawingId = null;
            this.lastCursorPixel = null;
            this.lastCursorChartPoint = null;
            this.lastSnapInfo = null;

            // Drag / Resize Tracking
            this.dragStartPixel = null;
            this.dragStartChartPoint = null;
            this.activeHandle = null;
            this.initialDrawingSnapshot = null;

            // Inline Text Editor Element
            this.inlineInput = null;

            // Bind Event Handlers
            this._onMouseDown = this.onMouseDown.bind(this);
            this._onMouseMove = this.onMouseMove.bind(this);
            this._onMouseUp = this.onMouseUp.bind(this);
            this._onTouchStart = this.onTouchStart.bind(this);
            this._onTouchMove = this.onTouchMove.bind(this);
            this._onTouchEnd = this.onTouchEnd.bind(this);
            this._onKeyDown = this.onKeyDown.bind(this);
            this._onDoubleClick = this.onDoubleClick.bind(this);
            this._onContextMenu = this.onContextMenu.bind(this);
        }

        attach(container) {
            this.container = container;
            this.overlay = document.createElement('div');
            this.overlay.className = 'mc-drawing-interactive-overlay';
            this.overlay.style.position = 'absolute';
            this.overlay.style.inset = '0';
            this.overlay.style.zIndex = '12';
            this.overlay.style.pointerEvents = 'none';

            this.container.appendChild(this.overlay);

            this.container.addEventListener('mousedown', this._onMouseDown);
            this.container.addEventListener('mousemove', this._onMouseMove);
            window.addEventListener('mouseup', this._onMouseUp);
            this.container.addEventListener('touchstart', this._onTouchStart, { passive: false });
            this.container.addEventListener('touchmove', this._onTouchMove, { passive: false });
            window.addEventListener('touchend', this._onTouchEnd);
            window.addEventListener('keydown', this._onKeyDown);
            this.container.addEventListener('dblclick', this._onDoubleClick);
            this.container.addEventListener('contextmenu', this._onContextMenu);
        }

        detach() {
            if (this.overlay && this.overlay.parentNode) {
                this.overlay.parentNode.removeChild(this.overlay);
            }
            if (this.container) {
                this.container.removeEventListener('mousedown', this._onMouseDown);
                this.container.removeEventListener('mousemove', this._onMouseMove);
                this.container.removeEventListener('touchstart', this._onTouchStart);
                this.container.removeEventListener('touchmove', this._onTouchMove);
                this.container.removeEventListener('dblclick', this._onDoubleClick);
                this.container.removeEventListener('contextmenu', this._onContextMenu);
            }
            window.removeEventListener('mouseup', this._onMouseUp);
            window.removeEventListener('touchend', this._onTouchEnd);
            window.removeEventListener('keydown', this._onKeyDown);
        }

        startTool(toolType) {
            this.activeTool = toolType;
            this.p1 = null;
            this.currentPoint = null;
            this.pathPoints = [];
            this.freehandPoints = [];
            this.isFreehandDrawing = false;
            this.dragCreateStartPx = null;
            this.lastSnapInfo = null;
            this.state = 'DRAWING';
            this.manager.selectedDrawingId = null;

            this.overlay.style.pointerEvents = 'auto';
            this.overlay.style.cursor = 'crosshair';
            this.manager.notifyUI();
            this.manager.requestRedraw();
        }

        cancelDrawing() {
            this.state = 'IDLE';
            this.activeTool = null;
            this.p1 = null;
            this.currentPoint = null;
            this.pathPoints = [];
            this.freehandPoints = [];
            this.isFreehandDrawing = false;
            this.dragCreateStartPx = null;
            this.lastSnapInfo = null;
            this.overlay.style.pointerEvents = 'none';
            this.overlay.style.cursor = 'default';
            this.manager.notifyUI();
            this.manager.requestRedraw();
        }

        isInProgress() {
            if (this.state !== 'DRAWING') return false;
            if (this.activeTool === 'path') return this.pathPoints.length > 0;
            if (this.activeTool === 'brush' || this.activeTool === 'highlighter') return this.freehandPoints.length >= 2;
            return !!this.p1;
        }

        getPreviewState() {
            return {
                toolType: this.activeTool,
                p1: this.p1,
                currentPoint: this.currentPoint,
                points: (this.activeTool === 'path') ? this.pathPoints : this.freehandPoints
            };
        }

        getRelativeCoords(e) {
            const rect = this.container.getBoundingClientRect();
            const pt = (e.touches && e.touches[0]) ? e.touches[0] : ((e.changedTouches && e.changedTouches[0]) ? e.changedTouches[0] : e);
            return {
                x: pt.clientX - rect.left,
                y: pt.clientY - rect.top
            };
        }

        onTouchStart(e) {
            if (!e.touches || e.touches.length !== 1) return;
            if (this.state !== 'DRAWING') {
                const { x, y } = this.getRelativeCoords(e);
                const hit = this.hitTest(x, y);
                if (!hit) return;
            }
            if (e.cancelable) e.preventDefault();
            this.onMouseDown({ button: 0, clientX: e.touches[0].clientX, clientY: e.touches[0].clientY, target: e.target, stopPropagation: () => e.stopPropagation() });
        }

        onTouchMove(e) {
            if (!e.touches || e.touches.length !== 1) return;
            if (this.state === 'DRAWING' || this.state === 'MOVING' || this.state === 'RESIZING') {
                if (e.cancelable) e.preventDefault();
                this.onMouseMove({ clientX: e.touches[0].clientX, clientY: e.touches[0].clientY });
            }
        }

        onTouchEnd(e) {
            if (this.state === 'MOVING' || this.state === 'RESIZING' || this.isFreehandDrawing || this.dragCreateStartPx) {
                this.onMouseUp(e);
            }
        }

        // ==================== CREATION & CONSTRAINT HELPERS ====================

        constrainRectSquare(p1Data, x, y, fallbackPt) {
            if (!this.manager.chart || !this.manager.series || !p1Data) return fallbackPt;
            const p1 = Coordinates.chartPointToCoordinate(this.manager.chart, this.manager.series, p1Data);
            if (!p1) return fallbackPt;
            const dx = x - p1.x;
            const dy = y - p1.y;
            const side = Math.max(Math.abs(dx), Math.abs(dy));
            const sx = p1.x + (dx >= 0 ? side : -side);
            const sy = p1.y + (dy >= 0 ? side : -side);
            return Coordinates.coordinateToChartPoint(this.manager.chart, this.manager.series, sx, sy) || fallbackPt;
        }

        resolveConstrainedPoint(rawPoint, x, y, e) {
            let pt = this.applyMagnetSnap(rawPoint, x, y);
            if (e && e.shiftKey && pt) {
                const anchor = this.activeTool === 'path'
                    ? this.pathPoints[this.pathPoints.length - 1]
                    : this.p1;
                if (anchor) {
                    if (this.activeTool === 'rectangle') {
                        pt = this.constrainRectSquare(anchor, x, y, pt);
                    } else if (ANGLE_LOCK_TOOLS.has(this.activeTool)) {
                        pt = Coordinates.applyAngleSnap(this.manager.chart, this.manager.series, anchor, x, y, pt);
                    }
                }
            }
            return pt;
        }

        commitNewDrawing(newDrw, editInlineCoords = null) {
            if (!newDrw) return null;
            const preset = this.manager.store.getToolPreset(newDrw.type);
            if (preset) {
                newDrw.style = { ...(newDrw.style || {}), ...preset };
            }
            const created = this.manager.store.addDrawing(newDrw);
            this.manager.selectedDrawingId = created.id;

            const stay = Boolean(this.manager.stayInDrawingMode);
            if (editInlineCoords) {
                // Text / Callout open inline input immediately
                if (!stay) {
                    this.state = 'SELECTED';
                    this.activeTool = null;
                }
                this.p1 = null;
                this.currentPoint = null;
                this.pathPoints = [];
                this.freehandPoints = [];
                this.dragCreateStartPx = null;
                this.overlay.style.pointerEvents = 'auto';
                this.overlay.style.cursor = stay ? 'crosshair' : 'default';
                this.manager.notifyUI();
                this.manager.requestRedraw();
                this.openInlineTextEditor(created, editInlineCoords.x, editInlineCoords.y);
                return created;
            }

            if (stay && this.activeTool) {
                this.p1 = null;
                this.currentPoint = null;
                this.pathPoints = [];
                this.freehandPoints = [];
                this.isFreehandDrawing = false;
                this.dragCreateStartPx = null;
                this.lastSnapInfo = null;
                this.state = 'DRAWING';
                this.overlay.style.pointerEvents = 'auto';
                this.overlay.style.cursor = 'crosshair';
            } else {
                this.state = 'SELECTED';
                this.activeTool = null;
                this.p1 = null;
                this.currentPoint = null;
                this.pathPoints = [];
                this.freehandPoints = [];
                this.isFreehandDrawing = false;
                this.dragCreateStartPx = null;
                this.lastSnapInfo = null;
                this.overlay.style.pointerEvents = 'auto';
                this.overlay.style.cursor = 'default';
            }

            this.manager.notifyUI();
            this.manager.requestRedraw();
            return created;
        }

        // ==================== MOUSE EVENTS ====================

        onMouseDown(e) {
            if (e.button !== 0) return;

            if (e.target && (
                e.target.closest('#mc-drawing-floating-toolbar') ||
                e.target.closest('.mc-drawing-floating-toolbar') ||
                e.target.closest('#mc-drawing-favorites-bar') ||
                e.target.closest('#mc-drawing-flyout') ||
                e.target.closest('#mc-drawing-toolbar') ||
                e.target.closest('#mc-drawing-context-menu') ||
                e.target.closest('.mc-drawing-inline-input')
            )) {
                return;
            }

            const { x, y } = this.getRelativeCoords(e);
            const rawPoint = Coordinates.coordinateToChartPoint(this.manager.chart, this.manager.series, x, y);
            const chartPoint = this.resolveConstrainedPoint(rawPoint, x, y, e);
            this.lastCursorPixel = { x, y };
            this.lastCursorChartPoint = chartPoint;

            if (this.state === 'DRAWING') {
                e.stopPropagation();
                if (!chartPoint) return;

                const toolObj = this.getToolObject(this.activeTool);
                if (!toolObj) return;

                // Freehand Brush / Highlighter
                if (toolObj.minPoints === 0) {
                    this.isFreehandDrawing = true;
                    this.freehandPoints = [rawPoint || chartPoint];
                    this.lastFreehandPx = { x, y };
                    this.manager.requestRedraw();
                    return;
                }

                // Multi-vertex Path tool
                if (toolObj.minPoints === -1) {
                    this.pathPoints.push(chartPoint);
                    this.currentPoint = chartPoint;
                    this.manager.requestRedraw();
                    return;
                }

                // Single-point tools (H-Line, H-Ray, V-Line, Text)
                if (toolObj.minPoints === 1) {
                    const newDrw = toolObj.createDefault(chartPoint);
                    this.commitNewDrawing(newDrw, this.activeTool === 'text' ? { x, y } : null);
                    return;
                }

                // Two-point tools (click-click OR press-drag-release)
                if (!this.p1) {
                    this.p1 = chartPoint;
                    this.currentPoint = chartPoint;
                    this.dragCreateStartPx = { x, y };
                    this.manager.requestRedraw();
                } else {
                    const newDrw = toolObj.createDefault(this.p1, chartPoint);
                    this.commitNewDrawing(newDrw, this.activeTool === 'callout' ? { x, y } : null);
                }
                return;
            }

            // Hit test drawings when IDLE or SELECTED
            const hit = this.hitTest(x, y);

            if (hit) {
                e.stopPropagation();
                this.manager.selectedDrawingId = hit.drawing.id;

                const isLocked = !!(this.manager.lockAllDrawings || hit.drawing.locked);
                if (isLocked) {
                    this.state = 'SELECTED';
                    this.overlay.style.pointerEvents = 'auto';
                    this.overlay.style.cursor = 'not-allowed';
                } else if (hit.result.type === 'handle') {
                    this.state = 'RESIZING';
                    this.activeHandle = hit.result;
                    this.initialDrawingSnapshot = JSON.parse(JSON.stringify(hit.drawing));
                    this.dragStartPixel = { x, y };
                    this.dragStartChartPoint = chartPoint;
                    this.overlay.style.pointerEvents = 'auto';
                    this.overlay.style.cursor = hit.result.cursor || 'crosshair';
                } else if (hit.result.type === 'body') {
                    this.state = 'MOVING';
                    this.initialDrawingSnapshot = JSON.parse(JSON.stringify(hit.drawing));
                    this.dragStartPixel = { x, y };
                    this.dragStartChartPoint = chartPoint;
                    this.overlay.style.pointerEvents = 'auto';
                    this.overlay.style.cursor = 'move';
                }

                this.manager.notifyUI();
                this.manager.requestRedraw();
            } else {
                if (this.state === 'SELECTED') {
                    this.manager.selectedDrawingId = null;
                    this.state = 'IDLE';
                    this.overlay.style.pointerEvents = 'none';
                    this.overlay.style.cursor = 'default';
                    this.manager.notifyUI();
                    this.manager.requestRedraw();
                }
            }
        }

        onMouseMove(e) {
            const { x, y } = this.getRelativeCoords(e);
            const rawPoint = Coordinates.coordinateToChartPoint(this.manager.chart, this.manager.series, x, y);
            const chartPoint = (this.state === 'DRAWING' || this.state === 'RESIZING')
                ? this.resolveConstrainedPoint(rawPoint, x, y, e)
                : rawPoint;

            this.lastCursorPixel = { x, y };
            this.lastCursorChartPoint = chartPoint;

            if (this.state === 'DRAWING') {
                if (this.isFreehandDrawing && rawPoint) {
                    if (!this.lastFreehandPx || Math.hypot(x - this.lastFreehandPx.x, y - this.lastFreehandPx.y) >= 4) {
                        this.freehandPoints.push(rawPoint);
                        this.lastFreehandPx = { x, y };
                        this.manager.requestRedraw();
                    }
                    return;
                }
                if ((this.p1 || this.pathPoints.length > 0) && chartPoint) {
                    this.currentPoint = chartPoint;
                    this.manager.requestRedraw();
                } else if (this.lastSnapInfo) {
                    this.manager.requestRedraw();
                }
                return;
            }

            if (this.state === 'MOVING' && this.initialDrawingSnapshot && chartPoint && this.dragStartChartPoint) {
                this.moveDrawing(this.initialDrawingSnapshot, this.dragStartChartPoint, chartPoint, { x, y });
                this.manager.requestRedraw();
                return;
            }

            if (this.state === 'RESIZING' && this.initialDrawingSnapshot && chartPoint) {
                this.resizeDrawing(this.initialDrawingSnapshot, this.activeHandle, chartPoint, { x, y, shiftKey: Boolean(e && e.shiftKey) });
                this.manager.requestRedraw();
                return;
            }

            // Hover detection & Halo feedback
            if (this.state === 'IDLE' || this.state === 'SELECTED') {
                const hit = this.hitTest(x, y);
                const nextHoverId = hit ? hit.drawing.id : null;
                if (nextHoverId !== this.hoveredDrawingId) {
                    this.hoveredDrawingId = nextHoverId;
                    this.manager.requestRedraw();
                }
                if (hit) {
                    this.overlay.style.pointerEvents = 'auto';
                    this.overlay.style.cursor = hit.result.cursor || 'pointer';
                } else {
                    if (this.state === 'IDLE') {
                        this.overlay.style.pointerEvents = 'none';
                        this.overlay.style.cursor = 'default';
                    } else {
                        this.overlay.style.cursor = 'default';
                    }
                }
            }
        }

        onMouseUp(e) {
            if (this.state === 'DRAWING' && this.isFreehandDrawing) {
                this.isFreehandDrawing = false;
                this.lastFreehandPx = null;
                const toolObj = this.getToolObject(this.activeTool);
                if (toolObj && this.freehandPoints.length >= 2) {
                    const newDrw = toolObj.createDefault(this.freehandPoints);
                    this.commitNewDrawing(newDrw);
                } else {
                    this.freehandPoints = [];
                    this.manager.requestRedraw();
                }
                return;
            }

            // Click-drag placement: if user held mouse and dragged > 10px, finish 2-point drawing on mouseup
            if (this.state === 'DRAWING' && this.p1 && this.dragCreateStartPx && e && e.clientX != null) {
                const { x, y } = this.getRelativeCoords(e);
                const dragDist = Math.hypot(x - this.dragCreateStartPx.x, y - this.dragCreateStartPx.y);
                this.dragCreateStartPx = null;
                if (dragDist > 10) {
                    const rawPoint = Coordinates.coordinateToChartPoint(this.manager.chart, this.manager.series, x, y);
                    const chartPoint = this.resolveConstrainedPoint(rawPoint, x, y, e) || this.currentPoint;
                    const toolObj = this.getToolObject(this.activeTool);
                    if (toolObj && chartPoint) {
                        const newDrw = toolObj.createDefault(this.p1, chartPoint);
                        this.commitNewDrawing(newDrw, this.activeTool === 'callout' ? { x, y } : null);
                    }
                    return;
                }
            }

            if (this.state === 'MOVING') {
                this.state = 'SELECTED';
                this.overlay.style.cursor = 'default';
                const currentDrw = this.initialDrawingSnapshot
                    ? this.manager.store.getDrawingById(this.initialDrawingSnapshot.id)
                    : null;
                if (currentDrw) {
                    this.manager.store.pushHistory({
                        action: 'MOVE',
                        id: currentDrw.id,
                        oldState: this.initialDrawingSnapshot,
                        newState: JSON.parse(JSON.stringify(currentDrw))
                    });
                    this.manager.store.saveToLocalStorage();
                    this.manager.store.scheduleServerSave();
                }
                this.initialDrawingSnapshot = null;
                this.dragStartPixel = null;
                this.dragStartChartPoint = null;
                this.lastSnapInfo = null;
                this.manager.notifyUI();
                this.manager.requestRedraw();
            } else if (this.state === 'RESIZING') {
                this.state = 'SELECTED';
                this.overlay.style.cursor = 'default';
                const currentDrw = this.initialDrawingSnapshot
                    ? this.manager.store.getDrawingById(this.initialDrawingSnapshot.id)
                    : null;
                if (currentDrw) {
                    this.manager.store.pushHistory({
                        action: 'RESIZE',
                        id: currentDrw.id,
                        oldState: this.initialDrawingSnapshot,
                        newState: JSON.parse(JSON.stringify(currentDrw))
                    });
                    this.manager.store.saveToLocalStorage();
                    this.manager.store.scheduleServerSave();
                }
                this.initialDrawingSnapshot = null;
                this.activeHandle = null;
                this.lastSnapInfo = null;
                this.manager.notifyUI();
                this.manager.requestRedraw();
            }
        }

        finishPathDrawing() {
            if (this.activeTool !== 'path' || this.pathPoints.length < 2) {
                this.cancelDrawing();
                return;
            }
            const toolObj = this.getToolObject('path');
            if (toolObj) {
                const newDrw = toolObj.createDefault(this.pathPoints);
                this.commitNewDrawing(newDrw);
            }
        }

        onKeyDown(e) {
            if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;

            if (e.key === 'Enter' && this.state === 'DRAWING' && this.activeTool === 'path' && this.pathPoints.length >= 2) {
                e.preventDefault();
                this.finishPathDrawing();
                return;
            }

            if (e.key === 'Escape') {
                if (this.state === 'DRAWING') {
                    this.cancelDrawing();
                } else if (this.manager.selectedDrawingId) {
                    this.manager.selectedDrawingId = null;
                    this.state = 'IDLE';
                    this.overlay.style.pointerEvents = 'none';
                    this.manager.notifyUI();
                    this.manager.requestRedraw();
                }
                return;
            }

            if ((e.key === 'Delete' || e.key === 'Backspace') && this.manager.selectedDrawingId) {
                e.preventDefault();
                this.manager.store.removeDrawing(this.manager.selectedDrawingId);
                this.manager.selectedDrawingId = null;
                this.state = 'IDLE';
                this.overlay.style.pointerEvents = 'none';
                this.manager.notifyUI();
                this.manager.requestRedraw();
                return;
            }

            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && this.manager.selectedDrawingId) {
                e.preventDefault();
                this.manager.cloneSelected();
                return;
            }

            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
                e.preventDefault();
                this.manager.store.undo();
                this.manager.selectedDrawingId = null;
                this.manager.notifyUI();
                this.manager.requestRedraw();
                return;
            }

            if (((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'z') ||
                ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y')) {
                e.preventDefault();
                this.manager.store.redo();
                this.manager.notifyUI();
                this.manager.requestRedraw();
            }
        }

        onDoubleClick(e) {
            if (this.state === 'DRAWING' && this.activeTool === 'path' && this.pathPoints.length >= 2) {
                e.preventDefault();
                e.stopPropagation();
                // Remove duplicate trailing point triggered by 2nd click of dblclick
                if (this.pathPoints.length > 2) {
                    const last = this.pathPoints[this.pathPoints.length - 1];
                    const prev = this.pathPoints[this.pathPoints.length - 2];
                    if (last && prev && last.time === prev.time && Math.abs(last.price - prev.price) < 0.05) {
                        this.pathPoints.pop();
                    }
                }
                this.finishPathDrawing();
                return;
            }

            const { x, y } = this.getRelativeCoords(e);
            const hit = this.hitTest(x, y);
            if (!hit) return;
            e.preventDefault();
            e.stopPropagation();
            this.manager.selectedDrawingId = hit.drawing.id;
            this.manager.notifyUI();
            if (hit.drawing.type === 'text' || hit.drawing.type === 'callout') {
                this.openInlineTextEditor(hit.drawing, x, y);
            } else {
                window.dispatchEvent(new CustomEvent('mc-open-drawing-settings', { detail: hit.drawing }));
            }
        }

        onContextMenu(e) {
            if (this.state === 'DRAWING') {
                e.preventDefault();
                this.cancelDrawing();
                return;
            }
            const { x, y } = this.getRelativeCoords(e);
            const hit = this.hitTest(x, y);
            if (hit) {
                e.preventDefault();
                e.stopPropagation();
                this.manager.selectedDrawingId = hit.drawing.id;
                this.state = 'SELECTED';
                this.overlay.style.pointerEvents = 'auto';
                this.manager.notifyUI();
                this.manager.requestRedraw();
                window.dispatchEvent(new CustomEvent('mc-drawing-context-menu', {
                    detail: {
                        drawing: hit.drawing,
                        clientX: e.clientX,
                        clientY: e.clientY,
                        x,
                        y
                    }
                }));
            }
        }

        applyMagnetSnap(chartPoint, pointerX, pointerY) {
            this.lastSnapInfo = null;
            if (!chartPoint || !this.manager) return chartPoint;
            const mode = this.manager.magnetMode || 'off';
            if (mode === 'off') return chartPoint;
            const candles = typeof this.manager.getCandles === 'function' ? this.manager.getCandles() : [];
            if (!Array.isArray(candles) || candles.length === 0) return chartPoint;

            const tKey = String(chartPoint.time);
            const bar = candles.find(c => String(c.time) === tKey);
            if (!bar) return chartPoint;

            const ohlc = [
                { val: bar.open, label: 'O' },
                { val: bar.high, label: 'H' },
                { val: bar.low, label: 'L' },
                { val: bar.close, label: 'C' }
            ].filter(c => typeof c.val === 'number' && isFinite(c.val));
            if (ohlc.length === 0) return chartPoint;

            let best = null;
            let bestDistPx = Infinity;
            let bestY = null;
            for (let i = 0; i < ohlc.length; i++) {
                const cy = Coordinates.priceToY(this.manager.series, ohlc[i].val);
                if (cy === null) continue;
                const d = Math.abs(cy - pointerY);
                if (d < bestDistPx) {
                    bestDistPx = d;
                    best = ohlc[i];
                    bestY = cy;
                }
            }
            const thresholdPx = mode === 'strong' ? Infinity : 26;
            if (best && bestDistPx <= thresholdPx) {
                const snapX = Coordinates.resolveTimeToX(this.manager.chart, chartPoint.time);
                this.lastSnapInfo = {
                    snapped: true,
                    price: +best.val.toFixed(2),
                    label: best.label,
                    x: snapX != null ? snapX : pointerX,
                    y: bestY
                };
                return { time: chartPoint.time, price: +best.val.toFixed(2) };
            }
            return chartPoint;
        }

        // ==================== HIT TESTING ====================

        hitTest(x, y) {
            if (this.manager.hideAllDrawings) return null;
            const drawings = this.manager.store.getVisibleDrawings(this.manager.store.timeframe);
            const chart = this.manager.chart;
            const series = this.manager.series;
            if (!chart || !series) return null;

            // Prioritize currently selected drawing's handles
            if (this.manager.selectedDrawingId) {
                const selectedDrw = drawings.find(d => d.id === this.manager.selectedDrawingId);
                if (selectedDrw) {
                    const tool = this.getToolObject(selectedDrw.type);
                    if (tool) {
                        const res = tool.hitTest(selectedDrw, chart, series, x, y);
                        if (res && res.type === 'handle') {
                            return { drawing: selectedDrw, result: res };
                        }
                    }
                }
            }

            // Test all visible drawings in reverse Z-order (topmost first)
            for (let i = drawings.length - 1; i >= 0; i--) {
                const drawing = drawings[i];
                const tool = this.getToolObject(drawing.type);
                if (!tool) continue;

                const res = tool.hitTest(drawing, chart, series, x, y);
                if (res) {
                    return { drawing, result: res };
                }
            }

            return null;
        }

        // ==================== MOVING & RESIZING ====================

        moveDrawing(initialSnapshot, startChartPoint, currentChartPoint, currentPixel = null) {
            const drw = this.manager.store.getDrawingById(initialSnapshot.id);
            if (!drw) return;

            const chart = this.manager.chart;
            const series = this.manager.series;
            const priceDiff = currentChartPoint.price - startChartPoint.price;
            const dx = (currentPixel && this.dragStartPixel) ? (currentPixel.x - this.dragStartPixel.x) : 0;
            const dy = (currentPixel && this.dragStartPixel) ? (currentPixel.y - this.dragStartPixel.y) : 0;

            const updatedPoints = initialSnapshot.points.map(pt => {
                if (chart && series && this.dragStartPixel && currentPixel) {
                    const origCoord = Coordinates.chartPointToCoordinate(chart, series, pt);
                    if (origCoord) {
                        const shifted = Coordinates.coordinateToChartPoint(chart, series, origCoord.x + dx, origCoord.y + dy);
                        if (shifted && shifted.time !== null) {
                            return { time: shifted.time, price: shifted.price };
                        }
                    }
                }

                let newTime = pt.time;
                if (typeof pt.time === 'number' && typeof currentChartPoint.time === 'number' && typeof startChartPoint.time === 'number') {
                    newTime = pt.time + (currentChartPoint.time - startChartPoint.time);
                } else if (initialSnapshot.points.length === 1) {
                    newTime = currentChartPoint.time;
                }

                return {
                    time: newTime,
                    price: +(pt.price + priceDiff).toFixed(2)
                };
            });

            drw.points = updatedPoints;
        }

        resizeDrawing(initialSnapshot, handleInfo, currentChartPoint, pointerMeta = null) {
            const drw = this.manager.store.getDrawingById(initialSnapshot.id);
            if (!drw) return;

            const handleIdx = handleInfo.index;
            let pt = currentChartPoint;

            if (pointerMeta && pointerMeta.shiftKey && ['trendLine', 'ray', 'extendedLine', 'arrow'].includes(drw.type)) {
                const otherIdx = handleIdx === 0 ? 1 : 0;
                const anchor = drw.points[otherIdx];
                if (anchor) {
                    pt = Coordinates.applyAngleSnap(this.manager.chart, this.manager.series, anchor, pointerMeta.x, pointerMeta.y, pt);
                }
            }

            if (['trendLine', 'ray', 'extendedLine', 'arrow', 'measure', 'fibRetracement'].includes(drw.type)) {
                if (handleIdx === 0 || handleIdx === 1) {
                    drw.points[handleIdx] = { time: pt.time, price: pt.price };
                }
            } else if (drw.type === 'path') {
                if (handleIdx >= 0 && handleIdx < drw.points.length) {
                    drw.points[handleIdx] = { time: pt.time, price: pt.price };
                }
            } else if (drw.type === 'arc') {
                if (handleIdx === 0 || handleIdx === 1) {
                    drw.points[handleIdx] = { time: pt.time, price: pt.price };
                } else if (handleIdx === 2) {
                    drw.points[2] = { time: drw.points[1]?.time ?? pt.time, price: pt.price };
                }
            } else if (drw.type === 'callout') {
                if (handleIdx === 0 || handleIdx === 1) {
                    drw.points[handleIdx] = { time: pt.time, price: pt.price };
                }
            } else if (drw.type === 'parallelChannel') {
                if (handleIdx === 0) {
                    const prevOffset = (drw.points[2]?.price ?? drw.points[0].price) - drw.points[0].price;
                    drw.points[0] = { time: pt.time, price: pt.price };
                    if (drw.points[2]) {
                        drw.points[2] = { time: pt.time, price: +(pt.price + prevOffset).toFixed(2) };
                    }
                } else if (handleIdx === 1) {
                    drw.points[1] = { time: pt.time, price: pt.price };
                } else if (handleIdx === 2) {
                    const midBasePrice = (Number(drw.points[0].price) + Number(drw.points[1].price)) / 2;
                    const newOffset = pt.price - midBasePrice;
                    drw.points[2] = { time: drw.points[0].time, price: +(Number(drw.points[0].price) + newOffset).toFixed(2) };
                }
            } else if (drw.type === 'longPosition' || drw.type === 'shortPosition') {
                if (handleInfo.role === 'target' || handleIdx === 1) {
                    drw.points[1] = { time: drw.points[1].time, price: pt.price };
                } else if (handleInfo.role === 'stop' || handleIdx === 2) {
                    drw.points[2] = { time: drw.points[2].time, price: pt.price };
                } else if (handleInfo.role === 'right' || handleIdx === 3) {
                    drw.points[1] = { time: pt.time, price: drw.points[1].price };
                } else if (handleInfo.role === 'entry' || handleIdx === 0) {
                    const deltaP = pt.price - drw.points[0].price;
                    drw.points[0] = { time: pt.time, price: pt.price };
                    drw.points[1] = { time: drw.points[1].time, price: +(drw.points[1].price + deltaP).toFixed(2) };
                    drw.points[2] = { time: pt.time, price: +(drw.points[2].price + deltaP).toFixed(2) };
                }
            } else if (drw.type === 'rectangle') {
                const corner = handleInfo.corner;
                if (corner === 'tl') {
                    drw.points[0] = { time: pt.time, price: pt.price };
                } else if (corner === 'br') {
                    drw.points[1] = { time: pt.time, price: pt.price };
                } else if (corner === 'tr') {
                    drw.points[1] = { time: pt.time, price: drw.points[1].price };
                    drw.points[0] = { time: drw.points[0].time, price: pt.price };
                } else if (corner === 'bl') {
                    drw.points[0] = { time: pt.time, price: drw.points[0].price };
                    drw.points[1] = { time: drw.points[1].time, price: pt.price };
                }
            } else if (['horizontalLine', 'horizontalRay', 'verticalLine', 'text'].includes(drw.type)) {
                drw.points[0] = { time: pt.time, price: pt.price };
            }
        }

        // ==================== INLINE TEXT EDITOR ====================

        openInlineTextEditor(drawing, x, y) {
            if (this.inlineInput) {
                this.inlineInput.remove();
                this.inlineInput = null;
            }

            const pal = Coordinates.getThemePalette();
            const input = document.createElement('input');
            input.type = 'text';
            input.value = drawing.text || '';
            input.className = 'mc-drawing-inline-input';
            input.style.position = 'absolute';
            input.style.left = `${Math.max(12, x)}px`;
            input.style.top = `${Math.max(12, y - 34)}px`;
            input.style.zIndex = '40';
            input.style.background = pal.isLight ? '#ffffff' : '#0f172a';
            input.style.color = pal.isLight ? '#0f172a' : '#f8fafc';
            input.style.border = '1.5px solid #3b82f6';
            input.style.borderRadius = '6px';
            input.style.padding = '5px 9px';
            input.style.fontSize = '13px';
            input.style.fontFamily = '"Plus Jakarta Sans", -apple-system, sans-serif';
            input.style.outline = 'none';
            input.style.minWidth = '150px';
            input.style.boxShadow = pal.isLight ? '0 8px 24px rgba(15, 23, 42, 0.16)' : '0 8px 24px rgba(2, 6, 23, 0.65)';

            const commit = () => {
                const val = input.value.trim();
                if (val) {
                    this.manager.store.updateDrawing(drawing.id, { text: val }, true, 'EDIT_TEXT');
                } else if (drawing.type === 'text') {
                    this.manager.store.removeDrawing(drawing.id);
                    this.manager.selectedDrawingId = null;
                }
                if (input.parentNode) input.parentNode.removeChild(input);
                this.inlineInput = null;
                this.manager.notifyUI();
                this.manager.requestRedraw();
            };

            input.addEventListener('keydown', (ev) => {
                if (ev.key === 'Enter') {
                    ev.preventDefault();
                    commit();
                } else if (ev.key === 'Escape') {
                    ev.preventDefault();
                    if (input.parentNode) input.parentNode.removeChild(input);
                    this.inlineInput = null;
                }
            });

            input.addEventListener('blur', commit);

            this.overlay.appendChild(input);
            this.inlineInput = input;
            setTimeout(() => {
                input.focus();
                input.select();
            }, 20);
        }

        getToolObject(type) {
            if (this.manager && this.manager.renderer) {
                return this.manager.renderer.getTool(type);
            }
            return null;
        }
    }

    global.ChartDrawings.DrawingInteraction = DrawingInteraction;
})(typeof window !== 'undefined' ? window : globalThis);
