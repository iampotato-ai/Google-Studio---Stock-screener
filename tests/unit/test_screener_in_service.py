"""
Unit tests for screener_in_service.py
"""

import unittest
from app.services.screener_in_service import (
    _clean_number,
    _clean_text,
    normalize_screener_symbol,
    parse_balance_sheet,
    parse_pros_cons,
    parse_quarters_table,
    parse_screener_html,
    parse_shareholding_table,
    parse_top_ratios,
)

SAMPLE_HTML = """
<html>
<h1>Tata Consultancy Services Ltd.</h1>
<ul id="top-ratios">
    <li><span class="name">Market Cap</span><span class="value">₹ 1,50,000 Cr.</span></li>
    <li><span class="name">Current Price</span><span class="value">₹ 2,450</span></li>
    <li><span class="name">Stock P/E</span><span class="value">28.5</span></li>
    <li><span class="name">Book Value</span><span class="value">₹ 650</span></li>
    <li><span class="name">Dividend Yield</span><span class="value">1.25 %</span></li>
    <li><span class="name">ROCE</span><span class="value">24.5 %</span></li>
    <li><span class="name">ROE</span><span class="value">21.0 %</span></li>
    <li><span class="name">Debt to equity</span><span class="value">0.15</span></li>
</ul>
<div class="pros">
    <ul>
        <li>Company has delivered good profit growth of 22.5% CAGR over last 5 years</li>
        <li>Company&#x27;s median sales growth is 18.2% of last 10 years</li>
    </ul>
</div>
<div class="cons">
    <ul>
        <li>Stock is trading at 3.77 times its book value</li>
    </ul>
</div>
<section id="quarters">
    <table>
        <thead>
            <tr>
                <th></th>
                <th>Jun 2024</th>
                <th>Sep 2024</th>
                <th>Dec 2024</th>
            </tr>
        </thead>
        <tbody>
            <tr>
                <td>Sales +</td>
                <td>10,000</td>
                <td>11,000</td>
                <td>12,500</td>
            </tr>
            <tr>
                <td>Expenses +</td>
                <td>8,000</td>
                <td>8,500</td>
                <td>9,500</td>
            </tr>
            <tr>
                <td>Operating Profit</td>
                <td>2,000</td>
                <td>2,500</td>
                <td>3,000</td>
            </tr>
            <tr>
                <td>OPM %</td>
                <td>20%</td>
                <td>23%</td>
                <td>24%</td>
            </tr>
            <tr>
                <td>Net Profit +</td>
                <td>1,500</td>
                <td>1,800</td>
                <td>2,200</td>
            </tr>
        </tbody>
    </table>
</section>
<section id="shareholding">
    <table>
        <thead>
            <tr>
                <th></th>
                <th>Jun 2024</th>
                <th>Sep 2024</th>
                <th>Dec 2024</th>
            </tr>
        </thead>
        <tbody>
            <tr>
                <td>Promoters +</td>
                <td>55.00%</td>
                <td>55.00%</td>
                <td>55.00%</td>
            </tr>
            <tr>
                <td>FIIs +</td>
                <td>18.50%</td>
                <td>19.00%</td>
                <td>19.80%</td>
            </tr>
            <tr>
                <td>DIIs +</td>
                <td>12.00%</td>
                <td>12.20%</td>
                <td>12.50%</td>
            </tr>
            <tr>
                <td>Public +</td>
                <td>14.50%</td>
                <td>13.80%</td>
                <td>12.70%</td>
            </tr>
        </tbody>
    </table>
</section>
</html>
"""

class TestScreenerInService(unittest.TestCase):

    def test_normalize_symbol(self):
        self.assertEqual(normalize_screener_symbol("NSE:TCS"), "TCS")
        self.assertEqual(normalize_screener_symbol("BSE:INFY"), "INFY")
        self.assertEqual(normalize_screener_symbol("tatamotors"), "TATAMOTORS")
        self.assertEqual(normalize_screener_symbol("M_M"), "M&M")
        self.assertEqual(normalize_screener_symbol("M&M"), "M&M")

    def test_clean_text_and_number(self):
        self.assertEqual(_clean_text("<div>Hello &amp; World</div>"), "Hello & World")
        self.assertEqual(_clean_text("Company&#x27;s sales"), "Company's sales")
        self.assertEqual(_clean_number("₹ 1,50,000.50 Cr."), 150000.5)

    def test_parse_ratios(self):
        ratios = parse_top_ratios(SAMPLE_HTML)
        self.assertEqual(ratios.get('market_cap_cr'), 150000.0)
        self.assertEqual(ratios.get('stock_pe'), 28.5)
        self.assertEqual(ratios.get('roce_pct'), 24.5)
        self.assertEqual(ratios.get('roe_pct'), 21.0)
        self.assertEqual(ratios.get('debt_to_equity'), 0.15)

    def test_parse_pros_cons(self):
        pc = parse_pros_cons(SAMPLE_HTML)
        self.assertEqual(len(pc['pros']), 2)
        self.assertEqual(len(pc['cons']), 1)
        self.assertIn("Company's median sales growth", pc['pros'][1])

    def test_parse_quarters(self):
        quarters = parse_quarters_table(SAMPLE_HTML)
        self.assertEqual(len(quarters), 3)
        self.assertEqual(quarters[-1]['quarter_name'], 'Dec 2024')
        self.assertEqual(quarters[-1]['sales_cr'], 12500.0)
        self.assertEqual(quarters[-1]['net_profit_cr'], 2200.0)
        self.assertEqual(quarters[-1]['opm_pct'], 24.0)

    def test_parse_shareholding(self):
        sh = parse_shareholding_table(SAMPLE_HTML)
        self.assertEqual(len(sh), 3)
        self.assertEqual(sh[-1]['promoters_pct'], 55.0)
        self.assertEqual(sh[-1]['fiis_pct'], 19.8)
        self.assertEqual(sh[-1]['diis_pct'], 12.5)
        self.assertAlmostEqual(sh[-1]['institutional_total_pct'], 32.3)
        self.assertGreater(sh[-1]['institutional_change_qoq'], 0)

    def test_parse_master(self):
        master = parse_screener_html(SAMPLE_HTML, 'TCS')
        self.assertEqual(master['company_name'], 'Tata Consultancy Services Ltd.')
        self.assertGreaterEqual(master['derived_metrics']['fundamental_health_score'], 50)
        self.assertGreaterEqual(master['derived_metrics']['consecutive_profit_growth_quarters'], 2)

if __name__ == '__main__':
    unittest.main()
