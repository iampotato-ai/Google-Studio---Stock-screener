"""
Screener.in fundamental data extractor service.
Extracts company ratios, quarterly results, shareholding patterns, balance sheet data,
and pros/cons directly from Screener.in for Indian equities (NSE/BSE).
"""

import html as html_lib
import json
import logging
import re
import sqlite3
import time
import urllib.request
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple

logger = logging.getLogger(__name__)

# In-memory cache fallback: { symbol: { "data": dict, "cached_at": timestamp } }
_MEMORY_CACHE: Dict[str, Dict[str, Any]] = {}
CACHE_TTL_SECONDS = 86400  # 24 hours

DEFAULT_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'Referer': 'https://www.screener.in/',
}


def normalize_screener_symbol(symbol: str) -> str:
    """Normalize Indian ticker symbol for Screener.in URLs."""
    if not symbol:
        return ""
    clean = symbol.replace('NSE:', '').replace('BSE:', '').replace('.NS', '').replace('.BO', '').strip().upper()
    mapping = {
        'M_M': 'M&M',
        'L_T': 'LT',
        'M_M_FIN': 'M&MFIN',
        'L_TFH': 'L&TFH',
        'BAJAJ_AUTO': 'BAJAJ-AUTO',
        'TATA_MOTOR': 'TMPV',
        'TATA_MOTORS': 'TMPV',
        'TATAMOTORS': 'TMPV',
        'TATAMTR': 'TMPV',
        'TATA_STEEL': 'TATASTEEL',
        'JSW_STEEL': 'JSWSTEEL',
    }
    return mapping.get(clean, clean)


def _clean_number(val_str: Optional[str]) -> Optional[float]:
    """Clean and parse a numeric string into float."""
    if not val_str:
        return None
    m = re.search(r'[-+]?\d+(?:,\d+)*(?:\.\d+)?', str(val_str))
    if m:
        try:
            return float(m.group(0).replace(',', ''))
        except ValueError:
            return None
    return None


def _clean_text(html_fragment: str) -> str:
    """Strip HTML tags, unescape HTML entities, and trim excess whitespace."""
    if not html_fragment:
        return ""
    unescaped = html_lib.unescape(html_fragment)
    stripped = re.sub(r'<[^>]+>', ' ', unescaped)
    return re.sub(r'\s+', ' ', stripped).replace('&nbsp;', ' ').strip()


def parse_top_ratios(html: str) -> Dict[str, Any]:
    """Parse top company ratios from #top-ratios unordered list."""
    ratios: Dict[str, Any] = {}
    top_ratios_match = re.search(r'<ul id=\"top-ratios\"[^>]*>(.*?)</ul>', html, re.DOTALL)
    if not top_ratios_match:
        return ratios

    items = re.findall(r'<li[^>]*>(.*?)</li>', top_ratios_match.group(1), re.DOTALL)
    for it in items:
        name_m = re.search(r'<span class=\"name\"[^>]*>(.*?)</span>', it, re.DOTALL)
        val_m = re.search(r'<span class=\"nowrap value\"[^>]*>(.*?)</span>', it, re.DOTALL) or \
                re.search(r'<span class=\"value\"[^>]*>(.*?)</span>', it, re.DOTALL)
        if name_m and val_m:
            name_raw = _clean_text(name_m.group(1)).lower()
            val_raw = _clean_text(val_m.group(1))

            if 'market cap' in name_raw:
                ratios['market_cap_cr'] = _clean_number(val_raw)
            elif 'current price' in name_raw:
                ratios['current_price'] = _clean_number(val_raw)
            elif 'high / low' in name_raw or 'high' in name_raw:
                parts = [p.strip() for p in val_raw.split('/')]
                if len(parts) == 2:
                    ratios['high_52w'] = _clean_number(parts[0])
                    ratios['low_52w'] = _clean_number(parts[1])
                elif len(parts) == 1:
                    ratios['high_52w'] = _clean_number(parts[0])
            elif 'stock p/e' in name_raw or 'p/e' in name_raw:
                val = _clean_number(val_raw)
                ratios['pe'] = val
                ratios['stock_pe'] = val
            elif 'debt to equity' in name_raw:
                ratios['debt_to_equity'] = _clean_number(val_raw)
            elif 'book value' in name_raw:
                ratios['book_value'] = _clean_number(val_raw)
            elif 'dividend yield' in name_raw:
                ratios['dividend_yield_pct'] = _clean_number(val_raw)
            elif 'roce' in name_raw:
                ratios['roce_pct'] = _clean_number(val_raw)
            elif 'roe' in name_raw:
                ratios['roe_pct'] = _clean_number(val_raw)
            elif 'face value' in name_raw:
                ratios['face_value'] = _clean_number(val_raw)

    return ratios


def parse_pros_cons(html: str) -> Dict[str, List[str]]:
    """Parse algorithmic Pros and Cons."""
    pros: List[str] = []
    cons: List[str] = []

    pros_match = re.search(r'<div class=\"pros\"[^>]*>(.*?)</div>', html, re.DOTALL)
    if pros_match:
        for li in re.findall(r'<li[^>]*>(.*?)</li>', pros_match.group(1), re.DOTALL):
            text = _clean_text(li)
            if text:
                pros.append(text)

    cons_match = re.search(r'<div class=\"cons\"[^>]*>(.*?)</div>', html, re.DOTALL)
    if cons_match:
        for li in re.findall(r'<li[^>]*>(.*?)</li>', cons_match.group(1), re.DOTALL):
            text = _clean_text(li)
            if text:
                cons.append(text)

    return {'pros': pros, 'cons': cons}


def _extract_table_data(section_html: str) -> Tuple[List[str], Dict[str, List[str]]]:
    """Extract column headers and row data from an HTML table section."""
    headers: List[str] = []
    rows: Dict[str, List[str]] = {}

    thead = re.search(r'<thead[^>]*>(.*?)</thead>', section_html, re.DOTALL)
    if thead:
        headers = [_clean_text(th) for th in re.findall(r'<th[^>]*>(.*?)</th>', thead.group(1), re.DOTALL)]
        if headers and headers[0] == "":
            headers = headers[1:]

    tbody = re.search(r'<tbody[^>]*>(.*?)</tbody>', section_html, re.DOTALL)
    if tbody:
        for tr in re.findall(r'<tr[^>]*>(.*?)</tr>', tbody.group(1), re.DOTALL):
            cells = [_clean_text(td) for td in re.findall(r'<td[^>]*>(.*?)</td>', tr, re.DOTALL)]
            if cells:
                row_name = cells[0].replace('+', '').strip()
                row_values = cells[1:]
                rows[row_name] = row_values

    return headers, rows


def parse_quarters_table(html: str) -> List[Dict[str, Any]]:
    """Parse quarterly financial results table and calculate YoY & QoQ metrics."""
    sec = re.search(r'<section id=\"quarters\"[^>]*>(.*?)</section>', html, re.DOTALL)
    if not sec:
        return []

    headers, rows = _extract_table_data(sec.group(1))
    if not headers or not rows:
        return []

    quarters: List[Dict[str, Any]] = []
    num_cols = min(len(headers), max((len(v) for v in rows.values()), default=0))

    # Find row keys
    def get_row_val(name_substr: str, idx: int) -> Optional[float]:
        for k, v in rows.items():
            if name_substr.lower() in k.lower():
                if idx < len(v):
                    return _clean_number(v[idx])
        return None

    for i in range(num_cols):
        q_name = headers[i]
        sales = get_row_val('Sales', i)
        expenses = get_row_val('Expenses', i)
        op_profit = get_row_val('Operating Profit', i)
        opm_pct = get_row_val('OPM', i)
        other_inc = get_row_val('Other Income', i)
        interest = get_row_val('Interest', i)
        depreciation = get_row_val('Depreciation', i)
        pbt = get_row_val('Profit before tax', i)
        net_profit = get_row_val('Net Profit', i)
        eps = get_row_val('EPS', i)

        quarters.append({
            'quarter': q_name,
            'quarter_name': q_name,
            'sales_cr': sales,
            'expenses_cr': expenses,
            'operating_profit_cr': op_profit,
            'opm_pct': opm_pct,
            'other_income_cr': other_inc,
            'interest_cr': interest,
            'depreciation_cr': depreciation,
            'pbt_cr': pbt,
            'net_profit_cr': net_profit,
            'eps': eps,
            'profit_growth_yoy_pct': None,
            'sales_growth_yoy_pct': None,
            'profit_growth_qoq_pct': None,
            'margin_expansion_yoy': None
        })

    # Compute YoY (4 quarters back) & QoQ (1 quarter back) growth rates
    for i in range(len(quarters)):
        curr = quarters[i]
        # YoY: 4 quarters prior
        if i >= 4:
            prev_yoy = quarters[i - 4]
            if curr['net_profit_cr'] is not None and prev_yoy['net_profit_cr'] is not None and prev_yoy['net_profit_cr'] != 0:
                yoy_p = ((curr['net_profit_cr'] - prev_yoy['net_profit_cr']) / abs(prev_yoy['net_profit_cr'])) * 100.0
                curr['profit_growth_yoy_pct'] = round(yoy_p, 2)
            if curr['sales_cr'] is not None and prev_yoy['sales_cr'] is not None and prev_yoy['sales_cr'] != 0:
                yoy_s = ((curr['sales_cr'] - prev_yoy['sales_cr']) / abs(prev_yoy['sales_cr'])) * 100.0
                curr['sales_growth_yoy_pct'] = round(yoy_s, 2)
            if curr['opm_pct'] is not None and prev_yoy['opm_pct'] is not None:
                curr['margin_expansion_yoy'] = round(curr['opm_pct'] - prev_yoy['opm_pct'], 2)

        # QoQ: 1 quarter prior
        if i >= 1:
            prev_qoq = quarters[i - 1]
            if curr['net_profit_cr'] is not None and prev_qoq['net_profit_cr'] is not None and prev_qoq['net_profit_cr'] != 0:
                qoq_p = ((curr['net_profit_cr'] - prev_qoq['net_profit_cr']) / abs(prev_qoq['net_profit_cr'])) * 100.0
                curr['profit_growth_qoq_pct'] = round(qoq_p, 2)

    return quarters


def parse_shareholding_table(html: str) -> List[Dict[str, Any]]:
    """Parse shareholding pattern table and calculate institutional accumulation."""
    sec = re.search(r'<section id=\"shareholding\"[^>]*>(.*?)</section>', html, re.DOTALL)
    if not sec:
        return []

    headers, rows = _extract_table_data(sec.group(1))
    if not headers or not rows:
        return []

    history: List[Dict[str, Any]] = []
    num_cols = min(len(headers), max((len(v) for v in rows.values()), default=0))

    def get_row_val(name_substr: str, idx: int) -> Optional[float]:
        for k, v in rows.items():
            if name_substr.lower() in k.lower():
                if idx < len(v):
                    return _clean_number(v[idx])
        return None

    for i in range(num_cols):
        q_name = headers[i]
        promoters = get_row_val('Promoters', i)
        fiis = get_row_val('FII', i)
        diis = get_row_val('DII', i)
        govt = get_row_val('Government', i)
        public = get_row_val('Public', i)
        others = get_row_val('Others', i)
        pledged = get_row_val('Pledged', i)

        inst_total = None
        if fiis is not None or diis is not None:
            inst_total = round((fiis or 0.0) + (diis or 0.0), 2)

        history.append({
            'quarter': q_name,
            'promoters_pct': promoters,
            'fiis_pct': fiis,
            'diis_pct': diis,
            'government_pct': govt,
            'public_pct': public,
            'others_pct': others,
            'pledged_pct': pledged,
            'institutional_total_pct': inst_total,
            'institutional_change_qoq': None,
            'fii_change_qoq': None,
            'dii_change_qoq': None
        })

    for i in range(1, len(history)):
        curr = history[i]
        prev = history[i - 1]
        if curr['institutional_total_pct'] is not None and prev['institutional_total_pct'] is not None:
            curr['institutional_change_qoq'] = round(curr['institutional_total_pct'] - prev['institutional_total_pct'], 2)
        if curr['fiis_pct'] is not None and prev['fiis_pct'] is not None:
            curr['fii_change_qoq'] = round(curr['fiis_pct'] - prev['fiis_pct'], 2)
        if curr['diis_pct'] is not None and prev['diis_pct'] is not None:
            curr['dii_change_qoq'] = round(curr['diis_pct'] - prev['diis_pct'], 2)

    return history


def parse_balance_sheet(html: str) -> Dict[str, Any]:
    """Parse balance sheet section to extract debt, equity, and calculate Debt/Equity."""
    sec = re.search(r'<section id=\"balance-sheet\"[^>]*>(.*?)</section>', html, re.DOTALL)
    if not sec:
        return {}

    headers, rows = _extract_table_data(sec.group(1))
    if not headers or not rows:
        return {}

    latest_idx = len(headers) - 1

    def get_latest_row_val(name_substr: str) -> Optional[float]:
        for k, v in rows.items():
            if name_substr.lower() in k.lower():
                if latest_idx < len(v):
                    return _clean_number(v[latest_idx])
        return None

    equity = get_latest_row_val('Equity Capital')
    reserves = get_latest_row_val('Reserves')
    borrowings = get_latest_row_val('Borrowings')
    fixed_assets = get_latest_row_val('Fixed Assets')
    total_assets = get_latest_row_val('Total Assets')

    debt_to_equity = None
    if borrowings is not None and equity is not None and reserves is not None:
        net_worth = equity + reserves
        if net_worth > 0:
            debt_to_equity = round(borrowings / net_worth, 2)

    return {
        'as_of': headers[latest_idx] if latest_idx >= 0 else None,
        'equity_capital_cr': equity,
        'reserves_cr': reserves,
        'borrowings_cr': borrowings,
        'fixed_assets_cr': fixed_assets,
        'total_assets_cr': total_assets,
        'debt_to_equity': debt_to_equity
    }


def parse_screener_html(html: str, symbol: str) -> Dict[str, Any]:
    """Master parser combining all Screener.in sections into a structured object."""
    # Extract Company Title
    title_match = re.search(r'<h1[^>]*>(.*?)</h1>', html, re.DOTALL)
    company_name = _clean_text(title_match.group(1)) if title_match else symbol

    ratios = parse_top_ratios(html)
    pros_cons = parse_pros_cons(html)
    quarters = parse_quarters_table(html)
    shareholding = parse_shareholding_table(html)
    balance_sheet = parse_balance_sheet(html)

    # Calculate High-Level Summary Metrics
    latest_q = quarters[-1] if quarters else {}
    prev_q = quarters[-2] if len(quarters) >= 2 else {}
    latest_sh = shareholding[-1] if shareholding else {}

    # Consecutive quarters of positive profit growth
    consec_profit_growth = 0
    for q in reversed(quarters):
        growth = q.get('profit_growth_yoy_pct') if q.get('profit_growth_yoy_pct') is not None else q.get('profit_growth_qoq_pct')
        if growth is not None and growth > 0:
            consec_profit_growth += 1
        else:
            break

    # Fundamental Health Score (0 - 100)
    health_score = 50
    if ratios.get('roe_pct') and ratios['roe_pct'] > 15:
        health_score += 10
    if ratios.get('roce_pct') and ratios['roce_pct'] > 15:
        health_score += 10
    if latest_q.get('profit_growth_yoy_pct') and latest_q['profit_growth_yoy_pct'] > 20:
        health_score += 15
    if latest_q.get('sales_growth_yoy_pct') and latest_q['sales_growth_yoy_pct'] > 15:
        health_score += 10
    if latest_sh.get('institutional_change_qoq') and latest_sh['institutional_change_qoq'] > 0:
        health_score += 10
    if balance_sheet.get('debt_to_equity') is not None and balance_sheet['debt_to_equity'] > 1.5:
        health_score -= 15

    health_score = max(0, min(100, health_score))

    return {
        'symbol': symbol,
        'company_name': company_name,
        'ratios': ratios,
        'quarters': quarters,
        'shareholding': shareholding,
        'balance_sheet': balance_sheet,
        'pros_cons': pros_cons,
        'derived_metrics': {
            'latest_net_profit_yoy_pct': latest_q.get('profit_growth_yoy_pct'),
            'latest_sales_yoy_pct': latest_q.get('sales_growth_yoy_pct'),
            'latest_opm_pct': latest_q.get('opm_pct'),
            'margin_expansion_yoy': latest_q.get('margin_expansion_yoy'),
            'consecutive_profit_growth_quarters': consec_profit_growth,
            'fii_dii_total_pct': latest_sh.get('institutional_total_pct'),
            'fii_dii_net_change_qoq': latest_sh.get('institutional_change_qoq'),
            'debt_to_equity': balance_sheet.get('debt_to_equity'),
            'fundamental_health_score': health_score
        },
        'updated_at': datetime.utcnow().isoformat()
    }


def _get_cache_db_connection() -> Optional[sqlite3.Connection]:
    """Helper to get a SQLite connection for the fundamental cache table."""
    try:
        from app.database import _get_connection
        conn, should_close = _get_connection()
        conn.execute("""
            CREATE TABLE IF NOT EXISTS screener_fundamental_cache (
                symbol TEXT PRIMARY KEY,
                data_json TEXT NOT NULL,
                updated_at REAL NOT NULL
            )
        """)
        conn.commit()
        return conn
    except Exception as e:
        logger.debug(f"SQLite cache DB connection fallback: {e}")
        return None


def get_cached_fundamentals(symbol: str) -> Optional[Dict[str, Any]]:
    """Retrieve fundamental data from cache if within TTL."""
    clean_sym = normalize_screener_symbol(symbol)
    now = time.time()

    # 1. In-memory cache check
    if clean_sym in _MEMORY_CACHE:
        entry = _MEMORY_CACHE[clean_sym]
        if now - entry['cached_at'] < CACHE_TTL_SECONDS:
            return entry['data']

    # 2. SQLite cache check
    conn = _get_cache_db_connection()
    if conn:
        try:
            cursor = conn.cursor()
            cursor.execute("SELECT data_json, updated_at FROM screener_fundamental_cache WHERE symbol = ?", (clean_sym,))
            row = cursor.fetchone()
            if row:
                data_json, updated_at = row[0], row[1]
                if now - updated_at < CACHE_TTL_SECONDS:
                    parsed = json.loads(data_json)
                    _MEMORY_CACHE[clean_sym] = {'data': parsed, 'cached_at': updated_at}
                    return parsed
        except Exception as e:
            logger.error(f"Error reading SQLite fundamental cache for {symbol}: {e}")

    return None


def save_cached_fundamentals(symbol: str, data: Dict[str, Any]) -> None:
    """Save parsed fundamental data to cache."""
    clean_sym = normalize_screener_symbol(symbol)
    now = time.time()

    _MEMORY_CACHE[clean_sym] = {'data': data, 'cached_at': now}

    conn = _get_cache_db_connection()
    if conn:
        try:
            cursor = conn.cursor()
            cursor.execute("""
                INSERT OR REPLACE INTO screener_fundamental_cache (symbol, data_json, updated_at)
                VALUES (?, ?, ?)
            """, (clean_sym, json.dumps(data), now))
            conn.commit()
        except Exception as e:
            logger.error(f"Error writing to SQLite fundamental cache for {symbol}: {e}")


def fetch_screener_html(symbol: str) -> Optional[str]:
    """Fetch raw HTML for a stock from Screener.in with fallback."""
    clean_sym = normalize_screener_symbol(symbol)
    if not clean_sym:
        return None

    urls = [
        f"https://www.screener.in/company/{clean_sym}/consolidated/",
        f"https://www.screener.in/company/{clean_sym}/"
    ]

    for url in urls:
        try:
            req = urllib.request.Request(url, headers=DEFAULT_HEADERS)
            with urllib.request.urlopen(req, timeout=8) as response:
                if response.status == 200:
                    html = response.read().decode('utf-8', errors='ignore')
                    if '<ul id="top-ratios"' in html or 'top-ratios' in html:
                        return html
        except Exception as e:
            logger.debug(f"Failed fetching {url}: {e}")

    # Fallback: Query Screener Search API if direct URL returned 404
    try:
        search_query = urllib.parse.quote(clean_sym)
        search_url = f"https://www.screener.in/api/company/search/?q={search_query}"
        s_req = urllib.request.Request(search_url, headers=DEFAULT_HEADERS)
        with urllib.request.urlopen(s_req, timeout=5) as s_resp:
            if s_resp.status == 200:
                results = json.loads(s_resp.read().decode('utf-8', errors='ignore'))
                if results and isinstance(results, list):
                    for res in results[:2]:
                        rel_url = res.get('url', '')
                        if rel_url:
                            target_url = f"https://www.screener.in{rel_url}" if rel_url.startswith('/') else rel_url
                            t_req = urllib.request.Request(target_url, headers=DEFAULT_HEADERS)
                            with urllib.request.urlopen(t_req, timeout=8) as t_resp:
                                if t_resp.status == 200:
                                    html = t_resp.read().decode('utf-8', errors='ignore')
                                    if '<ul id="top-ratios"' in html or 'top-ratios' in html:
                                        return html
    except Exception as e:
        logger.debug(f"Screener search fallback error for {clean_sym}: {e}")

    return None


def get_company_fundamentals(symbol: str, force_refresh: bool = False) -> Dict[str, Any]:
    """
    Main entry point: Get full company fundamental data (ratios, quarters, shareholding, pros/cons).
    Uses cache unless force_refresh is True or cache is stale.
    """
    clean_sym = normalize_screener_symbol(symbol)
    if not clean_sym:
        return {'error': 'Invalid symbol', 'symbol': symbol}

    if not force_refresh:
        cached = get_cached_fundamentals(clean_sym)
        if cached:
            return cached

    html = fetch_screener_html(clean_sym)
    if not html:
        # If fetch fails, try to return stale cache if available
        cached = get_cached_fundamentals(clean_sym)
        if cached:
            return cached
        return {
            'symbol': clean_sym,
            'company_name': clean_sym,
            'ratios': {},
            'quarters': [],
            'shareholding': [],
            'balance_sheet': {},
            'pros_cons': {'pros': [], 'cons': []},
            'derived_metrics': {},
            'error': f'Could not fetch fundamentals for {clean_sym}'
        }

    parsed = parse_screener_html(html, clean_sym)
    save_cached_fundamentals(clean_sym, parsed)
    return parsed


def get_company_ratios(symbol: str) -> Dict[str, Any]:
    """Get only the key ratios for a company."""
    data = get_company_fundamentals(symbol)
    return data.get('ratios', {})


def get_quarterly_results(symbol: str) -> List[Dict[str, Any]]:
    """Get the quarterly results timeline for a company."""
    data = get_company_fundamentals(symbol)
    return data.get('quarters', [])


def get_shareholding_pattern(symbol: str) -> List[Dict[str, Any]]:
    """Get the shareholding pattern history for a company."""
    data = get_company_fundamentals(symbol)
    return data.get('shareholding', [])


def get_company_pros_cons(symbol: str) -> Dict[str, List[str]]:
    """Get the Pros and Cons analysis for a company."""
    data = get_company_fundamentals(symbol)
    return data.get('pros_cons', {'pros': [], 'cons': []})
