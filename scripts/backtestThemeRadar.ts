/**
 * Strictly Causal Walk-Forward Backtest CLI for Theme Radar (Phase P1.4)
 *
 * Runs weekly Friday snapshots over actual DailyBar history (2024-12-18 -> 2026-12-30,
 * ~508 NSE trading days) using a SINGLE bounded raw SQL query (zero pool pressure).
 *
 * Strict causality rules:
 *  - Every feature at snapshot t uses ONLY bars <= t (never reads live EpFeature or screener flags).
 *  - Setup Density is computed strictly from DailyBar <= t:
 *      20D/50D high breakout on >= 1.8x 20D avg volume OR tight VCP base breakout (10D range <= 10%).
 *  - NSE Execution Realism:
 *      Enter at t+1 open; skip entries locked at upper circuit
 *      (open == high && high == low, OR open == high && gap >= 4.8%);
 *      deduct 30 bps round-trip slippage + STT/brokerage.
 *  - Explicit bias disclosure: survivorship bias + static current-day industry classification.
 */

import fs from 'node:fs';
import path from 'node:path';
import { prisma, ensurePrismaConnected } from '../src/db/prisma.js';
import {
  classifyLifecycleRegime,
  computeCrossSectionalHeatScores,
  computePivotAndAtrStop,
  computeSpearmanRankIc,
  empiricalBayesShrink,
  medianNumber,
  round1,
  round2,
} from '../src/services/themeScoringEngine.js';

const ROUND_TRIP_COST = 0.003; // 30 bps
const MIN_HISTORY_FOR_SIGNAL = 120; // warm up SMA50 + 60D excess + liquidity; also tracks 200DMA when >= 200

interface RawBarRow {
  symbol: string;
  tradeDate: string;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number;
  volume: number | null;
}

interface SymMatrix {
  symbol: string;
  industry: string;
  open: Float64Array;
  high: Float64Array;
  low: Float64Array;
  close: Float64Array;
  volume: Float64Array;
  hasBar: Uint8Array;
}

function normSym(raw: any): string {
  return String(raw || '')
    .toUpperCase()
    .trim()
    .replace(/^NSE:/i, '')
    .replace(/^BSE:/i, '')
    .replace(/\.NS$/i, '')
    .replace(/-EQ$/i, '');
}

function loadStaticIndustryMap(): Map<string, string> {
  const map = new Map<string, string>();
  const cacheCandidates = [
    path.join(process.cwd(), 'data', 'theme_radar_materialized_v2.json'),
    path.join(process.cwd(), 'cache', 'universe_cache.json'),
  ];
  try {
    const matPath = cacheCandidates[0];
    if (fs.existsSync(matPath)) {
      const mat = JSON.parse(fs.readFileSync(matPath, 'utf8'));
      const themes = mat?.materialized?.data?.overview?.themes || [];
      for (const t of themes) {
        const ind = String(t?.name || '').trim();
        for (const st of Array.isArray(t?.stocks) ? t.stocks : []) {
          const sym = normSym(st?.symbol);
          if (sym && ind) map.set(sym, ind);
        }
      }
    }
  } catch { /* fallback below */ }

  try {
    const profPath = path.join(process.cwd(), 'data', 'theme_radar_enriched_profiles.json');
    if (fs.existsSync(profPath)) {
      const prof = JSON.parse(fs.readFileSync(profPath, 'utf8'));
      for (const [k, entry] of Object.entries<any>(prof || {})) {
        const sym = normSym(entry?.data?.symbol || k);
        if (!sym || map.has(sym)) continue;
        const seg = String(entry?.data?.endMarkets?.[0] || entry?.data?.segments || '').split(/[;,]/)[0].trim();
        if (seg && seg.length >= 3 && seg.length <= 42) map.set(sym, seg);
      }
    }
  } catch { /* optional */ }
  return map;
}

function isUpperCircuitEntry(barOpen: number, barHigh: number, barLow: number, prevClose: number): boolean {
  if (!(barOpen > 0 && barHigh > 0 && barLow > 0)) return true;
  if (Math.abs(barOpen - barHigh) <= 1e-6 && Math.abs(barHigh - barLow) <= 1e-6) return true;
  if (prevClose > 0 && Math.abs(barOpen - barHigh) <= 1e-6 && (barOpen - prevClose) / prevClose >= 0.048) {
    return true;
  }
  return false;
}

function smaAt(arr: Float64Array, has: Uint8Array, idx: number, period: number): number | null {
  if (idx < period - 1) return null;
  let sum = 0, cnt = 0;
  for (let i = idx - period + 1; i <= idx; i++) {
    if (has[i] && arr[i] > 0) { sum += arr[i]; cnt++; }
  }
  return cnt >= Math.floor(period * 0.75) ? sum / cnt : null;
}

function avgVolAt(vol: Float64Array, has: Uint8Array, idx: number, period: number): number | null {
  if (idx < 0) return null;
  const start = Math.max(0, idx - period + 1);
  let sum = 0, cnt = 0;
  for (let i = start; i <= idx; i++) {
    if (has[i] && vol[i] >= 0) { sum += vol[i]; cnt++; }
  }
  return cnt >= Math.max(3, Math.floor(period * 0.6)) ? sum / cnt : null;
}

function avgTrAt(s: SymMatrix, idx: number, period: number): number | null {
  if (idx < 1) return null;
  const start = Math.max(1, idx - period + 1);
  let sum = 0, cnt = 0;
  for (let i = start; i <= idx; i++) {
    if (!s.hasBar[i] || !s.hasBar[i - 1]) continue;
    const h = s.high[i], l = s.low[i], pc = s.close[i - 1];
    if (!(h > 0 && l > 0 && pc > 0)) continue;
    sum += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    cnt++;
  }
  return cnt >= Math.max(3, Math.floor(period * 0.6)) ? sum / cnt : null;
}

async function main() {
  const t0 = Date.now();
  await ensurePrismaConnected();

  const indMap = loadStaticIndustryMap();
  const targetSymbols = Array.from(new Set([...indMap.keys(), 'MONIFTY500']));
  if (targetSymbols.length < 50) {
    throw new Error('Industry mapping too sparse; ensure theme_radar_materialized_v2.json exists.');
  }

  // Single bounded raw SQL query over all available NSE history for mapped symbols + benchmark
  const rows = await prisma.$queryRaw<RawBarRow[]>`
    SELECT symbol, "tradeDate", open, high, low, close, volume
    FROM "DailyBar"
    WHERE exchange = 'NSE'
      AND close > 0
      AND symbol = ANY(${targetSymbols}::text[])
    ORDER BY symbol ASC, "tradeDate" ASC
  `;

  const dateSet = new Set<string>();
  const rawBySym = new Map<string, Map<string, RawBarRow>>();
  for (const r of rows) {
    const sym = normSym(r.symbol);
    const dt = String(r.tradeDate).slice(0, 10);
    dateSet.add(dt);
    let m = rawBySym.get(sym);
    if (!m) { m = new Map(); rawBySym.set(sym, m); }
    m.set(dt, r);
  }

  const dates = Array.from(dateSet).sort();
  const T = dates.length;
  const minDate = dates[0] || '';
  const maxDate = dates[T - 1] || '';

  const matrices: SymMatrix[] = [];
  let monifty: SymMatrix | null = null;
  for (const [sym, dm] of rawBySym.entries()) {
    if (dm.size < 100) continue;
    const open = new Float64Array(T);
    const high = new Float64Array(T);
    const low = new Float64Array(T);
    const close = new Float64Array(T);
    const volume = new Float64Array(T);
    const hasBar = new Uint8Array(T);

    for (let d = 0; d < T; d++) {
      const b = dm.get(dates[d]);
      if (b && Number(b.close) > 0) {
        const c = Number(b.close);
        open[d] = Number(b.open) > 0 ? Number(b.open) : c;
        high[d] = Number(b.high) > 0 ? Number(b.high) : c;
        low[d] = Number(b.low) > 0 ? Number(b.low) : c;
        close[d] = c;
        volume[d] = Number(b.volume) >= 0 ? Number(b.volume) : 0;
        hasBar[d] = 1;
      }
    }
    const sm: SymMatrix = {
      symbol: sym,
      industry: indMap.get(sym) || 'Unmapped',
      open, high, low, close, volume, hasBar,
    };
    if (sym === 'MONIFTY500') monifty = sm;
    else if (indMap.has(sym)) matrices.push(sm);
  }

  // Pick weekly Friday (or last trading day of each ISO week) snapshots post-warmup
  const weekLastIdx = new Map<string, number>();
  for (let d = MIN_HISTORY_FOR_SIGNAL; d < T - 11; d++) {
    const dt = new Date(`${dates[d]}T00:00:00Z`);
    const day = dt.getUTCDay();
    const monday = new Date(dt.valueOf() - ((day + 6) % 7) * 86400_000).toISOString().slice(0, 10);
    weekLastIdx.set(monday, d);
  }
  const snapIndices = Array.from(weekLastIdx.values()).sort((a, b) => a - b);

  console.log(
    `[BacktestThemeRadar] Loaded ${matrices.length} mapped NSE symbols × ${T} trading days (${minDate} -> ${maxDate}) in ${Date.now() - t0}ms | Weekly snapshots=${snapIndices.length} | MONIFTY500=${monifty ? 'yes' : 'no'}`
  );

  // Collectors for Before (35/30/20/15) vs After (45/30/15/10) Spearman IC & Quintile spreads
  const themeObs: Array<{
    date: string;
    industry: string;
    heat: number;
    heatPrior35: number;
    breadthPillar: number;
    momentumVolPillar: number;
    triggerPillar: number;
    fwd10: number | null;
    fwd20: number | null;
    fwd60: number | null;
    niftyFwd20: number | null;
  }> = [];

  interface TradeStats {
    totalEntries: number;
    skippedUpperCircuit: number;
    skippedGapChases: number;
    targetHitCount: number;
    stopHitCount: number;
    timeExitPositiveCount: number;
    returns: number[];
  }
  const makeStats = (): TradeStats => ({
    totalEntries: 0,
    skippedUpperCircuit: 0,
    skippedGapChases: 0,
    targetHitCount: 0,
    stopHitCount: 0,
    timeExitPositiveCount: 0,
    returns: [],
  });
  const uncondStats = makeStats();
  const condStats = makeStats();

  const bucketsByInd = new Map<string, SymMatrix[]>();
  for (const s of matrices) {
    let list = bucketsByInd.get(s.industry);
    if (!list) { list = []; bucketsByInd.set(s.industry, list); }
    list.push(s);
  }
  const validIndustries = Array.from(bucketsByInd.entries()).filter(([, list]) => list.length >= 3);

  const forwardReturnAt = (s: SymMatrix, t: number, horizon: number): number | null => {
    const entryIdx = t + 1;
    const exitIdx = entryIdx + horizon;
    if (exitIdx >= T || !s.hasBar[entryIdx] || !s.hasBar[exitIdx] || !s.hasBar[t]) return null;
    if (isUpperCircuitEntry(s.open[entryIdx], s.high[entryIdx], s.low[entryIdx], s.close[t])) {
      return null;
    }
    const entryPx = s.open[entryIdx];
    const exitPx = s.close[exitIdx];
    if (!(entryPx > 0 && exitPx > 0)) return null;
    return (exitPx - entryPx) / entryPx - ROUND_TRIP_COST;
  };

  for (const t of snapIndices) {
    // Market-wide causal stats at day t
    const mktRet20List: number[] = [];
    let mktA50 = 0, mktA50Den = 0;
    let mktTrig = 0, mktTrigDen = 0;

    interface StockSnap {
      s: SymMatrix;
      close: number;
      above50: boolean;
      above20Now: boolean;
      above20Prev10: boolean;
      sma200: number | null;
      high52: number;
      ext20: number | null;
      ret20: number | null;
      rvRatio: number;
      adtv20Cr: number;
      hasSetup: boolean;
      pivot10d: number;
      atr14: number | null;
      range10Pct: number | null;
      atrRatio: number | null;
      volDry: boolean;
      fwd10: number | null;
      fwd20: number | null;
      fwd60: number | null;
    }

    const snapBySym = new Map<string, StockSnap>();
    for (const s of matrices) {
      if (!s.hasBar[t] || s.close[t] <= 0) continue;
      const c = s.close[t];
      const s20 = smaAt(s.close, s.hasBar, t, 20);
      const s20p = smaAt(s.close, s.hasBar, t - 10, 20);
      const s50 = smaAt(s.close, s.hasBar, t, 50);
      const s200 = t >= 199 ? smaAt(s.close, s.hasBar, t, 200) : null;
      if (s20 === null || s50 === null) continue;

      const ret20 = t >= 20 && s.hasBar[t - 20] && s.close[t - 20] > 0
        ? ((c - s.close[t - 20]) / s.close[t - 20]) * 100
        : null;

      // Strictly causal volume metrics <= t
      let rv5 = 0, rv5c = 0, rv20 = 0, rv20c = 0, rv50 = 0, rv50c = 0;
      for (let d = Math.max(0, t - 49); d <= t; d++) {
        if (!s.hasBar[d]) continue;
        const rv = (s.close[d] * s.volume[d]) / 1e7;
        rv50 += rv; rv50c++;
        if (d >= t - 19) { rv20 += rv; rv20c++; }
        if (d >= t - 4) { rv5 += rv; rv5c++; }
      }
      const adtv20Cr = rv20c ? rv20 / rv20c : 0;
      const rvRatio = rv50c && rv50 > 0 ? (rv5 / Math.max(1, rv5c)) / (rv50 / rv50c) : 1;

      const v5 = avgVolAt(s.volume, s.hasBar, t, 5);
      const v20 = avgVolAt(s.volume, s.hasBar, t, 20);
      const v50 = avgVolAt(s.volume, s.hasBar, t, 50);
      const volDry = v5 !== null && v50 !== null && v50 > 0 && v5 < 0.85 * v50;

      // Strictly causal Setup Density: 20D/50D high breakout on >= 1.8x 20D avg volume OR tight VCP base breakout
      let prevHi20 = 0, hi10 = 0, lo10 = Infinity, high52 = 0;
      for (let d = Math.max(0, t - 251); d <= t; d++) {
        if (s.hasBar[d] && s.high[d] > high52) high52 = s.high[d];
      }
      for (let d = Math.max(0, t - 20); d < t; d++) {
        if (s.hasBar[d] && s.high[d] > prevHi20) prevHi20 = s.high[d];
      }
      for (let d = Math.max(0, t - 9); d <= t; d++) {
        if (s.hasBar[d]) {
          if (s.high[d] > hi10) hi10 = s.high[d];
          if (s.low[d] > 0 && s.low[d] < lo10) lo10 = s.low[d];
        }
      }
      const range10Pct = lo10 < Infinity && c > 0 ? ((hi10 - lo10) / c) * 100 : null;
      const atr10 = avgTrAt(s, t, 10);
      const atr14 = avgTrAt(s, t, 14);
      const atr50 = avgTrAt(s, t, 50);
      const atrRatio = atr10 !== null && atr50 !== null && atr50 > 0 ? atr10 / atr50 : null;

      const isBreakout20 = prevHi20 > 0 && c > prevHi20 && v20 !== null && v20 > 0 && s.volume[t] >= 1.8 * v20;
      const isVcpBreak = range10Pct !== null && range10Pct <= 10 && prevHi20 > 0 && c >= prevHi20 * 0.99 && v20 !== null && v20 > 0 && s.volume[t] >= 1.4 * v20;
      const hasSetup = isBreakout20 || isVcpBreak;

      const above50 = c > s50;
      const above20Now = c > s20;
      const above20Prev10 = s20p !== null && s.hasBar[t - 10] ? s.close[t - 10] > s20p : above20Now;

      mktA50Den++; if (above50) mktA50++;
      mktTrigDen++; if (hasSetup) mktTrig++;
      if (ret20 !== null && adtv20Cr >= 1) mktRet20List.push(ret20);

      snapBySym.set(s.symbol, {
        s, close: c, above50, above20Now, above20Prev10,
        sma200: s200, high52,
        ext20: s20 > 0 ? ((c - s20) / s20) * 100 : null,
        ret20, rvRatio, adtv20Cr, hasSetup, pivot10d: hi10, atr14, range10Pct, atrRatio, volDry,
        fwd10: forwardReturnAt(s, t, 10),
        fwd20: forwardReturnAt(s, t, 20),
        fwd60: forwardReturnAt(s, t, 60),
      });
    }

    const mktB50 = mktA50Den ? mktA50 / mktA50Den : 0.45;
    const mktTrigMean = mktTrigDen ? mktTrig / mktTrigDen : 0.05;
    const mktRet20 = medianNumber(mktRet20List) ?? 0;

    // Forward equal-weight market returns for excess calculation
    const mktFwd10Vals = Array.from(snapBySym.values()).map(x => x.fwd10).filter((v): v is number => v !== null);
    const mktFwd20Vals = Array.from(snapBySym.values()).map(x => x.fwd20).filter((v): v is number => v !== null);
    const mktFwd60Vals = Array.from(snapBySym.values()).map(x => x.fwd60).filter((v): v is number => v !== null);
    const mktFwd10 = mktFwd10Vals.length ? mktFwd10Vals.reduce((a, b) => a + b, 0) / mktFwd10Vals.length : 0;
    const mktFwd20 = mktFwd20Vals.length ? mktFwd20Vals.reduce((a, b) => a + b, 0) / mktFwd20Vals.length : 0;
    const mktFwd60 = mktFwd60Vals.length ? mktFwd60Vals.reduce((a, b) => a + b, 0) / mktFwd60Vals.length : 0;
    const niftyFwd20 = monifty ? forwardReturnAt(monifty, t, 20) : null;

    const heatInputs: Array<{
      id: string;
      shrunkBreadth50Pct: number;
      deltaBreadth20_10d: number;
      medianExcessRet20d: number;
      medianRupeeVolRatio: number;
      shrunkTriggerDensity: number;
      catalystVelocity: number;
      members: StockSnap[];
      shrunkB50Pct: number;
      deltaB20: number;
      excessRet20: number;
      medExt50: number;
      trigCount: number;
      fwd10: number | null;
      fwd20: number | null;
      fwd60: number | null;
    }> = [];

    for (const [indName, symList] of validIndustries) {
      const members = symList.map(sm => snapBySym.get(sm.symbol)).filter((x): x is StockSnap => Boolean(x));
      if (members.length < 3) continue;

      const a50 = members.filter(m => m.above50).length;
      const b20Now = (members.filter(m => m.above20Now).length / members.length) * 100;
      const b20Prev = (members.filter(m => m.above20Prev10).length / members.length) * 100;
      const trig = members.filter(m => m.hasSetup).length;
      const r20 = medianNumber(members.map(m => m.ret20).filter((v): v is number => v !== null)) ?? 0;
      const rv = medianNumber(members.map(m => m.rvRatio)) ?? 1;
      const shrunkB50Pct = empiricalBayesShrink(a50, members.length, mktB50, 6) * 100;
      const deltaB20 = b20Now - b20Prev;
      const excessRet20 = r20 - mktRet20;

      const ext50List = members
        .map(m => {
          const s50 = smaAt(m.s.close, m.s.hasBar, t, 50);
          return s50 && s50 > 0 ? ((m.close - s50) / s50) * 100 : null;
        })
        .filter((v): v is number => v !== null);
      const medExt50 = medianNumber(ext50List) ?? 0;

      const f10s = members.map(m => m.fwd10).filter((v): v is number => v !== null);
      const f20s = members.map(m => m.fwd20).filter((v): v is number => v !== null);
      const f60s = members.map(m => m.fwd60).filter((v): v is number => v !== null);

      heatInputs.push({
        id: indName,
        shrunkBreadth50Pct: shrunkB50Pct,
        deltaBreadth20_10d: deltaB20,
        medianExcessRet20d: excessRet20,
        medianRupeeVolRatio: rv,
        shrunkTriggerDensity: empiricalBayesShrink(trig, members.length, mktTrigMean, 6),
        catalystVelocity: 0,
        members,
        shrunkB50Pct,
        deltaB20,
        excessRet20,
        medExt50,
        trigCount: trig,
        fwd10: f10s.length >= 2 ? (f10s.reduce((a, b) => a + b, 0) / f10s.length) - mktFwd10 : null,
        fwd20: f20s.length >= 2 ? (f20s.reduce((a, b) => a + b, 0) / f20s.length) - mktFwd20 : null,
        fwd60: f60s.length >= 2 ? (f60s.reduce((a, b) => a + b, 0) / f60s.length) - mktFwd60 : null,
      });

      // Arm 1: Unconditioned Gate 1 Technical Laggards (+12% / -7%, 40D, t+1 open)
      if (t + 41 < T) {
        for (const m of members) {
          const ok200 = m.sma200 !== null ? m.close > m.sma200 * 0.97 : true;
          const ok52 = m.high52 > 0 && m.close >= 0.75 * m.high52;
          const okExt = m.ext20 !== null && m.ext20 >= -3 && m.ext20 <= 6;
          const okVcp = m.atrRatio !== null && m.atrRatio <= 0.8 && m.range10Pct !== null && m.range10Pct <= 10 && m.volDry;
          const okLiq = m.adtv20Cr >= 3;
          if (!ok200 || !ok52 || !okExt || !okVcp || !okLiq) continue;

          const entryIdx = t + 1;
          if (!m.s.hasBar[entryIdx]) continue;
          if (isUpperCircuitEntry(m.s.open[entryIdx], m.s.high[entryIdx], m.s.low[entryIdx], m.s.close[t])) {
            uncondStats.skippedUpperCircuit++;
            continue;
          }
          const entryPx = m.s.open[entryIdx];
          if (!(entryPx > 0)) continue;

          const targetPx = entryPx * 1.12;
          const stopPx = entryPx * 0.93;
          let outcome: 'target' | 'stop' | 'time' = 'time';
          let exitRet = 0;
          for (let h = 1; h <= 40 && entryIdx + h < T; h++) {
            const idx = entryIdx + h;
            if (!m.s.hasBar[idx]) continue;
            if (m.s.low[idx] <= stopPx) { outcome = 'stop'; exitRet = -0.07 - ROUND_TRIP_COST; break; }
            if (m.s.high[idx] >= targetPx) { outcome = 'target'; exitRet = 0.12 - ROUND_TRIP_COST; break; }
            if (h === 40) exitRet = (m.s.close[idx] - entryPx) / entryPx - ROUND_TRIP_COST;
          }
          uncondStats.totalEntries++;
          if (outcome === 'target') uncondStats.targetHitCount++;
          else if (outcome === 'stop') uncondStats.stopHitCount++;
          else if (exitRet > 0) uncondStats.timeExitPositiveCount++;
          uncondStats.returns.push(exitRet);
        }
      }
    }

    if (heatInputs.length < 15) continue;
    const scored = computeCrossSectionalHeatScores(heatInputs);
    const byId = new Map(heatInputs.map(h => [h.id, h]));

    // Determine Top-Quartile Heat threshold (>= 75th pct) for Conditioned Sympathy Laggards
    const heatSorted = scored.map(sc => sc.heatScore).sort((a, b) => a - b);
    const q75Heat = heatSorted[Math.floor(heatSorted.length * 0.75)] ?? 65;

    for (const sc of scored) {
      const h = byId.get(sc.id)!;
      // Prior P0/P1 baseline composite (35 / 30 / 20 / 15 with catalyst=0)
      const heatPrior35 = Math.round(
        0.35 * sc.breadthPillar + 0.30 * sc.momentumVolPillar + 0.20 * sc.triggerPillar
      );
      themeObs.push({
        date: dates[t],
        industry: sc.id,
        heat: sc.heatScore,
        heatPrior35,
        breadthPillar: sc.breadthPillar,
        momentumVolPillar: sc.momentumVolPillar,
        triggerPillar: sc.triggerPillar,
        fwd10: h.fwd10,
        fwd20: h.fwd20,
        fwd60: h.fwd60,
        niftyFwd20: niftyFwd20 !== null && h.fwd20 !== null ? h.fwd20 + mktFwd20 - niftyFwd20 : null,
      });

      // Arm 2: Conditioned Sympathy Laggards (Top-Quartile Heat + Emerging/Accelerating lifecycle,
      // 10D pivot breakout within t+1..t+5, max(open, pivot10d), skip gap >5% or UC,
      // 2.2xATR14 stop clamped [-12%, -5%], +18% target, 60D max hold)
      const lifecycle = classifyLifecycleRegime({
        shrunkBreadth50Pct: h.shrunkB50Pct,
        excessRet20d: h.excessRet20,
        deltaBreadth20_10d: h.deltaB20,
        medianExtFrom50Dma: h.medExt50,
        triggeredCount: h.trigCount,
        catalystScore: 0,
      });
      const isHotWarming = sc.heatScore >= q75Heat && (lifecycle === 'Emerging' || lifecycle === 'Accelerating');
      if (!isHotWarming || t + 66 >= T) continue;

      for (const m of h.members) {
        const ok200 = m.sma200 !== null ? m.close > m.sma200 * 0.97 : true;
        const ok52 = m.high52 > 0 && m.close >= 0.75 * m.high52;
        const okExt = m.ext20 !== null && m.ext20 >= -3 && m.ext20 <= 6;
        const okVcp = m.atrRatio !== null && m.atrRatio <= 0.8 && m.range10Pct !== null && m.range10Pct <= 10 && m.volDry;
        const okLiq = m.adtv20Cr >= 3;
        if (!ok200 || !ok52 || !okExt || !okVcp || !okLiq || !(m.pivot10d > 0)) continue;

        let triggerIdx = -1;
        for (let k = 1; k <= 5; k++) {
          const d = t + k;
          if (!m.s.hasBar[d]) continue;
          if (m.s.high[d] >= m.pivot10d) {
            triggerIdx = d;
            break;
          }
        }
        if (triggerIdx < 0) continue;

        const prevClose = m.s.close[Math.max(0, triggerIdx - 1)];
        const openPx = m.s.open[triggerIdx];
        if (isUpperCircuitEntry(openPx, m.s.high[triggerIdx], m.s.low[triggerIdx], prevClose)) {
          condStats.skippedUpperCircuit++;
          continue;
        }
        if (openPx > m.pivot10d * 1.05) {
          condStats.skippedGapChases++;
          continue;
        }
        const entryPx = Math.max(openPx, m.pivot10d);
        const { atrStopPrice } = computePivotAndAtrStop(entryPx, entryPx, m.atr14);
        const targetPx = entryPx * 1.18;

        let outcome: 'target' | 'stop' | 'time' = 'time';
        let exitRet = 0;
        for (let step = 1; step <= 60 && triggerIdx + step < T; step++) {
          const idx = triggerIdx + step;
          if (!m.s.hasBar[idx]) continue;
          if (m.s.low[idx] <= atrStopPrice) {
            outcome = 'stop';
            exitRet = (atrStopPrice - entryPx) / entryPx - ROUND_TRIP_COST;
            break;
          }
          if (m.s.high[idx] >= targetPx) {
            outcome = 'target';
            exitRet = 0.18 - ROUND_TRIP_COST;
            break;
          }
          if (step === 60) {
            exitRet = (m.s.close[idx] - entryPx) / entryPx - ROUND_TRIP_COST;
          }
        }
        condStats.totalEntries++;
        if (outcome === 'target') condStats.targetHitCount++;
        else if (outcome === 'stop') condStats.stopHitCount++;
        else if (exitRet > 0) condStats.timeExitPositiveCount++;
        condStats.returns.push(exitRet);
      }
    }
  }

  // Aggregate metrics
  const icFor = (key: 'heat' | 'heatPrior35' | 'breadthPillar' | 'momentumVolPillar' | 'triggerPillar', fwd: 'fwd10' | 'fwd20' | 'fwd60') => {
    const xs: number[] = [];
    const ys: number[] = [];
    for (const o of themeObs) {
      const y = o[fwd];
      if (y === null || !Number.isFinite(y)) continue;
      xs.push(o[key]);
      ys.push(y);
    }
    return computeSpearmanRankIc(xs, ys);
  };

  const quintileSpread = (key: 'heat' | 'heatPrior35', fwd: 'fwd10' | 'fwd20' | 'fwd60') => {
    const valid = themeObs.filter(o => o[fwd] !== null).sort((a, b) => a[key] - b[key]);
    if (valid.length < 20) return null;
    const qSize = Math.floor(valid.length / 5);
    const q5 = valid.slice(0, qSize).map(x => x[fwd]! * 100);
    const q1 = valid.slice(valid.length - qSize).map(x => x[fwd]! * 100);
    const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
    const winRate = (a: number[]) => (a.filter(x => x > 0).length / a.length) * 100;
    return {
      topQ1MeanPct: round2(mean(q1)),
      topQ1MedianPct: round2(medianNumber(q1) ?? 0),
      topQ1WinRatePct: round1(winRate(q1)),
      bottomQ5MeanPct: round2(mean(q5)),
      bottomQ5MedianPct: round2(medianNumber(q5) ?? 0),
      spreadMeanPct: round2(mean(q1) - mean(q5)),
      nPerQuintile: qSize,
    };
  };

  const summarizeTrades = (st: TradeStats) => {
    const retsPct = st.returns.map(r => r * 100);
    const wins = retsPct.filter(r => r > 0);
    const losses = retsPct.filter(r => r <= 0);
    const grossWin = wins.reduce((a, b) => a + b, 0);
    const grossLoss = Math.abs(losses.reduce((a, b) => a + b, 0));
    return {
      tradeCount: st.totalEntries,
      skippedUpperCircuit: st.skippedUpperCircuit,
      skippedGapChases: st.skippedGapChases,
      targetHitCount: st.targetHitCount,
      stopHitCount: st.stopHitCount,
      timeExitPositiveCount: st.timeExitPositiveCount,
      targetHitRatePct: st.totalEntries ? round1((st.targetHitCount / st.totalEntries) * 100) : null,
      stopHitRatePct: st.totalEntries ? round1((st.stopHitCount / st.totalEntries) * 100) : null,
      winRatePct: retsPct.length ? round1((wins.length / retsPct.length) * 100) : null,
      avgWinPct: wins.length ? round2(grossWin / wins.length) : null,
      avgLossPct: losses.length ? round2(losses.reduce((a, b) => a + b, 0) / losses.length) : null,
      profitFactor: grossLoss > 0 ? round2(grossWin / grossLoss) : (grossWin > 0 ? 99 : null),
      meanNetRetPct: retsPct.length ? round2(retsPct.reduce((a, b) => a + b, 0) / retsPct.length) : null,
      medianNetRetPct: retsPct.length ? round2(medianNumber(retsPct) ?? 0) : null,
    };
  };

  const report = {
    generatedAt: new Date().toISOString(),
    window: { minDate, maxDate, tradingDays: T, weeklySnapshots: snapIndices.length },
    executionAssumptions: {
      entryTiming: 'Unconditioned: t+1 open | Conditioned: 10D pivot breakout t+1..t+5 max(open, pivot10d)',
      upperCircuitSkip: 'open==high==low OR (open==high && gap>=4.8%)',
      gapChaseSkip: 'Conditioned only: open > pivot10d * 1.05',
      roundTripCostBps: 30,
      benchmarkPrimary: 'Market Equal-Weight (mapped universe)',
      benchmarkReference: monifty ? 'MONIFTY500' : 'unavailable',
    },
    biasDisclosure: [
      'Survivorship bias: evaluated only on currently active NSE symbols present in DailyBar.',
      'Static industry classification: current-day TradingView/Theme Radar industry labels applied historically.',
      'Causal text omission: Setup Density, Breadth, and Momentum/Vol pillars are strictly causal from DailyBar <= t; live LLM narrative/filings caches are omitted to avoid lookahead leakage.',
    ],
    sampleSizes: {
      mappedSymbols: matrices.length,
      themeWeekObservations: themeObs.length,
      industriesTracked: validIndustries.length,
    },
    spearmanRankIC: {
      compositeHeat45_30_15_10: { fwd10d: icFor('heat', 'fwd10'), fwd20d: icFor('heat', 'fwd20'), fwd60d: icFor('heat', 'fwd60') },
      compositeHeatPrior35_30_20_15: { fwd10d: icFor('heatPrior35', 'fwd10'), fwd20d: icFor('heatPrior35', 'fwd20'), fwd60d: icFor('heatPrior35', 'fwd60') },
      breadthPillar: { fwd10d: icFor('breadthPillar', 'fwd10'), fwd20d: icFor('breadthPillar', 'fwd20'), fwd60d: icFor('breadthPillar', 'fwd60') },
      momentumVolPillar: { fwd10d: icFor('momentumVolPillar', 'fwd10'), fwd20d: icFor('momentumVolPillar', 'fwd20'), fwd60d: icFor('momentumVolPillar', 'fwd60') },
      triggerPillar: { fwd10d: icFor('triggerPillar', 'fwd10'), fwd20d: icFor('triggerPillar', 'fwd20'), fwd60d: icFor('triggerPillar', 'fwd60') },
    },
    quintileSpreadsRecalibrated45_30_15_10: {
      fwd10d: quintileSpread('heat', 'fwd10'),
      fwd20d: quintileSpread('heat', 'fwd20'),
      fwd60d: quintileSpread('heat', 'fwd60'),
    },
    quintileSpreadsPrior35_30_20_15: {
      fwd10d: quintileSpread('heatPrior35', 'fwd10'),
      fwd20d: quintileSpread('heatPrior35', 'fwd20'),
      fwd60d: quintileSpread('heatPrior35', 'fwd60'),
    },
    laggardUnconditioned40d: {
      targetPct: 12,
      stopPct: -7,
      ...summarizeTrades(uncondStats),
    },
    laggardConditioned60dPivot: {
      themeGate: 'Top-Quartile Heat (>=75th pct) AND Emerging/Accelerating',
      targetPct: 18,
      stopModel: '2.2xATR14 clamped [-12%, -5%]',
      ...summarizeTrades(condStats),
    },
  };

  const outPath = path.join(process.cwd(), 'data', 'theme_radar_backtest_report.json');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(JSON.stringify(report, null, 2));
}

main()
  .catch(err => {
    console.error('[BacktestThemeRadar] Failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
