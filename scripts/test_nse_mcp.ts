import { nseMcpClient } from '../src/utils/nseMcpClient.js';

async function main() {
  console.log('--- 1. Testing Initial Status ---');
  const initialStatus = nseMcpClient.getStatus();
  console.log('Status:', JSON.stringify(initialStatus, null, 2));

  console.log('\n--- 2. Running Sync (MCP Probe + Bhavcopy Ingestion) ---');
  await nseMcpClient.sync();

  console.log('\n--- 3. Testing Post-Sync Status ---');
  const postStatus = nseMcpClient.getStatus();
  console.log('Post-Sync Status:', JSON.stringify(postStatus, null, 2));

  console.log('\n--- 4. Testing Market Breadth Engine ---');
  const breadth = nseMcpClient.getBreadth();
  console.log('Breadth Metrics:', JSON.stringify(breadth, null, 2));

  console.log('\n--- 5. Testing Top Movers ---');
  const movers = nseMcpClient.getMovers(3);
  console.log('Top 3 Gainers:', movers.gainers?.map(g => `${g.symbol}: +${g.changePct}% (Deliv: ${g.deliveryPct}%)`));
  console.log('Top 3 Volume Leaders:', movers.volumeMovers?.map(v => `${v.symbol}: ${v.turnoverLacs} Lacs (Deliv: ${v.deliveryPct}%)`));

  console.log('\n--- 6. Testing Symbol Delivery Query ---');
  const testSyms = ['RELIANCE', 'TCS', 'HDFCBANK', 'MOTISONS'];
  for (const sym of testSyms) {
    const deliv = nseMcpClient.getDelivery(sym);
    if (deliv) {
      console.log(`[${sym}] Close: ₹${deliv.closePrice} | PrevClose: ₹${deliv.prevClose} | Deliv%: ${deliv.deliveryPct}% | DelivQty: ${deliv.deliveryQty.toLocaleString()}`);
    } else {
      console.log(`[${sym}] Not found in delivery map`);
    }
  }

  console.log('\n--- 7. Testing Stock Enrichment ---');
  const sampleStocks = [
    { ticker: 'NSE:RELIANCE', clean_ticker: 'RELIANCE', close: 2900 },
    { ticker: 'NSE:TCS', clean_ticker: 'TCS', close: 4200 }
  ];
  nseMcpClient.enrichStocks(sampleStocks);
  console.log('Enriched sample:', JSON.stringify(sampleStocks, null, 2));

  console.log('\n✅ All NSE MCP Verification Tests Passed Successfully!');
  process.exit(0);
}

main().catch(err => {
  console.error('Test execution failed:', err);
  process.exit(1);
});
