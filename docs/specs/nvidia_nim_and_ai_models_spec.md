# Specification: AI & Machine Learning Architecture

## Document Metadata
> **Version**: 1.0  
> **System**: MomentumScan (NSE Stock Screener & AI Intelligence Suite)  
> **Scope**: NVIDIA NIM Cloud APIs, Google Gemini Fallbacks, and Offline XGBoost EP Scoring  
> **Status**: Approved / Implemented  

---

## 1. Executive Summary
MomentumScan implements a hybrid AI and Machine Learning architecture to power its industry-leading stock intelligence:
1. **NVIDIA NIM (NVIDIA Inference Microservices)**: Offloads heavy natural language processing, financial sentiment classification, and reasoning-based catalyst summaries to advanced cloud large language models (`openai/gpt-oss-120b` and `meta/llama-3.1-70b-instruct`).
2. **Local Machine Learning (XGBoost EP Scoring)**: Runs lightweight, high-performance offline inference locally (`XGBClassifier`) to score and classify **Episodic Pivots (EP)** based on complex non-linear combinations of momentum, neglect, and technical factors.
3. **Google Gemini Fallbacks**: Provides seamless, highly-resilient backups (`gemini-flash-lite-latest`) to handle rate-limiting (429) and API unavailability of cloud NIM endpoints.

---

## 2. Overall AI/ML Tech Stack
- **Local Machine Learning**: Python 3.10+, `xgboost` (XGBClassifier), `scikit-learn` (empirical calibration & preprocessing), `joblib` (serialization), `numpy`.
- **Cloud LLM Provider (Primary)**: NVIDIA NIM API (accessed via the standard `OpenAI` client SDK or native `fetch` requests).
  - *Models used*: `openai/gpt-oss-120b` (Premium reasoning-based model), `meta/llama-3.1-70b-instruct` (Highly instruction-tuned LLM).
- **Cloud LLM Provider (Fallback)**: Google Gemini API (accessed via `@google/genai` TypeScript SDK).
  - *Model used*: `gemini-flash-lite-latest`.
- **Backend Orchestrator**: Node.js/TypeScript Express server (`server.ts`) coordinating background tasks, caching layers, and external service requests.

---

## 3. Specific Areas & Integration Points

### Area A: Live News & Catalyst Summarization (Realtime Analysis)
- **File & Location**: `server.ts` -> `getTradingViewStocks()`
- **Primary LLM Model**: `meta/llama-3.1-70b-instruct` / `openai/gpt-oss-120b`
- **Integration Mechanism**: 
  - Fed with top gathered news articles and market indicators for a requested symbol.
  - Generates a structured analysis of current catalysts and market events.
- **Caching Strategy**: Implemented via a robust local memory cache (`nimNewsCache`) with a 5-minute Time-To-Live (TTL) to avoid redundant, costly upstream API calls.

### Area B: Detailed EP Analysis, Thesis, & Reasoning Chain Generation
- **File & Location**: `server.ts` -> `/api/ep/:symbol/detail` (and associated UI renderers in `templates/index.html` + `static/js/app.js`).
- **Primary LLM Model**: `openai/gpt-oss-120b` (Deep-reasoning LLM).
- **Fallback LLM Model**: `meta/llama-3.1-70b-instruct`.
- **Integration Mechanism**:
  - Compiles the last 6 months of corporate announcements, quarterly earnings data, and technical scoring pillars.
  - Solicits a deep-dive institutional thesis and score breakdown.
  - Directly extracts the internal step-by-step reasoning thought process (retrieved via `reasoning_content` or `thought` properties of choices).
- **UI Presentation**:
  - **AI Thesis**: Renders as a polished, non-markdown-cluttered block.
  - **Reasoning Chain**: Displayed inside an interactive, collapsible monospace-green accordion panel (`"View AI Reasoning Chain"`).
- **Caching Strategy**: Persistent cache stored on-disk in `ep_explanations_cache.json` for fast load times and predictable compute costs.

### Area C: NVIDIA NIM Financial Sentiment Engine (REST Endpoint)
- **Endpoint**: `/api/analyze/sentiment` (also registered as `/api/v1/analyze/sentiment`).
- **NIM Model**: `meta/llama-3.1-70b-instruct`.
- **Integration Mechanism**:
  - Serves as a utility endpoint for sentiment analysis.
  - Accepts arbitrary financial news texts or earnings release excerpts.
  - Strictly returns a clean, non-markdown-wrapped JSON payload with three keys:
    ```json
    {
      "sentiment": "BULLISH" | "BEARISH" | "NEUTRAL",
      "score": 85, // confidence (1-100)
      "summary": "Brief 1-2 sentence explanation of drivers."
    }
    ```

### Area D: NVIDIA NIM Fundamental Analysis Engine (REST Endpoint)
- **Endpoint**: `/api/analyze/fundamentals` (also registered as `/api/v1/analyze/fundamentals`).
- **NIM Model**: `meta/llama-3.1-70b-instruct`.
- **Integration Mechanism**:
  - Takes raw valuation, quality, and growth metrics (e.g., P/E, EV/EBITDA, P/B, ROE, revenue/EBITDA CAGR).
  - Automatically assesses valuation/growth profile and formats output into a clean JSON response containing:
    ```json
    {
      "verdict": "VALUE_TRAP" | "UNDERVALUED" | "FAIRLY_VALUED" | "OVERVALUED" | "GARP",
      "score": 78, // fundamental rating (1-100)
      "summary": "Brief financial explanation of the core valuation thesis."
    }
    ```

### Area E: Offline/Local EP Scoring Model (XGBoost Engine)
- **File & Location**: `app/services/ep_service.py` -> `predict_ep()`, `server.ts` -> `runEPRefreshPipeline()`.
- **ML Framework**: `xgboost` (`XGBClassifier`) & `scikit-learn`.
- **Variables Mapped**:
  1. `neglect_score` (continuous, 0-100)
  2. `catalyst_score` (continuous, 0-100)
  3. `repricing_score` (continuous, 0-100)
  4. `liquidity_ok` (binary, 0 or 1)
  5. `has_fundamentals` (binary, 0 or 1)
- **Operation**:
  - Translates these parameters into normalized probabilities calibrated against historical dataset distributions.
  - Predicts the likelihood of a stock moving $\ge 40\%$ in the next 5 trading days following an Episodic Pivot.
  - Implements dynamic score adjustments and empirical probability calibration mapping through a metadata file (`ep_scoring_model_latest_manifest.json`).

### Area F: Machine Learning Self-Healing & Bootstrap Pipeline
- **File & Location**: `server.ts` -> `initializePythonEnvironment()`
- **Operation**:
  - Verifies local environment requirements on system startup.
  - If Python ML libraries (`joblib`, `xgboost`, `scikit-learn`, `numpy`) are missing, automatically executes background bootstrap installation.
  - Inspects the path `models/ep_scoring_model_latest.pkl`. If absent, triggers training execution of `scripts/train_ep_scoring_model.py` to compile the classifier on the fly.
  - Robust training options support joining historical SQLite databases (`ep_features` and `daily_bars`) or generating high-fidelity calibrated synthetic training records to prevent startup crashes.

---

## 4. API Resilience & Fallback Protocols
To maintain WCAG AA compliance, exceptional user experience, and prevent UI flickering, a multi-tier circuit-breaker-style fallback is implemented:

```
[Trigger Detail Page]
         │
         ▼
[Is NVIDIA NIM configured & active?] ──(No)───► [Invoke Google Gemini API]
         │                                              │
       (Yes)                                            ▼
         │                                   [Generate <thought> reasoning]
         ▼                                              │
[Invoke NVIDIA NIM (openai/gpt-oss-120b)]               │
         │                                              ▼
    (Succeeds)                                  [Return & Render UI]
         │                                              ▲
       (No) ◄───[Rate Limit / 429 / Circuit Breaker]───┘
```

1. **Retry Mechanism**: NIM requests retry up to 2 times with exponential backoff.
2. **Circuit Breaker (`nimCircuitBreakerUntil`)**: If a rate limit (HTTP 429) is received, the circuit breaker opens for 15 seconds, during which all NIM requests are instantly rerouted to Google Gemini to prevent latency spikes.
3. **Structured Backups**: If Google Gemini is triggered as a fallback, it is instructed to enclose its step-by-step thinking process in `<thought>...</thought>` XML blocks. The server extracts this block, mapping it back to the `reasoning_content` fields expected by the frontend.

---

## 5. Success & Verification Criteria
Every deployment must satisfy the following checks:
- **Build Integrity**: Clean compilation using `npm run build`.
- **Quality Assurance**: 100% compliance with `npm run lint`.
- **API Output Validation**: Response payloads for `/api/ep/:symbol/detail` must have non-empty `score_explanation` and `score_explanation_reasoning`.
- **Fallback Verification**: Disabling the `NVIDIA_NIM_API_KEY` environment variable must gracefully fall back to `GEMINI_API_KEY` without crashing or producing blank cards.
