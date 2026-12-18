# Spec: Valuation Deep Dive, Quality Trends, and Growth Momentum Signals

## Objective
This specification document outlines the mathematical formulas, data ingestion pipelines, target thresholds, and visual encoding systems for the three core fundamental analysis tabs in MomentumScan's Trader Drawer and main screener table: **Valuation Deep Dive**, **Quality Trends Analysis**, and **Growth Momentum Signals**. 

It acts as the single source of truth for understanding how fundamental corporate metrics are retrieved, transformed, evaluated, and displayed in the application interface.

---

## 1. Data Pipeline (Sourcing & Retrieval)

MomentumScan uses a dual-engine architecture to retrieve real-time and historical fundamental data for Indian equities listed on the NSE:

### A. Real-Time & Macro Fundamentals (TradingView Scanner API)
The primary real-time fundamental data is pulled directly from the TradingView India scanner endpoint:
*   **Endpoint:** `https://scanner.tradingview.com/india/scan`
*   **Method:** `POST`
*   **Payload Columns Requested:**
    *   `price_earnings_ttm` (P/E Ratio TTM)
    *   `price_book_fq` (P/B Ratio FQ)
    *   `dividends_yield` (Dividend Yield TTM)
    *   `price_sales_ratio` (P/S Ratio TTM)
    *   `enterprise_value_ebitda_ttm` (EV/EBITDA TTM)
    *   `enterprise_value_fq` (Enterprise Value FQ)
    *   `gross_margin_ttm` (Gross Margin TTM %)
    *   `ebitda_margin_ttm` (EBITDA Margin TTM %)
    *   `return_on_equity_fq` (ROE FQ %)
    *   `return_on_capital_employed_fq` (ROCE FQ %)
    *   `return_on_assets_fq` (ROA FQ %)
    *   `debt_to_equity_fq` (D/E Ratio FQ)
    *   `total_revenue_yoy_growth_ttm` (TTM Revenue Growth YoY %)
    *   `total_revenue_qoq_growth_fq` (FQ Revenue Growth QoQ %)
    *   `net_income_yoy_growth_ttm` (TTM Net Profit Growth YoY %)
    *   `total_revenue_cagr_5y` (5-Year Revenue CAGR %)
    *   `net_income_cagr_5y` (5-Year Net Income CAGR %)
    *   `ebitda_yoy_growth_ttm` (EBITDA Growth YoY %)
    *   `free_cash_flow_margin_ttm` (FCF Margin TTM %)
    *   `net_margin_ttm` (Net Profit Margin TTM %)
    *   `free_cash_flow_ttm` (Free Cash Flow TTM)
    *   `price_earnings_growth_ttm` (PEG Ratio TTM)
    *   `current_ratio_fq` (Current Ratio FQ)
    *   `quick_ratio_fq` (Quick Ratio FQ)

### B. Historical Quarterly Fundamentals (Prisma SQLite Sync)
Quarterly corporate announcements (Revenues, Net Profits, EPS) are retrieved and parsed into the SQLite database under the `Fundamental` table.
*   **Sourcing Route:** Syncs on demand when viewing details or via episodic pivots schedules.
*   **Fallback Sourcing:** If DB records are sparse, the system triggers corporate event crawls or maps past Yahoo Finance charts to historical quarterly dates.
*   **Dynamic YoY Computations:**
    $$\text{Quarterly Revenue Growth YoY} = \frac{\text{Revenue}_{\text{Current Quarter}} - \text{Revenue}_{\text{Quarter, Previous Year}}}{\text{Revenue}_{\text{Quarter, Previous Year}}} \times 100$$
    $$\text{Quarterly Net Profit Growth YoY} = \frac{\text{Profit}_{\text{Current Quarter}} - \text{Profit}_{\text{Quarter, Previous Year}}}{|\text{Profit}_{\text{Quarter, Previous Year}}|} \times 100$$

---

## 2. Valuation Deep Dive

The **Valuation Deep Dive** tab evaluates whether a stock is cheap or expensive relative to its earnings, assets, cash flows, and growth rate.

| Metric | Formula / Source Field | Visual Thresholds & Code Indicators | Interpretation |
| :--- | :--- | :--- | :--- |
| **P/E Ratio** | `price_earnings_ttm` | <ul><li>**Green (Undervalued):** $< 15$</li><li>**Neutral:** $15 \le P/E < 40$</li><li>**Red (Overvalued):** $\ge 40$</li></ul> | Measures how much investors are willing to pay per Rupee of TTM earnings. Lower is cheaper. |
| **Earnings Yield** | $$\text{Earnings Yield} = \frac{100}{P/E}$$ | <ul><li>**Green (Favorable):** $> 6.0\%$</li><li>**Neutral:** $\le 6.0\%$</li></ul> | Compares the earnings return of the stock to risk-free assets. Higher yield is cheaper. |
| **PEG Ratio** | Custom calculation: $$\text{PEG} = \frac{P/E}{\text{Revenue Growth QoQ}}$$ <br>*(Or `price_earnings_growth_ttm`)* | <ul><li>**Green (Value Growth):** $0 < \text{PEG} < 1.0$</li><li>**Red (Overpriced Growth):** $\ge 1.0$ or $\le 0$</li></ul> | Adjusts the P/E ratio for the company's growth rate. A PEG < 1 indicates growth is bought at a discount. |
| **EV / EBITDA** | `enterprise_value_ebitda_ttm` | <ul><li>**Green (Highly Cheap):** $< 10.0$</li><li>**Neutral:** $10.0 \le \text{EV/EBITDA} < 20.0$</li><li>**Red (Expensive):** $\ge 20.0$</li></ul> | Enterprise value divided by EBITDA. Highly defensive metric since it accounts for capital structure and cash. |
| **Price / Book (P/B)** | `price_book_fq` | <ul><li>**Green (Discount Assets):** $< 1.5$</li><li>**Neutral:** $1.5 \le P/B < 5.0$</li><li>**Red (Premium Assets):** $\ge 5.0$</li></ul> | Compares market capitalization to book value. Crucial for heavy asset industries & banking. |
| **Price / Sales (P/S)** | `price_sales_ratio` | <ul><li>**Green (Defensive):** $< 2.0$</li><li>**Neutral:** $\ge 2.0$</li></ul> | Compares stock price to sales per share. Useful for young high-growth firms without net profits. |
| **Graham Multiplier** | $$\text{Graham Multiplier} = P/E \times P/B$$ | <ul><li>**Green (Highly Defensive):** $< 22.5$</li><li>**Neutral:** $\ge 22.5$</li></ul> | Benjamin Graham's product limit. Stocks with a multiplier below 22.5 are highly resilient value plays. |
| **FCF Yield** | $$\text{FCF Yield} = \frac{\text{Free Cash Flow TTM}}{\text{Market Cap Basic}} \times 100$$ | <ul><li>**Green (Strong Cash Yield):** $> 5.0\%$</li><li>**Neutral:** $\le 5.0\%$</li></ul> | Measures the free cash flow yield relative to market value. Highly reliable quality-value indicator. |
| **Dividend Yield** | `dividends_yield` | <ul><li>**Green (Income Accrual):** $> 1.5\%$</li><li>**Neutral:** $\le 1.5\%$</li></ul> | Cash return returned to shareholders in dividends. |

---

## 3. Quality Trends Analysis

The **Quality Trends Analysis** evaluates structural profitability, operational margins, liquidity headroom, and financial health.

| Metric | Formula / Source Field | Visual Thresholds & Code Indicators | Interpretation |
| :--- | :--- | :--- | :--- |
| **Return on Equity (ROE)** | `return_on_equity_fq` | <ul><li>**Green (Favorable):** $\ge 15.0\%$</li><li>**Neutral:** $< 15.0\%$</li></ul> | Return generated on shareholder equity. Measures compounding speed. |
| **Return on Capital (ROCE)** | `return_on_capital_employed_fq` | <ul><li>**Green (Favorable):** $\ge 15.0\%$</li><li>**Neutral:** $< 15.0\%$</li></ul> | EBIT divided by total capital employed. Essential for evaluating capital efficiency. |
| **Return on Assets (ROA)** | `return_on_assets_fq` | <ul><li>**Green (Favorable):** $\ge 6.0\%$</li><li>**Neutral:** $< 6.0\%$</li></ul> | Net profit generated per unit of total assets. |
| **Gross Margin** | `gross_margin_ttm` | <ul><li>**Green (Pricing Power):** $> 40.0\%$</li><li>**Neutral:** $\le 40.0\%$</li></ul> | Measures raw markup pricing power. |
| **EBITDA Margin** | `ebitda_margin_ttm` | <ul><li>**Green (High Efficiency):** $> 20.0\%$ *(Sector adj: $>8\%$ for Retail/Trading)*</li><li>**Neutral:** $10\% \le \text{EBITDA} \le 20\%$</li><li>**Red (Low Profitability):** $< 10.0\%$ *(Sector adj: $<3\%$)*</li></ul> | Operational margins before interest, tax, depreciation, and amortization. |
| **CFO / EBITDA** | $$\text{CFO / EBITDA} = \frac{\text{FCF Margin TTM}}{\text{EBITDA Margin TTM}} \times 100$$ | <ul><li>**Green (Favorable Cash Conversion):** $\ge 80.0\%$</li><li>**Neutral:** $< 80.0\%$</li></ul> | Percentage of operating profits backed by real operating cash flows. Measures earning truthfulness. |
| **CFO / PAT** | $$\text{CFO / PAT} = \frac{\text{FCF Margin TTM}}{\text{Net Margin TTM}} \times 100$$ | <ul><li>**Green (Strong Quality):** $\ge 100.0\%$</li><li>**Red (Earnings Divergence):** $< 40.0\%$</li></ul> | Cash flow relative to Net income. Ratios $<40\%$ warn of paper profits or working capital stress. |
| **Current Ratio** | `current_ratio_fq` | <ul><li>**Green (Strong Liquidity):** $> 1.5$</li><li>**Neutral:** $1.0 \le \text{Current} \le 1.5$</li><li>**Red (Insolvent Risk):** $< 1.0$</li></ul> | Current Assets/Current Liabilities. Measures near-term debt cover. |
| **Quick Ratio** | `quick_ratio_fq` | <ul><li>**Green (Strong immediate Cover):** $> 1.0$</li><li>**Neutral:** $\le 1.0$</li></ul> | Acid-test liquidity ratio excluding inventories. |
| **Debt to Equity (D/E)** | `debt_to_equity_fq` | <ul><li>**Green (Safe / Low Debt):** $< 1.0$ *(Sector adj: $<5.0$ for Banks)*</li><li>**Red (Highly Leveraged):** $\ge 1.0$ *(Sector adj: $\ge 10.0$ for Banks)*</li></ul> | Total debt divided by shareholder equity. |
| **Asset Turnover** | $$\text{Asset Turnover} = \frac{\text{ROA}}{\text{Net Margin}}$$ | <ul><li>**Green (Efficient Operations):** $\ge 0.8x$</li><li>**Neutral:** $< 0.8x$</li></ul> | Revenue divided by assets. Explains how hard the company works its asset base. |
| **Financial Leverage** | $$\text{Financial Leverage} = \frac{\text{ROE}}{\text{ROA}}$$ | <ul><li>**Green (Defensive / Low Risk):** $< 2.0x$</li><li>**Neutral:** $\ge 2.0x$</li></ul> | Assets-to-equity ratio. Explains DuPont ROE magnification via borrowing. |

---

## 4. Growth Momentum Signals

The **Growth Momentum Signals** track the acceleration velocity of sales, operational income, bottom-line earnings, and expansion capacities.

| Metric | Formula / Source Field | Visual Thresholds & Code Indicators | Interpretation |
| :--- | :--- | :--- | :--- |
| **Revenue Growth QoQ** | `total_revenue_qoq_growth_fq` | <ul><li>**Green (Accelerating):** $\ge 5.0\%$</li><li>**Red (Contraction):** $< 0.0\%$</li></ul> | Quarter-over-quarter growth in sales. Flags sudden turnaround or seasonal pivots. |
| **Revenue Growth YoY** | `total_revenue_yoy_growth_ttm` | <ul><li>**Green (Expansion):** $> 0.0\%$</li><li>**Red (Stagnancy):** $\le 0.0\%$</li></ul> | Year-over-year revenue growth. Normalized annual acceleration. |
| **Revenue Growth 5Y CAGR**| `total_revenue_cagr_5y` | <ul><li>**Green (Compound Compounder):** $> 15.0\%$</li><li>**Neutral:** $\le 15.0\%$</li></ul> | Long term annualized revenue expansion compounder. |
| **Net Profit Growth YoY** | `net_income_yoy_growth_ttm` | <ul><li>**Green (Profits Booming):** $> 0.0\%$</li><li>**Red (Profits Shrinking):** $\le 0.0\%$</li></ul> | Compares annual net profit expansion rate. |
| **EBITDA CAGR (3Y)** | `ebitda_yoy_growth_ttm` | <ul><li>**Green (Strong Core Scaling):** $> 15.0\%$</li><li>**Neutral:** $\le 15.0\%$</li></ul> | CAGR of operating earnings. Shows persistent margin improvements. |
| **EPS CAGR (5Y)** | `net_income_cagr_5y` | <ul><li>**Green (Favorable):** $> 15.0\%$</li><li>**Neutral:** $\le 15.0\%$</li></ul> | Compares core bottom-line yield compounding over a 5-year multi-cycle range. |
| **Operating Leverage** | $$\text{Operating Leverage} = \frac{\text{EBITDA CAGR (3Y)}}{\text{Revenue Growth YoY}}$$ | <ul><li>**Green (Favorable Leverage):** $> 1.0$</li><li>**Neutral:** $\le 1.0$</li></ul> | Measures earnings scalability. A value $> 1.0$ indicates operating efficiency where profits expand faster than sales. |
| **Order Book Growth** | `order_growth` | <ul><li>**Green (Backlog Expansion):** $> 0.0\%$</li><li>**Red (Backlog Depletion):** $\le 0.0\%$</li></ul> | Forward pipeline growth proxy. Measures durability of upcoming revenues. |

---

## 5. Sector-Specific Sensitivity Rules

Standard corporate thresholds often fail when applied to specialized sectors like banking (which are structurally highly leveraged) or retail distribution (which run on narrow margins but high volume). MomentumScan implements dynamic sector overrides in both the main screener table and drawer render engines:

### A. Leverage & Debt Limits (Financials vs. Non-Financials)
*   **Target Sectors:** `'Banking'`, `'Finance'`, `'NBFC'`, `'Insurance'`
*   **Reasoning:** Banks use public deposits as debt to fund interest-earning assets. A standard leverage limit of $1.0$ would misclassify all sound banks as high-risk.
*   **Modified Thresholds:**
    *   **Green:** Debt-to-Equity $< 5.0$ *(Standard: $< 1.0$)*
    *   **Red:** Debt-to-Equity $\ge 10.0$ *(Standard: $\ge 1.0$)*

### B. Margin Limits (Low-Margin Volume Retail vs. Standard High-Margin)
*   **Target Sectors:** `'Trading'`, `'Distribution'`, `'Retail'`, `'FMCG'`
*   **Reasoning:** Retailers operate on high volume and fast turnover with low markup. An EBITDA margin of 8% is excellent in grocery retail, but terrible for enterprise software.
*   **Modified Thresholds:**
    *   **Green:** EBITDA Margin $\ge 8.0\%$ *(Standard: $\ge 20.0\%$)*
    *   **Red:** EBITDA Margin $< 3.0\%$ *(Standard: $< 10.0\%$)*

---

## 6. Project Directories & Files Involved

*   `server.ts` — Houses the TradingView India scanner API fetch, maps database query variables, triggers episodic crawls, and builds the raw stock dictionary.
*   `static/js/app.js` — Coordinates Trader Drawer layout, fetches details from `/api/ep/:symbol/detail`, formats rows, and implements visual threshold color classes.
*   `templates/index.html` — Structures the fundamental tables and handles layout of the Valuation, Quality, and Growth tab containers.
