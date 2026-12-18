# Spec: Screener.in Fundamental Data Extractor Service (Phase 1)

## Objective
Implement a robust, resilient fundamental data extractor service (`app/services/screener_in_service.py`) inspired by `logeshr15/screener-mcp` to pull deep, audited financial data directly from Screener.in for Indian equities (NSE/BSE). This powers the fundamental scoring engine (MCS), quarterly profit acceleration tracking, institutional ownership trends, and stock research drawer with accurate Indian market data.

## Tech Stack
- Python 3.8+
- `urllib.request` / `requests` / standard library for resilient HTTP fetching
- Regex & HTML parser for structured extraction of `#top-ratios`, `#quarters`, `#shareholding`, `#balance-sheet`, and `#analysis`
- SQLite / local TTL caching for rate limit protection and sub-millisecond cached responses

## Commands
- Run verification tests: `python3 -m unittest discover tests/unit/ -p "test_screener_in_service.py"`
- Test live extractor: `python3 -c "from app.services.screener_in_service import get_company_fundamentals; print(get_company_fundamentals('TATASTEEL'))"`

## Project Structure
- `app/services/screener_in_service.py` — Core Screener.in extraction, parsing, growth calculations, and caching logic
- `tests/unit/test_screener_in_service.py` — Unit tests with mocked HTML fixtures and parsing validations
- `docs/features/screener_in_fundamental_extractor_spec.md` — This specification

## Code Style
- Clean, type-annotated Python methods (`snake_case`)
- Pure functional parsers returning structured dicts
- Graceful error handling: falls back to cached data or empty structured schema if network is unavailable

## Testing Strategy
- Unit tests covering ratio extraction, quarterly table parsing, YoY growth calculations, shareholding trend derivation, and cache handling.
- Mocked HTML test cases to ensure fast, deterministic tests without relying on live network in CI.

## Boundaries
- **Always**: Sanitize symbols (strip `.NS`, uppercase), sanitize numbers (parse commas, percentages, currency symbols into floats), cache results with 24h TTL.
- **Never**: Block server startup if Screener.in is unreachable; never throw unhandled exceptions to callers.

## Success Criteria
- [x] Extracts company overview ratios (Market Cap, P/E, ROCE, ROE, Book Value, etc.).
- [x] Extracts full quarterly results history with calculated YoY profit and sales growth %.
- [x] Extracts shareholding patterns and calculates quarterly Institutional changes (FII + DII).
- [x] Extracts qualitative Pros & Cons.
- [x] Built-in TTL caching prevents duplicate network requests.
