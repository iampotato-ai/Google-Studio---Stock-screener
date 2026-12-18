# Specification: Corporate Announcements & Events (Last 6 Months) Pipeline

## Document Metadata
> **Version**: 1.0  
> **System**: MomentumScan (NSE Stock Screener & AI Intelligence Suite)  
> **Scope**: Corporate Filings Extraction, PDF Analysis, NLP Classification, and Multi-Factor Summarization  
> **Status**: Approved / Implemented  

---

## 1. Objective
The **Corporate Announcements & Events (Last 6 Months)** pipeline serves as the primary system for capturing, analyzing, and structuring corporate notifications filed by companies listed on the National Stock Exchange of India (NSE). 

Rather than displaying unformatted regulatory filings, this engine extracts, downloads, parses attached documents, and classifies each event with a structured **Catalyst Score**, **NLP Category**, **Sentiment Value**, and an **AI-generated summary**. It feeds into the Episodic Pivot (EP) catalyst engine and the Trader Drawer.

---

## 2. Ingestion & Retrieval Pipeline

Corporate filings are retrieved directly from the NSE India portal on a per-symbol demand-driven cycle (with a 4-hour cache TTL) or through background cron tasks.

### Step 1: Session & Authentication Handshake
To successfully fetch filings without getting blocked by rate-limit firewalls, the server performs a two-step session negotiation:
1.  **Initial Handshake**:
    *   Requests the NSE home domain (`https://www.nseindia.com`) utilizing a standard modern User-Agent:
        `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36`
    *   Extracts the security set-cookie headers from the response.
2.  **Filings Fetch**:
    *   Fires a request to the official corporate announcements endpoint:
        `https://www.nseindia.com/api/corporate-announcements?index=equities&symbol={symbol}`
    *   Injects the resolved cookies and identical User-Agent header.

### Step 2: Temporal Filtering (Last 6 Months)
To maintain relevance and prevent storage bloat, raw JSON events from the NSE are filtered based on the announcement date (`an_dt` string):
*   A target cutoff string is generated for exactly **6 months prior** to the current execution date.
*   The announcement date is normalized from NSE format (`DD-MMM-YYYY HH:MM:SS`) to standard ISO date (`YYYY-MM-DD`).
*   Only events with a normalized date greater than or equal to the 6-month threshold are passed to the parsing engine.

---

## 3. Attachment Extraction & PDF Parsing

Many critical corporate pivots (e.g., specific order details, joint venture terms, regulatory warnings) are not fully detailed in the high-level headline but are buried inside attached PDF documents.

1.  **URL Extraction**: The engine extracts the `attchmntFile` parameter from the NSE JSON payload.
2.  **Secure PDF Download**: Resolves relative paths to absolute URLs (e.g., `https://www.nseindia.com/docs/filing.pdf`) and downloads the raw PDF binary.
3.  **Buffer Parsing**:
    *   Imports `pdf-parse` (a robust PDF parsing engine).
    *   Temporarily overrides the console output functions (`console.info`, `console.warn`, `console.log`, `console.error`) during parsing to suppress unhelpful internal PDF stream decode warnings.
    *   Extracts the first **3,000 characters** of raw text, collapses consecutive newlines/spaces, and forwards this dense context to the AI summarizer.

---

## 4. NLP Classification & AI Summarization

The system runs a dual-path classification strategy—preferring deep-reasoning LLMs, with a robust heuristic lookup fallback.

### Path A: AI Summarization & Valuation (NVIDIA NIM or Gemini)
If an API key is available and the maximum threshold of **3 AI calls per symbol** has not been exceeded, the system uses `meta/llama-3.1-70b-instruct` (or fallback `gemini-flash-lite-latest`) with a JSON-mode payload format.

#### Prompt Template:
```text
Evaluate this corporate announcement for {symbol}: "{headline}".
{pdfText ? `Attachment text extract: "${pdfText}".` : ''}

Return a JSON strictly with these five keys:
1) "catalyst_score" as a float between 0.0 and 1.0 (e.g. 0.85 for strong catalyst, 0.50 for neutral).
2) "sentiment" as an integer: 1 for Positive, -1 for Negative, or 0 for Neutral.
3) "nlp_sentiment_score" as a float between -1.0 (very negative) and 1.0 (very positive).
4) "nlp_category" as a short capitalized string representing category (e.g. "Dividend", "Order Win", "Agreements", "Earnings", "Regulatory", "Acquisition", "Personnel Change", "Other").
5) "summary" as a short 1-sentence AI summary of the event based on the headline and attachment.
```

---

### Path B: Heuristic Fallback Engine
If LLM APIs are busy, unconfigured, or the 3-call limit is hit, the system delegates to a static heuristic keyword router (`getHeuristicCatalystScore`):

| Keyword Matches | NLP Category | Default Catalyst Score | Sentiment Value | NLP Sentiment | Summary Format |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `dividend`, `interim dividend`, `special dividend` | **Dividend** | $0.75$ | $+1$ | $+0.6$ | `Dividend Action: {headline}` |
| `split`, `sub-division` | **Stock Split** | $0.80$ | $+1$ | $+0.7$ | `Stock Split/Sub-division: {headline}` |
| `bonus` | **Bonus Issue** | $0.85$ | $+1$ | $+0.8$ | `Bonus Issue: {headline}` |
| `buyback`, `buy-back` | **Buyback** | $0.82$ | $+1$ | $+0.75$ | `Share Buyback: {headline}` |
| `order`, `award`, `contract`, `won`, `signed mou`, `agreement` | **Order Win** | $0.80$ | $+1$ | $+0.7$ | `Order/Contract Win: {headline}` |
| `financial results`, `earnings`, `profit`, `revenue`, `audited financial` | **Earnings** | $0.70$ | $+1$ | $+0.4$ | `Financial Results: {headline}` |
| `acquisition`, `amalgamation`, `merger` | **Acquisition** | $0.78$ | $+1$ | $+0.6$ | `M&A Activity: {headline}` |
| `resignation`, `auditor` | **Personnel Change** | $0.35$ | $-1$ | $-0.5$ | `Key Personnel/Auditor Update: {headline}` |
| `sebi`, `penalty`, `fine`, `tax demand`, `show cause` | **Regulatory** | $0.30$ | $-1$ | $-0.7$ | `Regulatory action, penalty, or tax notice filed.` |
| *(No match / default)* | **Announcement** | $0.50$ | $0$ | $0.0$ | `NSE Filing: {headline}` |

---

## 5. Persistent Storage & Schema

The processed announcements are upserted into the SQLite database mapping to the Prisma `CorporateEvent` model:

```prisma
model CorporateEvent {
  id                 Int      @id @default(autoincrement())
  symbol             String
  exchange           String
  eventDate          String   // ISO YYYY-MM-DD
  eventType          String?  // Defaults to "ANNOUNCEMENT"
  headline           String?  // Compiled title
  sentiment          Int?     // -1 (Negative), 0 (Neutral), 1 (Positive)
  catalystScore      Float?   // 0.0 to 1.0 influence scale
  source             String?  // e.g. "NSE India"
  rawUrl             String?  // PDF attachment download link
  nlpSentimentScore  Float?   // -1.0 to 1.0 continuous scale
  nlpCategory        String?  // Categorization tag
  summary            String?  // 1-sentence plain-English summary
  impactMagnitude    Float?

  @@index([symbol, eventDate])
}
```

---

## 6. Frontend Visual Presentation
In the Trader Drawer (under corporate actions/events list), events are beautifully formatted with color-coded sentiment labels and clear tags:
*   **Positive Events (Sentiment = 1)**: Rendered with soft-green background accents and `text-emerald-400` sentiment badges.
*   **Negative Events (Sentiment = -1)**: Rendered with soft-red background accents and `text-rose-400` sentiment badges.
*   **Neutral Events (Sentiment = 0)**: Rendered with subtle charcoal gray accents.
*   **Interactive PDF links**: If `rawUrl` is present, an inline document icon is rendered, enabling the user to open the original official filing PDF directly in a new tab.
