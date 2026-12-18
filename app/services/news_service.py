"""
News service for managing news fetching and caching.
"""
import time
import urllib.parse
import xml.etree.ElementTree as ET
import urllib.request
import os
from typing import List, Dict, Any, Optional
from email.utils import parsedate_to_datetime
import datetime
from flask import current_app, has_app_context

_DEFAULT_GOOGLE_NEWS_URL = 'https://news.google.com/rss/search?q={query}&hl=en-IN&gl=IN&ceid=IN:en'


class NewsService:
    """Service for news-related operations."""

    def __init__(self):
        # In-memory cache for news data
        self.NEWS_CACHE = {}
        self.NEWS_CACHE_TIMEOUT = 900  # 15 minutes

    def fetch_yahoo_news(self, ticker: str) -> List[Dict[str, Any]]:
        """Fetch news from Yahoo Finance search API."""
        import requests
        import re
        ticker_yf = ticker + ".NS" if not ticker.endswith(".NS") else ticker
        clean_sym = ticker.replace(".NS", "").upper()
        url = f"https://query2.finance.yahoo.com/v1/finance/search?q={urllib.parse.quote(ticker_yf)}"
        headers = {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/58.0.3029.110 Safari/537.3"
        }
        results = []
        try:
            response = requests.get(url, headers=headers, timeout=5)
            if response.status_code == 200:
                data = response.json()
                news_items = data.get("news", [])
                for item in news_items:
                    # Filter unrelated news from search fallback
                    related_tickers = item.get("relatedTickers", [])
                    title = item.get("title", "")
                    
                    is_related_ticker = any(t.replace(".NS", "").upper() == clean_sym for t in related_tickers)
                    is_title_match = bool(re.search(rf"\b{re.escape(clean_sym)}\b", title, re.IGNORECASE))
                    
                    if is_related_ticker or is_title_match:
                        provider_time = item.get("providerPublishTime", time.time())
                        # Convert to datetime for sorting/filtering
                        dt = datetime.datetime.fromtimestamp(provider_time, datetime.timezone.utc)
                        pub_date = dt.strftime("%a, %d %b %Y %H:%M:%S GMT")
                        
                        results.append({
                            'title': title,
                            'link': item.get("link", ""),
                            'pub_date': pub_date,
                            'source': item.get("publisher", "Yahoo Finance"),
                            'providerPublishTime': provider_time,
                            '_dt': dt
                        })
        except Exception as e:
            print(f"Error fetching Yahoo News in Python: {e}")
        return results

    def fetch_marketaux_news(self, ticker: str, api_key: str) -> List[Dict[str, Any]]:
        """Fetch news from MarketAux API."""
        import requests
        url = f"https://api.marketaux.com/v1/news/all?symbols={urllib.parse.quote(ticker)}&filter_entities=true&limit=10&api_token={api_key}"
        results = []
        try:
            response = requests.get(url, timeout=5)
            if response.status_code == 200:
                data = response.json()
                news_items = data.get("data", [])
                for item in news_items:
                    pub_at = item.get("published_at", "")
                    provider_time = time.time()
                    dt = datetime.datetime.now(datetime.timezone.utc)
                    if pub_at:
                        try:
                            # Parse ISO format
                            dt = datetime.datetime.fromisoformat(pub_at.replace("Z", "+00:00"))
                            provider_time = dt.timestamp()
                        except Exception:
                            pass
                    results.append({
                        'title': item.get("title", ""),
                        'link': item.get("url", ""),
                        'pub_date': pub_at,
                        'source': item.get("source") or (item.get("entities", [{}])[0].get("name") if item.get("entities") else "MarketAux"),
                        'providerPublishTime': provider_time,
                        '_dt': dt
                    })
        except Exception as e:
            print(f"Error fetching MarketAux News in Python: {e}")
        return results

    def fetch_google_news(self, ticker: str) -> List[Dict[str, Any]]:
        """
        Fetch news for a given ticker from Google News.

        Args:
            ticker: Stock ticker symbol

        Returns:
            List of news dictionaries
        """
        query = urllib.parse.quote(f"{ticker} NSE India OR {ticker} stock")
        # Get Google News URL from Flask config or fall back to env/default
        if has_app_context():
            google_news_url = current_app.config.get('GOOGLE_NEWS_URL', _DEFAULT_GOOGLE_NEWS_URL)
        else:
            google_news_url = os.environ.get('GOOGLE_NEWS_URL', _DEFAULT_GOOGLE_NEWS_URL)
        url = google_news_url.format(query=query)

        news_list = []
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
            with urllib.request.urlopen(req, timeout=10) as response:
                xml_data = response.read()

            root = ET.fromstring(xml_data)
            channel = root.find('channel')
            if channel:
                items = channel.findall('item')

                now_utc = datetime.datetime.now(datetime.timezone.utc)

                for item in items:
                    pub_date = item.find('pubDate').text if item.find('pubDate') is not None else ''
                    dt = datetime.datetime.min.replace(tzinfo=datetime.timezone.utc)

                    # Filter out news older than 30 days
                    if pub_date:
                        try:
                            dt = parsedate_to_datetime(pub_date)
                            if dt.tzinfo is None:
                                dt = dt.replace(tzinfo=datetime.timezone.utc)
                            if (now_utc - dt).days > 30:
                                continue
                        except Exception:
                            pass  # If parsing fails, we'll keep it

                    title = item.find('title').text if item.find('title') is not None else ''
                    link = item.find('link').text if item.find('link') is not None else ''
                    source = item.find('source').text if item.find('source') is not None else ''

                    news_list.append({
                        'title': title,
                        'link': link,
                        'pub_date': pub_date,
                        'source': source,
                        'providerPublishTime': dt.timestamp(),
                        '_dt': dt
                    })
        except Exception as e:
            print(f"Error fetching Google News for {ticker}: {e}")

        return news_list

    def fetch_multi_provider_news(self, ticker: str) -> List[Dict[str, Any]]:
        """Get live real-time news using Multi-Provider Strategy (Yahoo Finance, Google News, MarketAux)."""
        now = time.time()
        if ticker in self.NEWS_CACHE:
            if now - self.NEWS_CACHE[ticker]["timestamp"] < self.NEWS_CACHE_TIMEOUT:
                return self.NEWS_CACHE[ticker]["data"]

        combined_raw = []
        seen_titles = set()

        # 1. Fetch Google News RSS
        combined_raw.extend(self.fetch_google_news(ticker))

        # 2. Fetch Yahoo Finance Search news
        combined_raw.extend(self.fetch_yahoo_news(ticker))

        # 3. Optional MarketAux
        marketaux_key = os.environ.get("MARKETAUX_API_KEY")
        if marketaux_key:
            combined_raw.extend(self.fetch_marketaux_news(ticker, marketaux_key))

        final_news = []
        from app.utils.helpers import classify_announcement

        # Deduplicate & enrich with sentiment
        for item in combined_raw:
            title = item.get('title', '')
            norm_title = "".join(c for c in title.lower() if c.isalnum())[:50]
            if norm_title not in seen_titles:
                seen_titles.add(norm_title)
                
                # Classify sentiment using core helper
                _, _, _, _, s_sent, s_sent_name, _ = classify_announcement(title, '')
                
                final_news.append({
                    'title': title,
                    'link': item.get('link', ''),
                    'pub_date': item.get('pub_date', ''),
                    'source': item.get('source', ''),
                    'sentiment': s_sent,
                    'sentimentName': s_sent_name,
                    'providerPublishTime': item.get('providerPublishTime', now),
                    '_dt': item.get('_dt', datetime.datetime.min.replace(tzinfo=datetime.timezone.utc))
                })

        # Sort by latest published date/time
        final_news.sort(key=lambda x: x['providerPublishTime'], reverse=True)

        # Slice to top 15 and remove helper keys
        sliced_news = final_news[:15]
        for item in sliced_news:
            item.pop('_dt', None)

        self.NEWS_CACHE[ticker] = {"timestamp": now, "data": sliced_news}
        return sliced_news

    def get_news_for_symbol(self, symbol: str) -> Dict[str, Any]:
        """
        Get news for a given symbol (similar to the original API endpoint).

        Args:
            symbol: Stock symbol (may include NSE: prefix)

        Returns:
            Dictionary with symbol and news list
        """
        # Strip "NSE:" if present
        if symbol.startswith("NSE:"):
            symbol = symbol[4:]

        symbol = symbol.strip().upper()
        if not symbol:
            return {"error": "Symbol required", "news": []}

        articles = self.fetch_multi_provider_news(symbol)
        return {"symbol": symbol, "news": articles}


# Singleton instance
news_service = NewsService()