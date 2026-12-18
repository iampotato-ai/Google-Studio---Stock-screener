/**
 * DrawingManager: Top-level controller for MomentumCharts Pro Drawing Suite
 * Integrates Lightweight Charts Series Primitive (dual paneViews + native priceAxisViews),
 * DrawingStore, DrawingRenderer, DrawingInteraction, Tool Catalog,
 * Draggable Floating Properties Bar, and Style Presets.
 */
(function (global) {
    'use strict';

    global.ChartDrawings = global.ChartDrawings || {};

    const Coordinates = global.ChartDrawings.Coordinates;

    // Canonical Pro Tool Catalog & Group Metadata
    const TOOL_CATALOG = {
        trendLine:       { type: 'trendLine',       name: 'Trend Line',          short: 'Trend Line',    icon: 'trending-up',      shortcut: 'Alt+T', group: 'lines',    supportsFill: false, supportsExtend: true },
        ray:             { type: 'ray',             name: 'Trend Ray',           short: 'Ray',           icon: 'move-up-right',    shortcut: 'Alt+Y', group: 'lines',    supportsFill: false, supportsExtend: true },
        extendedLine:    { type: 'extendedLine',    name: 'Extended Line',       short: 'Extended',      icon: 'move-horizontal',  shortcut: 'Alt+E', group: 'lines',    supportsFill: false, supportsExtend: true },
        horizontalLine:  { type: 'horizontalLine',  name: 'Horizontal Line',     short: 'H-Line',        icon: 'minus',            shortcut: 'Alt+H', group: 'lines',    supportsFill: false, supportsExtend: false },
        horizontalRay:   { type: 'horizontalRay',   name: 'Horizontal Ray',      short: 'H-Ray',         icon: 'corner-down-right',shortcut: '',      group: 'lines',    supportsFill: false, supportsExtend: false },
        verticalLine:    { type: 'verticalLine',    name: 'Vertical Line',       short: 'V-Line',        icon: 'split',            shortcut: 'Alt+V', group: 'lines',    supportsFill: false, supportsExtend: false },
        parallelChannel: { type: 'parallelChannel', name: 'Parallel Channel',    short: 'Channel',       icon: 'align-justify',    shortcut: 'Alt+C', group: 'lines',    supportsFill: true,  supportsExtend: true },
        fibRetracement:  { type: 'fibRetracement',  name: 'Fib Retracement',     short: 'Fib',           icon: 'percent',          shortcut: 'Alt+F', group: 'patterns', supportsFill: true,  supportsExtend: true },
        arc:             { type: 'arc',             name: 'Cup / Arc Curve',     short: 'Cup / Arc',     icon: 'spline',           shortcut: 'Alt+U', group: 'patterns', supportsFill: true,  supportsExtend: false },
        path:            { type: 'path',            name: 'Path / Wave',         short: 'Path',          icon: 'git-commit-horizontal', shortcut: 'Alt+P', group: 'patterns', supportsFill: false, supportsExtend: false },
        longPosition:    { type: 'longPosition',    name: 'Long Position (R:R)', short: 'Long R:R',      icon: 'arrow-up-right',   shortcut: 'Alt+L', group: 'risk',     supportsFill: true,  supportsExtend: false },
        shortPosition:   { type: 'shortPosition',   name: 'Short Position (R:R)',short: 'Short R:R',     icon: 'arrow-down-right', shortcut: 'Alt+S', group: 'risk',     supportsFill: true,  supportsExtend: false },
        measure:         { type: 'measure',         name: 'Measure % & Bars',    short: 'Measure',       icon: 'ruler',            shortcut: 'Alt+M', group: 'risk',     supportsFill: true,  supportsExtend: false },
        rectangle:       { type: 'rectangle',       name: 'Rectangle Zone',      short: 'Zone Box',      icon: 'square',           shortcut: 'Alt+R', group: 'zones',    supportsFill: true,  supportsExtend: false },
        arrow:           { type: 'arrow',           name: 'Arrow Vector',        short: 'Arrow',         icon: 'arrow-right',      shortcut: 'Alt+W', group: 'zones',    supportsFill: false, supportsExtend: false },
        brush:           { type: 'brush',           name: 'Freehand Brush',      short: 'Brush',         icon: 'pen-tool',         shortcut: 'Alt+B', group: 'zones',    supportsFill: false, supportsExtend: false },
        highlighter:     { type: 'highlighter',     name: 'Highlighter',         short: 'Highlighter',   icon: 'highlighter',      shortcut: '',      group: 'zones',    supportsFill: true,  supportsExtend: false },
        text:            { type: 'text',            name: 'Text Note',           short: 'Text',          icon: 'type',             shortcut: 'Alt+N', group: 'text',     supportsFill: false, supportsExtend: false },
        callout:         { type: 'callout',         name: 'Price Callout',       short: 'Callout',       icon: 'message-square',   shortcut: 'Alt+Q', group: 'text',     supportsFill: false, supportsExtend: false }
    };

    const TOOL_GROUPS = [
        { id: 'lines',    label: 'Trend & Lines',   defaultTool: 'trendLine',     tools: ['trendLine', 'ray', 'extendedLine', 'horizontalLine', 'horizontalRay', 'verticalLine', 'parallelChannel'] },
        { id: 'patterns', label: 'Fib & Patterns',  defaultTool: 'fibRetracement',tools: ['fibRetracement', 'arc', 'path'] },
        { id: 'risk',     label: 'Risk & Measure',  defaultTool: 'longPosition',  tools: ['longPosition', 'shortPosition', 'measure'] },
        { id: 'zones',    label: 'Zones & Markup',  defaultTool: 'rectangle',     tools: ['rectangle', 'arrow', 'brush', 'highlighter'] },
        { id: 'text',     label: 'Annotations',     defaultTool: 'text',          tools: ['text', 'callout'] }
    ];

    global.ChartDrawings.TOOL_CATALOG = TOOL_CATALOG;
    global.ChartDrawings.TOOL_GROUPS = TOOL_GROUPS;

    // ─── Lightweight Charts Primitive Integration ──────────────────────────────
    class DrawingPaneRenderer {
        constructor(manager, layer = 'all') {
            this._manager = manager;
            this._layer = layer;
        }

        draw(target) {
            if (!this._manager) return;
            const snap = Boolean(this._manager._snapshotMode);
            const opts = { layer: this._layer, hideSelection: snap, skipPreview: snap };
            if (typeof target.useMediaCoordinateSpace === 'function') {
                target.useMediaCoordinateSpace((scope) => {
                    const ctx = scope.context;
                    const mediaSize = scope.mediaSize || {
                        width: ctx.canvas?.width || 1200,
                        height: ctx.canvas?.height || 600
                    };
                    this._manager.render(ctx, mediaSize, opts);
                });
            } else if (target.context) {
                this._manager.render(target.context, {
                    width: target.context.canvas?.width || 1200,
                    height: target.context.canvas?.height || 600
                }, opts);
            }
        }
    }

    class DrawingPaneView {
        constructor(manager, z = 'top', layer = 'all') {
            this._manager = manager;
            this._zOrder = z;
            this._renderer = new DrawingPaneRenderer(manager, layer);
        }

        zOrder() {
            return this._zOrder;
        }

        renderer() {
            return this._renderer;
        }
    }

    class DrawingPriceAxisView {
        constructor(getSeriesFn, price, color, labelPrefix = '') {
            this._getSeries = getSeriesFn;
            this._price = price;
            this._color = color || '#2962ff';
            this._prefix = labelPrefix;
        }

        coordinate() {
            const s = this._getSeries();
            if (!s || typeof s.priceToCoordinate !== 'function') return -10000;
            const y = s.priceToCoordinate(this._price);
            return (y !== null && isFinite(y)) ? y : -10000;
        }

        text() {
            const p = Number(this._price);
            if (!isFinite(p)) return '';
            const val = p.toFixed(2);
            return this._prefix ? `${this._prefix} ${val}` : val;
        }

        textColor() {
            return '#ffffff';
        }

        backColor() {
            return this._color || '#2962ff';
        }

        visible() {
            const y = this.coordinate();
            return y > -1000 && y < 10000;
        }

        tickVisible() {
            return true;
        }
    }

    class DrawingPrimitive {
        constructor(manager) {
            this._manager = manager;
            this._paneViews = [
                new DrawingPaneView(manager, 'bottom', 'background'),
                new DrawingPaneView(manager, 'top', 'foreground')
            ];
            this._axisViews = [];
        }

        attached({ chart, series, requestUpdate }) {
            this._chart = chart;
            this._series = series;
            this._requestUpdate = requestUpdate;
            this._manager.setPrimitiveBinding(chart, series, requestUpdate);
            this.updateAllViews();
        }

        detached() {
            const prevSeries = this._series;
            this._chart = null;
            this._series = null;
            this._requestUpdate = null;
            this._manager.clearPrimitiveBinding(prevSeries);
        }

        paneViews() {
            return this._paneViews;
        }

        priceAxisViews() {
            return this._axisViews;
        }

        updateAllViews() {
            const mgr = this._manager;
            if (!mgr || mgr.hideAllDrawings || !mgr.store) {
                this._axisViews = [];
                return;
            }
            const getSeries = () => this._series || mgr.series;
            const drawings = mgr.store.getVisibleDrawings(mgr.store.timeframe);
            const selectedId = mgr.selectedDrawingId;
            const views = [];

            for (let i = 0; i < drawings.length; i++) {
                const d = drawings[i];
                if (!d || !Array.isArray(d.points) || !d.points.length) continue;
                const isSel = d.id === selectedId;
                const isHorizontal = d.type === 'horizontalLine' || d.type === 'horizontalRay';
                const showTag = d.style?.showPriceTag !== false;

                if (isHorizontal && showTag) {
                    const col = d.style?.color || (d.type === 'horizontalLine' ? '#38bdf8' : '#f59e0b');
                    views.push(new DrawingPriceAxisView(getSeries, Number(d.points[0].price), col));
                } else if (isSel && showTag) {
                    if (d.type === 'longPosition' || d.type === 'shortPosition') {
                        views.push(new DrawingPriceAxisView(getSeries, Number(d.points[0].price), '#3b82f6', 'E'));
                        if (d.points[1]) views.push(new DrawingPriceAxisView(getSeries, Number(d.points[1].price), '#10b981', 'T'));
                        if (d.points[2]) views.push(new DrawingPriceAxisView(getSeries, Number(d.points[2].price), '#ef4444', 'S'));
                    } else if (d.type !== 'verticalLine' && d.type !== 'brush' && d.type !== 'highlighter') {
                        const col = d.style?.color || '#3b82f6';
                        views.push(new DrawingPriceAxisView(getSeries, Number(d.points[0].price), col));
                        if (d.points[1] && Math.abs(Number(d.points[1].price) - Number(d.points[0].price)) > 0.01) {
                            views.push(new DrawingPriceAxisView(getSeries, Number(d.points[1].price), col));
                        }
                    }
                }
            }

            this._axisViews = views;
        }
    }

    global.ChartDrawings.DrawingPrimitive = DrawingPrimitive;

    // ─── Drawing Manager Class ──────────────────────────────────────────────────
    class DrawingManager {
        constructor() {
            this.chart = null;
            this.series = null;
            this.container = null;
            this.primitive = null;
            this._requestUpdate = null;

            this.selectedDrawingId = null;
            this.magnetMode = 'off'; // 'off' | 'weak' | 'strong'
            this.lockAllDrawings = false;
            this.hideAllDrawings = false;
            this._candlesProvider = null;

            this.store = new global.ChartDrawings.DrawingStore();
            this.stayInDrawingMode = Boolean(this.store.uiPrefs?.stayInDrawingMode);

            this.store.onRemoteLoaded = () => {
                this.notifyUI();
                this.requestRedraw();
            };
            this.renderer = new global.ChartDrawings.DrawingRenderer(this);
            this.interaction = new global.ChartDrawings.DrawingInteraction(this);

            this.floatingToolbar = null;
        }

        setCandlesProvider(fn) {
            this._candlesProvider = typeof fn === 'function' ? fn : null;
            if (Coordinates && typeof Coordinates.setCandlesProvider === 'function') {
                Coordinates.setCandlesProvider(this._candlesProvider);
            }
        }

        getCandles() {
            return typeof this._candlesProvider === 'function' ? (this._candlesProvider() || []) : [];
        }

        // ==================== MODE TOGGLES & PREFS ====================

        setStayInDrawingMode(val) {
            this.stayInDrawingMode = Boolean(val);
            this.store.saveUIPrefs({ stayInDrawingMode: this.stayInDrawingMode });
            this.notifyUI();
            return this.stayInDrawingMode;
        }

        toggleStayInDrawingMode() {
            return this.setStayInDrawingMode(!this.stayInDrawingMode);
        }

        getFavorites() {
            return Array.isArray(this.store.uiPrefs?.favorites) ? this.store.uiPrefs.favorites : [];
        }

        isFavoriteTool(type) {
            return this.getFavorites().includes(type);
        }

        toggleFavoriteTool(type) {
            const favs = [...this.getFavorites()];
            const idx = favs.indexOf(type);
            if (idx >= 0) favs.splice(idx, 1);
            else favs.push(type);
            this.store.saveUIPrefs({ favorites: favs });
            this.notifyUI();
            return idx === -1;
        }

        isFavoritesBarVisible() {
            return this.store.uiPrefs?.showFavoritesBar !== false;
        }

        setFavoritesBarVisible(vis) {
            this.store.saveUIPrefs({ showFavoritesBar: Boolean(vis) });
            this.notifyUI();
            return Boolean(vis);
        }

        setMagnetMode(mode) {
            const allowed = ['off', 'weak', 'strong'];
            this.magnetMode = allowed.includes(mode) ? mode : 'off';
            this.notifyUI();
            return this.magnetMode;
        }

        cycleMagnetMode() {
            const next = this.magnetMode === 'off' ? 'weak' : (this.magnetMode === 'weak' ? 'strong' : 'off');
            return this.setMagnetMode(next);
        }

        setLockAll(locked) {
            this.lockAllDrawings = !!locked;
            this.notifyUI();
            this.requestRedraw();
            return this.lockAllDrawings;
        }

        setHideAll(hidden) {
            this.hideAllDrawings = !!hidden;
            if (this.hideAllDrawings) this.selectedDrawingId = null;
            this.notifyUI();
            this.requestRedraw();
            return this.hideAllDrawings;
        }

        toggleDrawingLock(id) {
            const drw = this.store.getDrawingById(id);
            if (!drw) return;
            this.store.updateDrawing(id, { locked: !drw.locked }, true, 'UPDATE');
            this.notifyUI();
            this.requestRedraw();
        }

        toggleDrawingHidden(id) {
            const drw = this.store.getDrawingById(id);
            if (!drw) return;
            const nextHidden = !drw.hidden;
            this.store.updateDrawing(id, { hidden: nextHidden }, true, 'UPDATE');
            if (nextHidden && this.selectedDrawingId === id) this.selectedDrawingId = null;
            this.notifyUI();
            this.requestRedraw();
        }

        // ==================== Z-ORDER & CLONE ====================

        bringForward(id) {
            if (this.store.bringForward(id)) {
                this.notifyUI();
                this.requestRedraw();
            }
        }

        sendBackward(id) {
            if (this.store.sendBackward(id)) {
                this.notifyUI();
                this.requestRedraw();
            }
        }

        bringToFront(id) {
            if (this.store.bringToFront(id)) {
                this.notifyUI();
                this.requestRedraw();
            }
        }

        sendToBack(id) {
            if (this.store.sendToBack(id)) {
                this.notifyUI();
                this.requestRedraw();
            }
        }

        cloneSelected() {
            if (!this.selectedDrawingId) return;
            const drw = this.store.getDrawingById(this.selectedDrawingId);
            if (!drw) return;
            const copy = JSON.parse(JSON.stringify(drw));
            delete copy.id;
            delete copy.createdAt;
            delete copy.updatedAt;
            copy.locked = false;
            if (Array.isArray(copy.points)) {
                copy.points = copy.points.map(pt => ({
                    time: pt.time,
                    price: +(Number(pt.price || 0) * 1.008).toFixed(2)
                }));
            }
            const created = this.store.addDrawing(copy);
            this.selectedDrawingId = created.id;
            this.notifyUI();
            this.requestRedraw();
        }

        selectDrawingById(id) {
            const drw = this.store.getDrawingById(id);
            if (!drw) return;
            this.selectedDrawingId = drw.id;
            if (this.interaction) {
                this.interaction.state = 'SELECTED';
                if (this.interaction.overlay) this.interaction.overlay.style.pointerEvents = 'auto';
            }
            this.notifyUI();
            this.requestRedraw();
        }

        // ==================== INIT & PRIMITIVE ====================

        init(chart, series, container, symbol = 'RELIANCE', timeframe = '1d') {
            this.chart = chart;
            this.series = series;
            this.container = container;

            this.store.setSymbol(symbol, timeframe);

            if (this.container) {
                this.interaction.attach(this.container);
                this.createFloatingToolbar();
            }

            this.attachToSeries(series);

            if (this.chart && this.chart.timeScale()) {
                this.chart.timeScale().subscribeVisibleTimeRangeChange(() => {
                    this.requestRedraw();
                });
            }

            this.notifyUI();
            this.requestRedraw();
        }

        attachToSeries(series) {
            this.series = series;
            if (!this.series) return;

            if (this._attachedSeries === series && this.primitive) {
                return;
            }

            if (this._attachedSeries && this._attachedSeries !== series && this.primitive) {
                try {
                    if (typeof this._attachedSeries.detachPrimitive === 'function') {
                        this._attachedSeries.detachPrimitive(this.primitive);
                    }
                } catch (_) {}
                this._attachedSeries = null;
            }

            try {
                if (typeof this.series.attachPrimitive === 'function') {
                    if (!this.primitive) {
                        this.primitive = new DrawingPrimitive(this);
                    }
                    this._attachedSeries = this.series;
                    this.series.attachPrimitive(this.primitive);
                } else {
                    this.initFallbackCanvas();
                }
            } catch (e) {
                this._attachedSeries = null;
                console.warn('[DrawingManager] Could not attach primitive, using canvas fallback:', e);
                this.initFallbackCanvas();
            }
        }

        setPrimitiveBinding(chart, series, requestUpdate) {
            if (chart) this.chart = chart;
            if (series) {
                this.series = series;
                this._attachedSeries = series;
            }
            this._requestUpdate = requestUpdate;
        }

        clearPrimitiveBinding(detachedSeries = null) {
            if (!detachedSeries || detachedSeries === this._attachedSeries) {
                this._requestUpdate = null;
                this._attachedSeries = null;
            }
        }

        setSymbol(symbol, timeframe) {
            this.selectedDrawingId = null;
            this.store.setSymbol(symbol, timeframe);
            this.notifyUI();
            this.requestRedraw();
        }

        requestRedraw() {
            if (this.primitive && typeof this.primitive.updateAllViews === 'function') {
                this.primitive.updateAllViews();
            }
            if (typeof this._requestUpdate === 'function') {
                this._requestUpdate();
            }
            if (this._fallbackCanvas && this._fallbackCtx) {
                requestAnimationFrame(() => {
                    const rect = this.container.getBoundingClientRect();
                    this._fallbackCanvas.width = rect.width;
                    this._fallbackCanvas.height = rect.height;
                    this._fallbackCtx.clearRect(0, 0, rect.width, rect.height);
                    this.render(this._fallbackCtx, { width: rect.width, height: rect.height });
                });
            }
        }

        initFallbackCanvas() {
            if (this._fallbackCanvas) return;
            const canvas = document.createElement('canvas');
            canvas.className = 'mc-drawing-fallback-canvas';
            canvas.style.position = 'absolute';
            canvas.style.inset = '0';
            canvas.style.zIndex = '5';
            canvas.style.pointerEvents = 'none';
            this.container.appendChild(canvas);
            this._fallbackCanvas = canvas;
            this._fallbackCtx = canvas.getContext('2d');
        }

        render(ctx, mediaSize, options = {}) {
            this.renderer.render(ctx, mediaSize, options);
        }

        // ==================== TOOL SELECTION ====================

        selectTool(toolType) {
            if (this.interaction.activeTool === toolType) {
                this.clearActiveTool();
            } else {
                const meta = TOOL_CATALOG[toolType];
                if (meta && meta.group) {
                    const prevMap = { ...(this.store.uiPrefs?.lastGroupTools || {}), [meta.group]: toolType };
                    this.store.saveUIPrefs({ lastGroupTools: prevMap });
                }
                this.interaction.startTool(toolType);
            }
            this.notifyUI();
        }

        clearActiveTool() {
            this.interaction.cancelDrawing();
            this.notifyUI();
        }

        // ==================== MUTATIONS & PRESETS ====================

        undo() {
            this.store.undo();
            this.selectedDrawingId = null;
            this.notifyUI();
            this.requestRedraw();
        }

        redo() {
            this.store.redo();
            this.selectedDrawingId = null;
            this.notifyUI();
            this.requestRedraw();
        }

        clearAll() {
            this.selectedDrawingId = null;
            this.store.clearAllDrawings();
            if (this.interaction) {
                this.interaction.state = 'IDLE';
                if (this.interaction.overlay) {
                    this.interaction.overlay.style.pointerEvents = 'none';
                    this.interaction.overlay.style.cursor = 'default';
                }
            }
            this.notifyUI();
            this.requestRedraw();
        }

        deleteSelected() {
            if (this.selectedDrawingId) {
                const idToDelete = this.selectedDrawingId;
                this.selectedDrawingId = null;
                this.store.removeDrawing(idToDelete);
                if (this.interaction) {
                    this.interaction.state = 'IDLE';
                    if (this.interaction.overlay) {
                        this.interaction.overlay.style.pointerEvents = 'none';
                        this.interaction.overlay.style.cursor = 'default';
                    }
                }
                this.notifyUI();
                this.requestRedraw();
            }
        }

        updateSelectedStyle(partialStyle, recordHistory = true) {
            if (!this.selectedDrawingId) return;
            const drw = this.store.getDrawingById(this.selectedDrawingId);
            if (!drw) return;
            const styleUpdates = { ...(drw.style || {}), ...partialStyle };
            if (partialStyle.color) {
                const alpha = typeof styleUpdates.fillOpacity === 'number' ? styleUpdates.fillOpacity : 0.14;
                if (drw.type === 'rectangle' || drw.type === 'parallelChannel' || drw.type === 'arc') {
                    styleUpdates.fillColor = Coordinates.toRgba(partialStyle.color, alpha);
                } else if (drw.type === 'text') {
                    styleUpdates.borderColor = partialStyle.color;
                }
            }
            this.store.updateDrawing(drw.id, { style: styleUpdates }, recordHistory, 'STYLE_CHANGE');
            this.store.saveToolPreset(drw.type, styleUpdates);
            this.notifyUI();
            this.requestRedraw();
        }

        updateSelectedColor(color) {
            this.updateSelectedStyle({ color });
        }

        updateSelectedLineWidth(lineWidth) {
            this.updateSelectedStyle({ lineWidth });
        }

        updateSelectedLineStyle(lineStyle) {
            this.updateSelectedStyle({ lineStyle });
        }

        updateSelectedFillOpacity(opacity) {
            const clamped = Math.max(0, Math.min(0.6, Number(opacity)));
            const drw = this.selectedDrawingId ? this.store.getDrawingById(this.selectedDrawingId) : null;
            const fillColor = drw ? Coordinates.toRgba(drw.style?.color || '#3b82f6', clamped) : undefined;
            this.updateSelectedStyle({ fillOpacity: clamped, ...(fillColor ? { fillColor } : {}) }, false);
        }

        // ==================== UI BINDINGS & FLOATING PROPERTIES BAR ====================

        notifyUI() {
            this.updateToolbarActiveState();
            this.updateFloatingToolbar();
            try {
                window.dispatchEvent(new CustomEvent('mc-drawings-changed', {
                    detail: {
                        symbol: this.store.symbol,
                        drawings: this.store.getDrawings(),
                        selectedId: this.selectedDrawingId,
                        activeTool: this.interaction.activeTool,
                        magnetMode: this.magnetMode,
                        stayInDrawingMode: this.stayInDrawingMode,
                        favorites: this.getFavorites(),
                        showFavoritesBar: this.isFavoritesBarVisible(),
                        lastGroupTools: this.store.uiPrefs?.lastGroupTools || {},
                        lockAll: this.lockAllDrawings,
                        hideAll: this.hideAllDrawings
                    }
                }));
            } catch (_) {}
        }

        updateToolbarActiveState() {
            const activeTool = this.interaction.activeTool;
            const buttons = document.querySelectorAll('.mc-drawing-tool-btn[data-tool], .mc-fav-tool-btn[data-tool]');
            buttons.forEach(btn => {
                const tool = btn.getAttribute('data-tool');
                btn.classList.toggle('active', tool === activeTool);
            });

            const cursorBtn = document.getElementById('mc-tool-cursor');
            if (cursorBtn) cursorBtn.classList.toggle('active', !activeTool);

            const stayBtn = document.getElementById('mc-tool-stay-drawing');
            if (stayBtn) stayBtn.classList.toggle('active', this.stayInDrawingMode);

            const favToggle = document.getElementById('mc-tool-fav-toggle');
            if (favToggle) favToggle.classList.toggle('active', this.isFavoritesBarVisible());

            const undoBtn = document.getElementById('mc-drw-undo');
            const redoBtn = document.getElementById('mc-drw-redo');
            if (undoBtn) undoBtn.disabled = !this.store.canUndo();
            if (redoBtn) redoBtn.disabled = !this.store.canRedo();
        }

        createFloatingToolbar() {
            if (this.floatingToolbar) return;

            const bar = document.createElement('div');
            bar.id = 'mc-drawing-floating-toolbar';
            bar.className = 'mc-drawing-floating-toolbar';
            bar.style.display = 'none';
            bar.innerHTML = `
                <div class="drw-drag-handle" id="mc-drw-drag-handle" title="Drag toolbar">⋮⋮</div>
                <div class="drw-prop-group">
                    <button class="drw-prop-color-btn" title="Stroke / Accent Color" id="mc-drw-prop-color-btn">
                        <span class="drw-color-dot" id="mc-drw-color-dot" style="background:#2962ff;"></span>
                    </button>
                    <div class="drw-color-picker-dropdown" id="mc-drw-color-dropdown">
                        <span class="color-swatch" data-color="#2962ff" style="background:#2962ff;" title="Cobalt Blue"></span>
                        <span class="color-swatch" data-color="#06b6d4" style="background:#06b6d4;" title="Cyan"></span>
                        <span class="color-swatch" data-color="#10b981" style="background:#10b981;" title="Emerald"></span>
                        <span class="color-swatch" data-color="#f59e0b" style="background:#f59e0b;" title="Amber"></span>
                        <span class="color-swatch" data-color="#f97316" style="background:#f97316;" title="Orange"></span>
                        <span class="color-swatch" data-color="#ef4444" style="background:#ef4444;" title="Crimson"></span>
                        <span class="color-swatch" data-color="#8b5cf6" style="background:#8b5cf6;" title="Violet"></span>
                        <span class="color-swatch" data-color="#ec4899" style="background:#ec4899;" title="Magenta"></span>
                        <span class="color-swatch" data-color="#94a3b8" style="background:#94a3b8;" title="Slate"></span>
                        <span class="color-swatch" data-color="#f8fafc" style="background:#f8fafc;" title="White"></span>
                        <div class="drw-custom-color-wrap">
                            <input type="color" id="mc-drw-custom-color" class="drw-custom-color-input" title="Custom hex color" value="#2962ff">
                        </div>
                    </div>
                </div>
                <div class="drw-prop-group drw-opacity-group" id="mc-drw-opacity-group" style="display:none;" title="Fill Opacity">
                    <span class="drw-opacity-lbl" id="mc-drw-opacity-lbl">14%</span>
                    <input type="range" id="mc-drw-prop-opacity" class="drw-opacity-slider" min="0" max="45" step="2" value="14">
                </div>
                <div class="drw-prop-separator"></div>
                <div class="drw-prop-group">
                    <button class="drw-prop-btn" data-width="1" title="1px width">1px</button>
                    <button class="drw-prop-btn active" data-width="2" title="2px width">2px</button>
                    <button class="drw-prop-btn" data-width="3" title="3px width">3px</button>
                    <button class="drw-prop-btn" data-width="4" title="4px width">4px</button>
                </div>
                <div class="drw-prop-separator"></div>
                <div class="drw-prop-group">
                    <button class="drw-prop-btn" data-style="solid" title="Solid line">―</button>
                    <button class="drw-prop-btn" data-style="dashed" title="Dashed line">╌</button>
                    <button class="drw-prop-btn" data-style="dotted" title="Dotted line">⋯</button>
                </div>
                <div class="drw-prop-group" id="mc-drw-extend-group" style="display:none;">
                    <div class="drw-prop-separator"></div>
                    <button class="drw-prop-btn" id="mc-drw-prop-ext-left" title="Extend Left">⇤</button>
                    <button class="drw-prop-btn" id="mc-drw-prop-ext-right" title="Extend Right">⇥</button>
                </div>
                <div class="drw-prop-separator"></div>
                <div class="drw-prop-group" id="mc-drw-sizer-group" style="display:none;">
                    <button class="drw-prop-btn drw-sizer-btn" id="mc-drw-prop-sizer" title="Send levels to 1R Position Sizer">
                        <span>→ 1R Sizer</span>
                    </button>
                </div>
                <div class="drw-prop-group">
                    <button class="drw-prop-btn" id="mc-drw-prop-alert" title="Create Price Alert at this level">
                        <i data-lucide="bell-plus"></i>
                    </button>
                    <button class="drw-prop-btn" id="mc-drw-prop-settings" title="Settings & Exact Coordinates (Double-Click)">
                        <i data-lucide="settings-2"></i>
                    </button>
                    <button class="drw-prop-btn" id="mc-drw-prop-clone" title="Clone drawing (Ctrl+D)">
                        <i data-lucide="copy"></i>
                    </button>
                    <button class="drw-prop-btn" id="mc-drw-prop-lock" title="Lock / Unlock drawing">
                        <i data-lucide="lock"></i>
                    </button>
                    <button class="drw-prop-btn drw-delete-btn" id="mc-drw-prop-delete" title="Delete drawing (Del)">
                        <i data-lucide="trash-2"></i>
                    </button>
                </div>
            `;

            this.container.appendChild(bar);
            this.floatingToolbar = bar;

            // Restore persisted position if available
            const savedPos = this.store.uiPrefs?.floatingPos;
            if (savedPos && isFinite(savedPos.left) && isFinite(savedPos.top)) {
                bar.style.left = `${savedPos.left}px`;
                bar.style.top = `${savedPos.top}px`;
                bar.style.transform = 'none';
            }

            // Draggable Floating Toolbar
            const grip = bar.querySelector('#mc-drw-drag-handle');
            if (grip) {
                let dragging = false;
                let startX = 0, startY = 0, initLeft = 0, initTop = 0;
                const onMove = (ev) => {
                    if (!dragging) return;
                    const cRect = this.container.getBoundingClientRect();
                    const bRect = bar.getBoundingClientRect();
                    const nextL = Math.max(8, Math.min(cRect.width - bRect.width - 8, initLeft + (ev.clientX - startX)));
                    const nextT = Math.max(8, Math.min(cRect.height - bRect.height - 8, initTop + (ev.clientY - startY)));
                    bar.style.left = `${nextL}px`;
                    bar.style.top = `${nextT}px`;
                    bar.style.transform = 'none';
                };
                const onUp = () => {
                    if (!dragging) return;
                    dragging = false;
                    window.removeEventListener('mousemove', onMove);
                    window.removeEventListener('mouseup', onUp);
                    this.store.saveUIPrefs({
                        floatingPos: {
                            left: parseFloat(bar.style.left) || 120,
                            top: parseFloat(bar.style.top) || 12
                        }
                    });
                };
                grip.addEventListener('mousedown', (ev) => {
                    ev.preventDefault();
                    ev.stopPropagation();
                    dragging = true;
                    const cRect = this.container.getBoundingClientRect();
                    const bRect = bar.getBoundingClientRect();
                    startX = ev.clientX;
                    startY = ev.clientY;
                    initLeft = bRect.left - cRect.left;
                    initTop = bRect.top - cRect.top;
                    window.addEventListener('mousemove', onMove);
                    window.addEventListener('mouseup', onUp);
                });
            }

            bar.addEventListener('mousedown', (e) => e.stopPropagation());
            bar.addEventListener('pointerdown', (e) => e.stopPropagation());
            bar.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
            bar.addEventListener('click', (e) => e.stopPropagation());

            const colorBtn = bar.querySelector('#mc-drw-prop-color-btn');
            const colorDropdown = bar.querySelector('#mc-drw-color-dropdown');
            if (colorBtn && colorDropdown) {
                colorBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    colorDropdown.classList.toggle('open');
                });
                document.addEventListener('click', (e) => {
                    if (!bar.contains(e.target)) colorDropdown.classList.remove('open');
                });
            }

            bar.querySelectorAll('.color-swatch').forEach(swatch => {
                swatch.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const color = swatch.getAttribute('data-color');
                    this.updateSelectedColor(color);
                    const customInput = bar.querySelector('#mc-drw-custom-color');
                    if (customInput) customInput.value = color;
                    if (colorDropdown) colorDropdown.classList.remove('open');
                });
            });

            const customColorInput = bar.querySelector('#mc-drw-custom-color');
            if (customColorInput) {
                customColorInput.addEventListener('input', (e) => {
                    e.stopPropagation();
                    this.updateSelectedColor(e.target.value);
                });
            }

            const opSlider = bar.querySelector('#mc-drw-prop-opacity');
            if (opSlider) {
                opSlider.addEventListener('input', (e) => {
                    e.stopPropagation();
                    const pct = parseInt(e.target.value, 10) || 0;
                    const lbl = bar.querySelector('#mc-drw-opacity-lbl');
                    if (lbl) lbl.textContent = `${pct}%`;
                    this.updateSelectedFillOpacity(pct / 100);
                });
            }

            bar.querySelectorAll('[data-width]').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const w = parseInt(btn.getAttribute('data-width'), 10);
                    this.updateSelectedLineWidth(w);
                });
            });

            bar.querySelectorAll('[data-style]').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.updateSelectedLineStyle(btn.getAttribute('data-style'));
                });
            });

            bar.querySelector('#mc-drw-prop-ext-left')?.addEventListener('click', (e) => {
                e.stopPropagation();
                if (!this.selectedDrawingId) return;
                const d = this.store.getDrawingById(this.selectedDrawingId);
                if (d) this.updateSelectedStyle({ extendLeft: !d.style?.extendLeft });
            });
            bar.querySelector('#mc-drw-prop-ext-right')?.addEventListener('click', (e) => {
                e.stopPropagation();
                if (!this.selectedDrawingId) return;
                const d = this.store.getDrawingById(this.selectedDrawingId);
                if (d) this.updateSelectedStyle({ extendRight: !d.style?.extendRight });
            });

            bar.querySelector('#mc-drw-prop-sizer')?.addEventListener('click', (e) => {
                e.stopPropagation();
                if (!this.selectedDrawingId) return;
                const drw = this.store.getDrawingById(this.selectedDrawingId);
                if (drw) window.dispatchEvent(new CustomEvent('mc-apply-drawing-to-sizer', { detail: drw }));
            });

            bar.querySelector('#mc-drw-prop-alert')?.addEventListener('click', (e) => {
                e.stopPropagation();
                if (!this.selectedDrawingId) return;
                const drw = this.store.getDrawingById(this.selectedDrawingId);
                if (drw) window.dispatchEvent(new CustomEvent('mc-create-alert-from-drawing', { detail: drw }));
            });

            bar.querySelector('#mc-drw-prop-settings')?.addEventListener('click', (e) => {
                e.stopPropagation();
                if (!this.selectedDrawingId) return;
                const drw = this.store.getDrawingById(this.selectedDrawingId);
                if (drw) window.dispatchEvent(new CustomEvent('mc-open-drawing-settings', { detail: drw }));
            });

            bar.querySelector('#mc-drw-prop-clone')?.addEventListener('click', (e) => {
                e.stopPropagation();
                this.cloneSelected();
            });

            bar.querySelector('#mc-drw-prop-lock')?.addEventListener('click', (e) => {
                e.stopPropagation();
                if (this.selectedDrawingId) this.toggleDrawingLock(this.selectedDrawingId);
            });

            bar.querySelector('#mc-drw-prop-delete')?.addEventListener('click', (e) => {
                e.stopPropagation();
                this.deleteSelected();
            });

            if (window.lucide && typeof window.lucide.createIcons === 'function') {
                window.lucide.createIcons({ root: bar });
            }
        }

        updateFloatingToolbar() {
            if (!this.floatingToolbar) return;

            if (!this.selectedDrawingId) {
                this.floatingToolbar.style.display = 'none';
                return;
            }

            const drw = this.store.getDrawingById(this.selectedDrawingId);
            if (!drw) {
                this.floatingToolbar.style.display = 'none';
                return;
            }

            const meta = TOOL_CATALOG[drw.type] || {};
            const currentColor = drw.style?.color || '#2962ff';
            const dot = this.floatingToolbar.querySelector('#mc-drw-color-dot');
            if (dot) dot.style.background = currentColor;

            const customInput = this.floatingToolbar.querySelector('#mc-drw-custom-color');
            if (customInput && currentColor && currentColor.startsWith('#')) {
                customInput.value = currentColor;
            }

            const opGroup = this.floatingToolbar.querySelector('#mc-drw-opacity-group');
            if (opGroup) {
                opGroup.style.display = meta.supportsFill ? 'inline-flex' : 'none';
                const opVal = Math.round(((drw.style?.fillOpacity ?? 0.14) * 100));
                const slider = opGroup.querySelector('#mc-drw-prop-opacity');
                const lbl = opGroup.querySelector('#mc-drw-opacity-lbl');
                if (slider) slider.value = String(opVal);
                if (lbl) lbl.textContent = `${opVal}%`;
            }

            const extGroup = this.floatingToolbar.querySelector('#mc-drw-extend-group');
            if (extGroup) {
                extGroup.style.display = meta.supportsExtend ? 'inline-flex' : 'none';
                extGroup.querySelector('#mc-drw-prop-ext-left')?.classList.toggle('active', Boolean(drw.style?.extendLeft));
                extGroup.querySelector('#mc-drw-prop-ext-right')?.classList.toggle('active', Boolean(drw.style?.extendRight));
            }

            const currentWidth = Math.round(drw.style?.lineWidth || 2);
            this.floatingToolbar.querySelectorAll('[data-width]').forEach(b => {
                b.classList.toggle('active', parseInt(b.getAttribute('data-width'), 10) === currentWidth);
            });

            const currentStyle = drw.style?.lineStyle || 'solid';
            this.floatingToolbar.querySelectorAll('[data-style]').forEach(b => {
                b.classList.toggle('active', b.getAttribute('data-style') === currentStyle);
            });

            const sizerGroup = this.floatingToolbar.querySelector('#mc-drw-sizer-group');
            if (sizerGroup) {
                const canSendToSizer = ['longPosition', 'shortPosition', 'measure', 'rectangle', 'horizontalRay', 'horizontalLine'].includes(drw.type);
                sizerGroup.style.display = canSendToSizer ? 'inline-flex' : 'none';
            }

            const lockBtn = this.floatingToolbar.querySelector('#mc-drw-prop-lock');
            if (lockBtn) {
                lockBtn.classList.toggle('active', !!drw.locked);
                lockBtn.title = drw.locked ? 'Unlock drawing' : 'Lock drawing';
            }

            this.floatingToolbar.style.display = 'flex';
        }

        destroy() {
            if (this._attachedSeries && this.primitive && typeof this._attachedSeries.detachPrimitive === 'function') {
                try { this._attachedSeries.detachPrimitive(this.primitive); } catch (_) {}
            }
            this._attachedSeries = null;
            this._requestUpdate = null;
            if (this.interaction) this.interaction.detach();
            if (this.floatingToolbar && this.floatingToolbar.parentNode) {
                this.floatingToolbar.parentNode.removeChild(this.floatingToolbar);
            }
            if (this._fallbackCanvas && this._fallbackCanvas.parentNode) {
                this._fallbackCanvas.parentNode.removeChild(this._fallbackCanvas);
            }
        }
    }

    global.ChartDrawings.DrawingManager = DrawingManager;
})(typeof window !== 'undefined' ? window : globalThis);
