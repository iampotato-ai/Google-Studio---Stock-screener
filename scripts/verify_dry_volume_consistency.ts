import { getLowestVolMap } from '../src/utils/bullSnortTracker.js';
import { nseMcpClient } from '../src/utils/nseMcpClient.js';

async function main() {
  console.log('=== VERIFYING DRY VOLUME (M, Q, Y) CONSISTENCY ACROSS APPLICATION ===\n');

  // 1. Check Bull Snort Tracker lowest vol map
  console.log('1. Checking getLowestVolMap()...');
  const bsMap = getLowestVolMap();
  console.log(`   LowestVolMap has ${bsMap.size} symbols tracked.`);
  let mCount = 0, qCount = 0, yCount = 0;
  for (const [sym, info] of bsMap.entries()) {
    if (info.period === 'M') mCount++;
    if (info.period === 'Q') qCount++;
    if (info.period === 'Y') yCount++;
  }
  console.log(`   Distribution: M=${mCount}, Q=${qCount}, Y=${yCount}`);

  // 2. Fetch /api/scan (Main Screener)
  console.log('\n2. Testing /api/scan (Main Screener)...');
  try {
    const res = await fetch('http://localhost:3000/api/scan');
    const json = await res.json();
    const stocks = json.stocks || json.data || [];
    console.log(`   Main screener returned ${stocks.length} stocks.`);
    const dryVolStocks = stocks.filter((s: any) => s.is_orange_bar || s.lowest_vol_period);
    const mStocks = stocks.filter((s: any) => s.lowest_vol_period === 'M');
    const qStocks = stocks.filter((s: any) => s.lowest_vol_period === 'Q');
    const yStocks = stocks.filter((s: any) => s.lowest_vol_period === 'Y');
    console.log(`   Dry volume (All): ${dryVolStocks.length}`);
    console.log(`   Month Low (M): ${mStocks.length}`);
    console.log(`   Quarter Low (Q): ${qStocks.length}`);
    console.log(`   Year Low (Y): ${yStocks.length}`);
    if (mStocks.length > 0) {
      console.log(`   Sample M stock: ${mStocks[0].symbol || mStocks[0].ticker}, desc: "${mStocks[0].lowest_vol_desc}"`);
    }
  } catch (err: any) {
    console.error('   /api/scan error:', err.message);
  }

  // 3. Fetch /api/bull_snort/performance/picks
  console.log('\n3. Testing Bull Snort Screener > Performance & Scan History...');
  try {
    const resAll = await fetch('http://localhost:3000/api/bull_snort/performance/picks');
    const jsonAll = await resAll.json();
    const allPicks = jsonAll.data || [];
    console.log(`   Total tracked picks: ${allPicks.length}`);

    // Check Max Gain vs Return sanity
    let invalidGainCount = 0;
    for (const p of allPicks) {
      if (p.current_price && p.entry_price && p.return_pct > p.max_gain_pct) {
        invalidGainCount++;
        console.warn(`   [Anomaly] ${p.symbol}: return_pct (${p.return_pct}%) > max_gain_pct (${p.max_gain_pct}%)`);
      }
    }
    console.log(`   Sanity Check - Picks where return > max_gain: ${invalidGainCount} (Should be 0)`);

    // Test volume_alerts filters
    const resDry = await fetch('http://localhost:3000/api/bull_snort/performance/picks?volume_alerts=dry-vol');
    const resDryM = await fetch('http://localhost:3000/api/bull_snort/performance/picks?volume_alerts=dry-vol-m');
    const resDryQ = await fetch('http://localhost:3000/api/bull_snort/performance/picks?volume_alerts=dry-vol-q');
    const resDryY = await fetch('http://localhost:3000/api/bull_snort/performance/picks?volume_alerts=dry-vol-y');
    
    const countDry = (await resDry.json()).count || 0;
    const countDryM = (await resDryM.json()).count || 0;
    const countDryQ = (await resDryQ.json()).count || 0;
    const countDryY = (await resDryY.json()).count || 0;
    console.log(`   Filter "dry-vol" (All): ${countDry}`);
    console.log(`   Filter "dry-vol-m" (M, Q, Y): ${countDryM}`);
    console.log(`   Filter "dry-vol-q" (Q, Y): ${countDryQ}`);
    console.log(`   Filter "dry-vol-y" (Y): ${countDryY}`);
    console.log(`   Hierarchy check (dry-vol >= dry-vol-m >= dry-vol-q >= dry-vol-y): ${countDry >= countDryM && countDryM >= countDryQ && countDryQ >= countDryY ? 'PASS ✅' : 'FAIL ❌'}`);
  } catch (err: any) {
    console.error('   Bull Snort performance error:', err.message);
  }

  // 4. Fetch /api/scores (Momentum Confidence Score™)
  console.log('\n4. Testing Momentum Confidence Score™ (/api/scores)...');
  try {
    const res = await fetch('http://localhost:3000/api/scores?limit=500');
    const json = await res.json();
    const scores = json.stocks || json.data || [];
    console.log(`   MCS returned ${scores.length} scores.`);
    const mcsDry = scores.filter((s: any) => s.is_orange_bar || s.lowest_vol_period);
    const mcsM = scores.filter((s: any) => s.lowest_vol_period === 'M');
    const mcsQ = scores.filter((s: any) => s.lowest_vol_period === 'Q');
    const mcsY = scores.filter((s: any) => s.lowest_vol_period === 'Y');
    console.log(`   MCS Dry volume (All): ${mcsDry.length}`);
    console.log(`   MCS Month Low (M): ${mcsM.length}`);
    console.log(`   MCS Quarter Low (Q): ${mcsQ.length}`);
    console.log(`   MCS Year Low (Y): ${mcsY.length}`);
  } catch (err: any) {
    console.error('   /api/scores error:', err.message);
  }

  // 5. Fetch /api/ep/performance/picks (Episodic Pivot Screener)
  console.log('\n5. Testing Episodic Pivot Screener > Performance & Scan History...');
  try {
    const resAll = await fetch('http://localhost:3000/api/ep/performance/picks');
    const jsonAll = await resAll.json();
    const epPicks = jsonAll.data || [];
    console.log(`   Total tracked EP picks: ${epPicks.length}`);

    // Check Max Gain vs Return sanity
    let invalidEpGainCount = 0;
    for (const p of epPicks) {
      if (p.current_return_pct > p.max_gain_pct) {
        invalidEpGainCount++;
        console.warn(`   [Anomaly] EP ${p.symbol}: return_pct (${p.current_return_pct}%) > max_gain_pct (${p.max_gain_pct}%)`);
      }
    }
    console.log(`   Sanity Check - EP picks where return > max_gain: ${invalidEpGainCount} (Should be 0)`);

    // Test volume_alerts filters on EP
    const resEpDry = await fetch('http://localhost:3000/api/ep/performance/picks?volume_alerts=dry-vol');
    const resEpDryM = await fetch('http://localhost:3000/api/ep/performance/picks?volume_alerts=dry-vol-m');
    const resEpDryQ = await fetch('http://localhost:3000/api/ep/performance/picks?volume_alerts=dry-vol-q');
    const resEpDryY = await fetch('http://localhost:3000/api/ep/performance/picks?volume_alerts=dry-vol-y');

    const jsonEpDry = await resEpDry.json();
    const jsonEpDryM = await resEpDryM.json();
    const jsonEpDryQ = await resEpDryQ.json();
    const jsonEpDryY = await resEpDryY.json();

    const epCountDry = jsonEpDry.total ?? jsonEpDry.count ?? jsonEpDry.data?.length ?? 0;
    const epCountDryM = jsonEpDryM.total ?? jsonEpDryM.count ?? jsonEpDryM.data?.length ?? 0;
    const epCountDryQ = jsonEpDryQ.total ?? jsonEpDryQ.count ?? jsonEpDryQ.data?.length ?? 0;
    const epCountDryY = jsonEpDryY.total ?? jsonEpDryY.count ?? jsonEpDryY.data?.length ?? 0;

    console.log(`   EP Filter "dry-vol" (All): ${epCountDry}`);
    console.log(`   EP Filter "dry-vol-m" (M, Q, Y): ${epCountDryM}`);
    console.log(`   EP Filter "dry-vol-q" (Q, Y): ${epCountDryQ}`);
    console.log(`   EP Filter "dry-vol-y" (Y): ${epCountDryY}`);
    console.log(`   EP Hierarchy check (dry-vol >= dry-vol-m >= dry-vol-q >= dry-vol-y): ${epCountDry >= epCountDryM && epCountDryM >= epCountDryQ && epCountDryQ >= epCountDryY ? 'PASS ✅' : 'FAIL ❌'}`);
  } catch (err: any) {
    console.error('   EP performance error:', err.message);
  }

  console.log('\n=== ALL CHECKS COMPLETED ===');
}

main().catch(console.error);
