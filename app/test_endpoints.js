const endpoints = [
  '/api/nse-holidays',
  '/api/scan',
  '/api/breadth-latest',
  '/api/breadth-history',
  '/api/watchlist',
  '/api/journal',
  '/api/ipo/listings',
  '/api/ep/today',
  '/api/ep/leaders',
  '/api/news/latest',
  '/api/ipo/upcoming',
  '/api/ipo/recent'
];

async function testAll() {
  for (const ep of endpoints) {
    try {
      const res = await fetch(`http://localhost:3000${ep}`);
      console.log(`${ep}: status = ${res.status}`);
      if (res.status >= 500) {
        const text = await res.text();
        console.log(`Error body for ${ep}:`, text.slice(0, 500));
      }
    } catch (err) {
      console.log(`${ep}: failed to fetch: ${err.message}`);
    }
  }
}

testAll();
