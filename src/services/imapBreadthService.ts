import { cleanEquitySymbol } from './peerCompsService.js';

export interface ImapDriverStock {
  ticker: string;
  name: string;
  close: number;
  changePct: number;
  mcapCr: number;
  weightPct: number;
  contribBps: number; // contribution to universe weighted return in basis points
  rvol: number | null;
}

export interface ImapSectorRow {
  sector: string;
  stockCount: number;
  totalMcapCr: number;
  weightPct: number;
  weightedChangePct: number;
  avgChangePct: number;
  contribBps: number; // basis-point contribution to total universe move
  advancers: number;
  decliners: number;
  unchanged: number;
  adRatio: number;
  pctAboveSma20: number;
  pctAboveSma50: number;
  pctAboveSma200: number;
  highs52w: number;
  lows52w: number;
  avgRvol: number | null;
  topGainers: ImapDriverStock[];
  topDraggers: ImapDriverStock[];
}

export interface ImapBreadthPayload {
  updatedAt: number;
  universeCount: number;
  totalMcapCr: number;
  weightedIndexChangePct: number;
  avgChangePct: number;
  advancers: number;
  decliners: number;
  adRatio: number;
  pctAboveSma20: number;
  pctAboveSma50: number;
  pctAboveSma200: number;
  highs52w: number;
  lows52w: number;
  topContributors: ImapDriverStock[];
  topDraggers: ImapDriverStock[];
  sectors: ImapSectorRow[];
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export function buildImapBreadthMatrix(universe: any[]): ImapBreadthPayload {
  const valid = (Array.isArray(universe) ? universe : []).filter((s) => {
    const close = Number(s?.close ?? s?.ltp ?? 0);
    const ticker = cleanEquitySymbol(s?.clean_ticker || s?.ticker || '');
    return ticker && Number.isFinite(close) && close > 0;
  });

  const totalMcapCr = valid.reduce((acc, s) => {
    const m = Number(s.mkt_cap_cr ?? (s.market_cap_basic ? Number(s.market_cap_basic) / 1e7 : 0));
    return acc + (Number.isFinite(m) && m > 0 ? m : 0);
  }, 0);

  const safeTotalMcap = Math.max(1, totalMcapCr);

  let uAdv = 0;
  let uDec = 0;
  let uAbove20 = 0;
  let uAbove50 = 0;
  let uAbove200 = 0;
  let uCount20 = 0;
  let uCount50 = 0;
  let uCount200 = 0;
  let uHigh52 = 0;
  let uLow52 = 0;
  let uWeightedSum = 0;
  let uAvgSum = 0;

  const allDrivers: ImapDriverStock[] = [];
  const sectorMap = new Map<string, any[]>();

  for (const s of valid) {
    const ticker = cleanEquitySymbol(s.clean_ticker || s.ticker || '');
    const name = String(s.description || s.company_name || s.name || ticker).trim();
    const sector = String(s.sector || 'Other').trim() || 'Other';
    const close = Number(s.close ?? s.ltp ?? 0);
    const chg = Number(s.change ?? s.change_pct ?? 0);
    const safeChg = Number.isFinite(chg) ? Math.max(-25, Math.min(25, chg)) : 0;
    const mcap = Math.max(0, Number(s.mkt_cap_cr ?? (s.market_cap_basic ? Number(s.market_cap_basic) / 1e7 : 0)) || 0);
    const rvolRaw = Number(s.relative_volume ?? s.relative_volume_10d_calc);
    const rvol = Number.isFinite(rvolRaw) && rvolRaw > 0 ? round2(rvolRaw) : null;

    const weightFrac = mcap / safeTotalMcap;
    const contribBps = weightFrac * safeChg * 100; // 1% = 100 bps

    uWeightedSum += weightFrac * safeChg;
    uAvgSum += safeChg;

    if (safeChg > 0.05) uAdv++;
    else if (safeChg < -0.05) uDec++;

    const sma20 = Number(s.SMA21 ?? s.SMA20 ?? 0);
    const sma50 = Number(s.SMA50 ?? 0);
    const sma200 = Number(s.SMA200 ?? 0);
    if (sma20 > 0) { uCount20++; if (close > sma20) uAbove20++; }
    if (sma50 > 0) { uCount50++; if (close > sma50) uAbove50++; }
    if (sma200 > 0) { uCount200++; if (close > sma200) uAbove200++; }

    const hi52 = Number(s.price_52_week_high ?? 0);
    const lo52 = Number(s.price_52_week_low ?? 0);
    if (hi52 > 0 && close >= hi52 * 0.985) uHigh52++;
    if (lo52 > 0 && close <= lo52 * 1.02) uLow52++;

    const drv: ImapDriverStock = {
      ticker,
      name,
      close: round2(close),
      changePct: round2(safeChg),
      mcapCr: round2(mcap),
      weightPct: round2(weightFrac * 100),
      contribBps: round2(contribBps),
      rvol,
    };
    allDrivers.push(drv);

    if (!sectorMap.has(sector)) sectorMap.set(sector, []);
    sectorMap.get(sector)!.push({ raw: s, drv });
  }

  const sectors: ImapSectorRow[] = [];
  for (const [sector, items] of sectorMap.entries()) {
    if (items.length < 3) continue; // ignore noise buckets with 1-2 symbols
    let sMcap = 0;
    let sAdv = 0;
    let sDec = 0;
    let sUnch = 0;
    let sAbove20 = 0;
    let sAbove50 = 0;
    let sAbove200 = 0;
    let sCnt20 = 0;
    let sCnt50 = 0;
    let sCnt200 = 0;
    let sHi52 = 0;
    let sLo52 = 0;
    let sContribBps = 0;
    let sAvgSum = 0;
    let sWeightedChgNum = 0;
    let rvolSum = 0;
    let rvolCnt = 0;

    for (const { raw, drv } of items) {
      sMcap += drv.mcapCr;
      sContribBps += drv.contribBps;
      sAvgSum += drv.changePct;
      sWeightedChgNum += drv.mcapCr * drv.changePct;
      if (drv.changePct > 0.05) sAdv++;
      else if (drv.changePct < -0.05) sDec++;
      else sUnch++;

      const close = drv.close;
      const sma20 = Number(raw.SMA21 ?? raw.SMA20 ?? 0);
      const sma50 = Number(raw.SMA50 ?? 0);
      const sma200 = Number(raw.SMA200 ?? 0);
      if (sma20 > 0) { sCnt20++; if (close > sma20) sAbove20++; }
      if (sma50 > 0) { sCnt50++; if (close > sma50) sAbove50++; }
      if (sma200 > 0) { sCnt200++; if (close > sma200) sAbove200++; }

      const hi52 = Number(raw.price_52_week_high ?? 0);
      const lo52 = Number(raw.price_52_week_low ?? 0);
      if (hi52 > 0 && close >= hi52 * 0.985) sHi52++;
      if (lo52 > 0 && close <= lo52 * 1.02) sLo52++;

      if (drv.rvol !== null && drv.rvol < 25) {
        rvolSum += drv.rvol;
        rvolCnt++;
      }
    }

    const driversSortedPos = [...items.map((x) => x.drv)].sort((a, b) => b.contribBps - a.contribBps);
    const driversSortedNeg = [...items.map((x) => x.drv)].sort((a, b) => a.contribBps - b.contribBps);

    sectors.push({
      sector,
      stockCount: items.length,
      totalMcapCr: round2(sMcap),
      weightPct: round2((sMcap / safeTotalMcap) * 100),
      weightedChangePct: sMcap > 0 ? round2(sWeightedChgNum / sMcap) : 0,
      avgChangePct: round2(sAvgSum / items.length),
      contribBps: round2(sContribBps),
      advancers: sAdv,
      decliners: sDec,
      unchanged: sUnch,
      adRatio: sDec > 0 ? round2(sAdv / sDec) : sAdv,
      pctAboveSma20: sCnt20 > 0 ? Math.round((sAbove20 / sCnt20) * 100) : 0,
      pctAboveSma50: sCnt50 > 0 ? Math.round((sAbove50 / sCnt50) * 100) : 0,
      pctAboveSma200: sCnt200 > 0 ? Math.round((sAbove200 / sCnt200) * 100) : 0,
      highs52w: sHi52,
      lows52w: sLo52,
      avgRvol: rvolCnt > 0 ? round2(rvolSum / rvolCnt) : null,
      topGainers: driversSortedPos.slice(0, 5),
      topDraggers: driversSortedNeg.slice(0, 5),
    });
  }

  sectors.sort((a, b) => b.contribBps - a.contribBps);
  const topContributors = [...allDrivers].sort((a, b) => b.contribBps - a.contribBps).slice(0, 8);
  const topDraggers = [...allDrivers].sort((a, b) => a.contribBps - b.contribBps).slice(0, 8);

  return {
    updatedAt: Date.now(),
    universeCount: valid.length,
    totalMcapCr: round2(totalMcapCr),
    weightedIndexChangePct: round2(uWeightedSum),
    avgChangePct: valid.length ? round2(uAvgSum / valid.length) : 0,
    advancers: uAdv,
    decliners: uDec,
    adRatio: uDec > 0 ? round2(uAdv / uDec) : uAdv,
    pctAboveSma20: uCount20 > 0 ? Math.round((uAbove20 / uCount20) * 100) : 0,
    pctAboveSma50: uCount50 > 0 ? Math.round((uAbove50 / uCount50) * 100) : 0,
    pctAboveSma200: uCount200 > 0 ? Math.round((uAbove200 / uCount200) * 100) : 0,
    highs52w: uHigh52,
    lows52w: uLow52,
    topContributors,
    topDraggers,
    sectors,
  };
}
