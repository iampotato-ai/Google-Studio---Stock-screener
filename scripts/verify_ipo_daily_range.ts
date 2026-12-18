import http from 'http';

function getJson(urlStr: string): Promise<any> {
  return new Promise((resolve, reject) => {
    http.get(urlStr, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        try {
          resolve(JSON.parse(body));
        } catch (e: any) {
          reject(new Error(`Failed to parse response from ${urlStr}: ${e.message}\nBody preview: ${body.slice(0, 200)}`));
        }
      });
    }).on('error', reject);
  });
}

async function verify() {
  console.log('--- [VERIFICATION] IPO Momentum Daily Range ---');

  const base = 'http://localhost:3000';

  // 1. Test basic listings endpoint
  console.log('1. Checking /api/ipo/listings default response...');
  const resDefault = await getJson(`${base}/api/ipo/listings?limit=25`);
  if (!resDefault.success || !Array.isArray(resDefault.listings)) {
    throw new Error('Listings response missing success or listings array');
  }
  console.log(`Received ${resDefault.listings.length} listings. Total: ${resDefault.total}`);

  let validRangeCount = 0;
  for (const item of resDefault.listings) {
    if (item.day_low && item.day_high && item.day_high > item.day_low) {
      validRangeCount++;
    }
    if (item.day_range_pct !== undefined && item.day_range_pct !== null) {
      if (item.day_range_pct < 0 || item.day_range_pct > 100) {
        throw new Error(`Invalid day_range_pct ${item.day_range_pct} for ${item.ticker}`);
      }
    }
  }
  console.log(`Valid daily range bars: ${validRangeCount} / ${resDefault.listings.length}`);
  if (validRangeCount === 0) {
    throw new Error('Zero valid day ranges found in listings!');
  }

  // 2. Test sorting by day_range_pct desc
  console.log('2. Checking sorting by day_range_pct desc...');
  const resSortDesc = await getJson(`${base}/api/ipo/listings?sort_by=day_range_pct&order=desc&limit=10`);
  const top10Desc = resSortDesc.listings.map((l: any) => ({ ticker: l.ticker, range: l.day_range_pct, low: l.day_low, high: l.day_high, close: l.current_price }));
  console.log('Top 5 sorted by Day Range (desc):', top10Desc.slice(0, 5));
  for (let i = 0; i < top10Desc.length - 1; i++) {
    if (top10Desc[i].range !== null && top10Desc[i + 1].range !== null) {
      if (top10Desc[i].range < top10Desc[i + 1].range) {
        throw new Error(`Desc sort order violated: ${top10Desc[i].range} < ${top10Desc[i + 1].range}`);
      }
    }
  }

  // 3. Test sorting by day_range_pct asc
  console.log('3. Checking sorting by day_range_pct asc...');
  const resSortAsc = await getJson(`${base}/api/ipo/listings?sort_by=day_range_pct&order=asc&limit=10`);
  const top10Asc = resSortAsc.listings.map((l: any) => ({ ticker: l.ticker, range: l.day_range_pct }));
  console.log('Top 5 sorted by Day Range (asc):', top10Asc.slice(0, 5));
  for (let i = 0; i < top10Asc.length - 1; i++) {
    if (top10Asc[i].range !== null && top10Asc[i + 1].range !== null) {
      if (top10Asc[i].range > top10Asc[i + 1].range) {
        throw new Error(`Asc sort order violated: ${top10Asc[i].range} > ${top10Asc[i + 1].range}`);
      }
    }
  }

  // 4. Test filtering by range_min / range_max (e.g. 60 to 100)
  console.log('4. Checking range_min=60 filter...');
  const resFilteredRange = await getJson(`${base}/api/ipo/listings?range_min=60&limit=50`);
  console.log(`Found ${resFilteredRange.listings.length} listings with day_range_pct >= 60.`);
  for (const l of resFilteredRange.listings) {
    if (l.day_range_pct !== null && l.day_range_pct < 60) {
      throw new Error(`Filter violated: item ${l.ticker} has day_range_pct ${l.day_range_pct} < 60`);
    }
  }

  // 5. Test filtering by change_min / change_max
  console.log('5. Checking change_min=2 filter...');
  const resFilteredChange = await getJson(`${base}/api/ipo/listings?change_min=2&limit=50`);
  console.log(`Found ${resFilteredChange.listings.length} listings with change_pct >= 2%.`);
  for (const l of resFilteredChange.listings) {
    if (l.change_pct !== null && l.change_pct < 2) {
      throw new Error(`Filter violated: item ${l.ticker} has change_pct ${l.change_pct} < 2%`);
    }
  }

  console.log('--- ALL IPO MOMENTUM DAILY RANGE CHECKS PASSED ---');
}

verify().catch(e => {
  console.error('[VERIFICATION FAILED]', e);
  process.exit(1);
});
