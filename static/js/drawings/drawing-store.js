/**
 * DrawingStore: Storage, Caching, Z-Order, Multi-Timeframe Visibility & History (Undo/Redo)
 * Manages in-memory drawing collections, per-tool style presets, favorites preferences,
 * localStorage fallback, debounced server sync, and command history.
 */
(function (global) {
    'use strict';

    global.ChartDrawings = global.ChartDrawings || {};

    const PRESETS_KEY = 'mc_drawing_tool_presets_v1';
    const UI_PREFS_KEY = 'mc_drawing_ui_prefs_v1';

    const DEFAULT_FAVORITES = ['trendLine', 'horizontalLine', 'rectangle', 'longPosition', 'measure', 'text'];

    class DrawingStore {
        constructor(options = {}) {
            this.symbol = (options.symbol || 'RELIANCE').toUpperCase();
            this.timeframe = options.timeframe || '1d';
            this.drawings = [];

            // Undo/Redo Stacks
            this.undoStack = [];
            this.redoStack = [];
            this.maxHistory = 60;

            // Debounced Persistence
            this.saveTimer = null;
            this.debounceMs = 400;

            this.toolPresets = this.loadToolPresets();
            this.uiPrefs = this.loadUIPrefs();

            // Load initial cached drawings immediately
            this.loadFromLocalStorage();
        }

        setSymbol(symbol, timeframe) {
            this.flushSave();
            this.symbol = (symbol || 'RELIANCE').toUpperCase();
            if (timeframe) this.timeframe = timeframe;
            this.drawings = [];
            this.undoStack = [];
            this.redoStack = [];

            this.loadFromLocalStorage();
            this.fetchFromServer();
        }

        setTimeframe(timeframe) {
            if (timeframe) this.timeframe = timeframe;
        }

        getDrawings() {
            return this.drawings;
        }

        getVisibleDrawings(activeTimeframe = null) {
            const tf = activeTimeframe || this.timeframe;
            return this.drawings.filter(d => {
                if (!d || d.hidden) return false;
                if (d.visibility === 'current' && d.timeframe && tf && d.timeframe !== tf) {
                    return false;
                }
                return true;
            });
        }

        getDrawingById(id) {
            return this.drawings.find(d => d.id === id);
        }

        addDrawing(drawing, recordHistory = true) {
            if (!drawing.id) {
                drawing.id = 'drw_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6);
            }
            if (!drawing.createdAt) drawing.createdAt = Date.now();
            if (!drawing.timeframe) drawing.timeframe = this.timeframe || '1d';
            if (!drawing.visibility) drawing.visibility = 'all';
            drawing.updatedAt = Date.now();

            this.drawings.push(drawing);

            if (recordHistory) {
                this.pushHistory({
                    action: 'CREATE',
                    drawing: JSON.parse(JSON.stringify(drawing))
                });
            }

            this.saveToLocalStorage();
            this.scheduleServerSave();
            return drawing;
        }

        updateDrawing(id, updates, recordHistory = true, historyAction = 'UPDATE') {
            const index = this.drawings.findIndex(d => d.id === id);
            if (index === -1) return null;

            const oldState = JSON.parse(JSON.stringify(this.drawings[index]));

            this.drawings[index] = {
                ...this.drawings[index],
                ...updates,
                updatedAt: Date.now()
            };

            const newState = JSON.parse(JSON.stringify(this.drawings[index]));

            if (recordHistory) {
                this.pushHistory({
                    action: historyAction,
                    id,
                    oldState,
                    newState
                });
            }

            this.saveToLocalStorage();
            this.scheduleServerSave();
            return this.drawings[index];
        }

        removeDrawing(id, recordHistory = true) {
            const index = this.drawings.findIndex(d => d.id === id);
            if (index === -1) return null;

            const removed = this.drawings.splice(index, 1)[0];

            if (recordHistory) {
                this.pushHistory({
                    action: 'DELETE',
                    drawing: JSON.parse(JSON.stringify(removed))
                });
            }

            this.saveToLocalStorage();
            this.scheduleServerSave();
            return removed;
        }

        clearAllDrawings(recordHistory = true) {
            if (this.drawings.length === 0) return;

            const previous = JSON.parse(JSON.stringify(this.drawings));

            if (recordHistory) {
                this.pushHistory({
                    action: 'CLEAR_ALL',
                    drawings: previous
                });
            }

            this.drawings = [];
            this.saveToLocalStorage();
            this.scheduleServerSave();
        }

        // ==================== Z-ORDERING ====================

        bringForward(id) {
            const idx = this.drawings.findIndex(d => d.id === id);
            if (idx === -1 || idx >= this.drawings.length - 1) return false;
            const previous = JSON.parse(JSON.stringify(this.drawings));
            const [item] = this.drawings.splice(idx, 1);
            this.drawings.splice(idx + 1, 0, item);
            this.pushHistory({ action: 'REORDER', oldDrawings: previous, newDrawings: JSON.parse(JSON.stringify(this.drawings)) });
            this.saveToLocalStorage();
            this.scheduleServerSave();
            return true;
        }

        sendBackward(id) {
            const idx = this.drawings.findIndex(d => d.id === id);
            if (idx <= 0) return false;
            const previous = JSON.parse(JSON.stringify(this.drawings));
            const [item] = this.drawings.splice(idx, 1);
            this.drawings.splice(idx - 1, 0, item);
            this.pushHistory({ action: 'REORDER', oldDrawings: previous, newDrawings: JSON.parse(JSON.stringify(this.drawings)) });
            this.saveToLocalStorage();
            this.scheduleServerSave();
            return true;
        }

        bringToFront(id) {
            const idx = this.drawings.findIndex(d => d.id === id);
            if (idx === -1 || idx >= this.drawings.length - 1) return false;
            const previous = JSON.parse(JSON.stringify(this.drawings));
            const [item] = this.drawings.splice(idx, 1);
            this.drawings.push(item);
            this.pushHistory({ action: 'REORDER', oldDrawings: previous, newDrawings: JSON.parse(JSON.stringify(this.drawings)) });
            this.saveToLocalStorage();
            this.scheduleServerSave();
            return true;
        }

        sendToBack(id) {
            const idx = this.drawings.findIndex(d => d.id === id);
            if (idx <= 0) return false;
            const previous = JSON.parse(JSON.stringify(this.drawings));
            const [item] = this.drawings.splice(idx, 1);
            this.drawings.unshift(item);
            this.pushHistory({ action: 'REORDER', oldDrawings: previous, newDrawings: JSON.parse(JSON.stringify(this.drawings)) });
            this.saveToLocalStorage();
            this.scheduleServerSave();
            return true;
        }

        // ==================== PRESETS & UI PREFS ====================

        loadToolPresets() {
            try {
                const raw = localStorage.getItem(PRESETS_KEY);
                return raw ? JSON.parse(raw) : {};
            } catch (_) {
                return {};
            }
        }

        getToolPreset(type) {
            return (this.toolPresets && this.toolPresets[type]) ? { ...this.toolPresets[type] } : null;
        }

        saveToolPreset(type, style) {
            if (!type || !style) return;
            this.toolPresets[type] = { ...style };
            try {
                localStorage.setItem(PRESETS_KEY, JSON.stringify(this.toolPresets));
            } catch (_) {}
        }

        loadUIPrefs() {
            const defaults = {
                favorites: [...DEFAULT_FAVORITES],
                showFavoritesBar: true,
                favoritesPos: null,
                floatingPos: null,
                stayInDrawingMode: false,
                lastGroupTools: {}
            };
            try {
                const raw = localStorage.getItem(UI_PREFS_KEY);
                if (!raw) return defaults;
                const parsed = JSON.parse(raw);
                return {
                    ...defaults,
                    ...parsed,
                    favorites: Array.isArray(parsed.favorites) ? parsed.favorites : defaults.favorites,
                    lastGroupTools: parsed.lastGroupTools && typeof parsed.lastGroupTools === 'object' ? parsed.lastGroupTools : {}
                };
            } catch (_) {
                return defaults;
            }
        }

        saveUIPrefs(partial) {
            this.uiPrefs = { ...this.uiPrefs, ...partial };
            try {
                localStorage.setItem(UI_PREFS_KEY, JSON.stringify(this.uiPrefs));
            } catch (_) {}
            return this.uiPrefs;
        }

        // ==================== UNDO / REDO ====================

        pushHistory(entry) {
            this.undoStack.push(entry);
            if (this.undoStack.length > this.maxHistory) {
                this.undoStack.shift();
            }
            this.redoStack = [];
        }

        canUndo() {
            return this.undoStack.length > 0;
        }

        canRedo() {
            return this.redoStack.length > 0;
        }

        undo() {
            if (!this.canUndo()) return null;
            const entry = this.undoStack.pop();

            switch (entry.action) {
                case 'CREATE': {
                    const idx = this.drawings.findIndex(d => d.id === entry.drawing.id);
                    if (idx !== -1) this.drawings.splice(idx, 1);
                    this.redoStack.push(entry);
                    break;
                }
                case 'DELETE': {
                    this.drawings.push(entry.drawing);
                    this.redoStack.push(entry);
                    break;
                }
                case 'UPDATE':
                case 'STYLE_CHANGE':
                case 'MOVE':
                case 'RESIZE':
                case 'EDIT_TEXT': {
                    const idx = this.drawings.findIndex(d => d.id === entry.id);
                    if (idx !== -1) {
                        this.drawings[idx] = JSON.parse(JSON.stringify(entry.oldState));
                    }
                    this.redoStack.push(entry);
                    break;
                }
                case 'REORDER': {
                    this.drawings = JSON.parse(JSON.stringify(entry.oldDrawings));
                    this.redoStack.push(entry);
                    break;
                }
                case 'CLEAR_ALL': {
                    this.drawings = JSON.parse(JSON.stringify(entry.drawings));
                    this.redoStack.push(entry);
                    break;
                }
            }

            this.saveToLocalStorage();
            this.scheduleServerSave();
            return entry;
        }

        redo() {
            if (!this.canRedo()) return null;
            const entry = this.redoStack.pop();

            switch (entry.action) {
                case 'CREATE': {
                    this.drawings.push(entry.drawing);
                    this.undoStack.push(entry);
                    break;
                }
                case 'DELETE': {
                    const idx = this.drawings.findIndex(d => d.id === entry.drawing.id);
                    if (idx !== -1) this.drawings.splice(idx, 1);
                    this.undoStack.push(entry);
                    break;
                }
                case 'UPDATE':
                case 'STYLE_CHANGE':
                case 'MOVE':
                case 'RESIZE':
                case 'EDIT_TEXT': {
                    const idx = this.drawings.findIndex(d => d.id === entry.id);
                    if (idx !== -1) {
                        this.drawings[idx] = JSON.parse(JSON.stringify(entry.newState));
                    }
                    this.undoStack.push(entry);
                    break;
                }
                case 'REORDER': {
                    this.drawings = JSON.parse(JSON.stringify(entry.newDrawings));
                    this.undoStack.push(entry);
                    break;
                }
                case 'CLEAR_ALL': {
                    this.drawings = [];
                    this.undoStack.push(entry);
                    break;
                }
            }

            this.saveToLocalStorage();
            this.scheduleServerSave();
            return entry;
        }

        // ==================== PERSISTENCE ====================

        getStorageKey() {
            return `momentum_drawings_${this.symbol}`;
        }

        loadFromLocalStorage() {
            try {
                const key = this.getStorageKey();
                const raw = localStorage.getItem(key);
                if (raw) {
                    const parsed = JSON.parse(raw);
                    if (Array.isArray(parsed)) {
                        this.drawings = parsed;
                    }
                }
            } catch (e) {
                console.warn('[DrawingStore] Failed to read from localStorage:', e);
            }
        }

        saveToLocalStorage() {
            try {
                const key = this.getStorageKey();
                localStorage.setItem(key, JSON.stringify(this.drawings));
            } catch (e) {
                console.warn('[DrawingStore] Failed to write to localStorage:', e);
            }
        }

        scheduleServerSave() {
            if (this.saveTimer) {
                clearTimeout(this.saveTimer);
            }
            this.saveTimer = setTimeout(() => {
                this.saveToServer();
            }, this.debounceMs);
        }

        flushSave() {
            if (this.saveTimer) {
                clearTimeout(this.saveTimer);
                this.saveTimer = null;
                this.saveToServer();
            }
        }

        async saveToServer() {
            if (!this.symbol) return;
            const payload = {
                symbol: this.symbol,
                timeframe: this.timeframe,
                drawings: this.drawings
            };

            try {
                await fetch('/api/drawings', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
            } catch (e) {
                // Silently keep local copy if offline or network glitch
            }
        }

        async fetchFromServer() {
            if (!this.symbol) return;
            const requestedSymbol = this.symbol;
            try {
                const res = await fetch(`/api/drawings?symbol=${encodeURIComponent(requestedSymbol)}`);
                if (!res.ok) return;
                const json = await res.json();
                if (this.symbol !== requestedSymbol) return;
                if (json && json.success && Array.isArray(json.drawings)) {
                    if (json.drawings.length > 0) {
                        this.drawings = json.drawings;
                        this.saveToLocalStorage();
                        if (typeof this.onRemoteLoaded === 'function') this.onRemoteLoaded();
                    }
                }
            } catch (e) {
                // Offline fallback already loaded from localStorage
            }
        }
    }

    global.ChartDrawings.DrawingStore = DrawingStore;
})(typeof window !== 'undefined' ? window : globalThis);
