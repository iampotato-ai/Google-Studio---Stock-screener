# Specification: AI Score Breakdown & Thesis Engine

## Document Metadata
> **Version**: 1.0  
> **System**: MomentumScan (NSE Stock Screener & AI Intelligence Suite)  
> **Scope**: AI-Powered Scoring, Institutional Thesis Summarization, and Reasoning Chain Generation  
> **Status**: Approved / Implemented  

---

## 1. Objective
The **AI Score Breakdown & Thesis Engine** is a core intelligence module in MomentumScan. When a user explores an Episodic Pivot (EP) or a watchlist candidate, the engine compiles a structured financial package and uses advanced reasoning models to synthesize an institutional-grade investment thesis. 

Instead of showing basic generic bullet points, it reveals the model's **internal step-by-step reasoning thought process** alongside a clear, professional investment note, giving traders complete transparency into the AI's financial calculations.

---

## 2. Technical Stack & Architecture
*   **Primary LLM Engine**: NVIDIA NIM Cloud API.
    *   *Reasoning Model*: `openai/gpt-oss-120b` (First attempt, utilizes native reasoning outputs).
    *   *Instruction Model*: `meta/llama-3.1-70b-instruct` (Fallback, fast structured text generation).
*   **Backup LLM Engine**: Google Gemini API via `@google/genai` TypeScript SDK.
    *   *Model*: `gemini-flash-lite-latest` (Structured prompt forcing `<thought>...</thought>` extraction).
*   **Data Aggregation Layer**: Express Server (`server.ts`) merging TradingView real-time scans, corporate earnings databases, news headlines, and technical scoring pillars.
*   **Caching & Persistence Layer**: Hard-disk JSON cache (`ep_explanations_cache.json`) coupled with a memory state machine for instant performance and cost control.

---

## 3. Data Gathering & Context Compilation
Before making an API call, the engine gathers extensive context from multiple internal services to build a rich corporate profile.

### Compiled Context Pillars:
1.  **Technical Parameters**:
    *   Current Price, 20-day Exponential Moving Average (EMA-20), Daily Volume.
    *   **Neglect Score** (continuous 0-100 index).
    *   **Catalyst Score** (continuous 0-100 index).
    *   **Repricing Score** (continuous 0-100 index).
2.  **Corporate News & Announcements**:
    *   Retrieves the latest 6 news headlines, filings, and announcements captured for the stock.
3.  **Fundamental Financial Matrix**:
    *   P/E ratio, Price/Book, Dividend Yield, EBITDA margin, and Debt-to-Equity.
    *   Quarters history (Revenues, Net Profits, and EPS trends over the last 4-8 periods).

---

## 4. Prompt Engineering & Instruction Strategy
The prompt is engineered to enforce strict financial discipline, professional terminology, and prevent "AI-slop" markers.

### prompt Formulation (System & User):
```text
You are an elite, highly critical hedge fund portfolio manager and equity research analyst specializing in the National Stock Exchange of India (NSE).
Your task is to analyze an "Episodic Pivot (EP)" candidate and generate a professional investment note.

=== STOCK PROFILE ===
Symbol: {symbol}
Current Price: ₹{price}
Heuristic Pillar Scores:
- Catalyst Score: {catalystScore}/100
- Repricing Score: {repricingScore}/100
- Neglect Score: {neglectScore}/100

=== DATA DIGEST ===
Latest News Headlines:
{newsHeadlinesString}

Quarterly Financials:
{financialsHistoryString}

=== INSTRUCTIONS ===
1. Critically evaluate whether this Episodic Pivot is backed by a structural earnings driver (e.g., margins expanding, high order book growth, secular turnaround) or if it is a transient, speculative hype bubble.
2. Formulate an institutional-grade investment thesis in 2 to 3 concise, dense sentences. Avoid fluffy marketing speech. Be humble, precise, and literal.
3. Keep the output highly professional.
```

---

## 5. Multi-Tier Model Selection & Resilient Fallback

To ensure continuous uptime and prevent UI failure under heavy usage or API rate-limits, a robust multi-tiered circuit-breaker protocol is executed:

```
                  [API Request Triggered]
                             │
                             ▼
               [Check NVIDIA_NIM_API_KEY]
                             │
                 ┌───────────┴───────────┐
             (Configured)          (Not Configured)
                 │                       │
                 ▼                       ▼
      [Is Circuit Breaker Open?]   [Direct Fallback to Gemini]
                 │                       │
           ┌─────┴─────┐                 ▼
         (No)        (Yes) ────► [gemini-flash-lite-latest]
           │                             │
           ▼                             ▼
   [Try openai/gpt-oss-120b]     [Parse `<thought>` XML block]
           │                             │
     ┌─────┴─────┐                       ▼
 (Succeeds)   (Fails / 429)      [Render output in Frontend]
     │           │                       ▲
     │           ▼                       │
     │     [Try meta/llama-3.1-70b]      │
     │           │                       │
     │     ┌─────┴─────┐                 │
     │ (Succeeds)   (Fails) ─────────────┘
     ▼           │
[Extract         ▼
Reasoning]  [Set 15s Circuit Breaker]
```

### Fallback Step-by-Step Mechanics:
1.  **NVIDIA NIM Reasoning Trial (`openai/gpt-oss-120b`)**:
    *   Requests reasoning token output natively using the `OpenAI` client.
    *   Extracts the model's inner thoughts from the `reasoning_content` property of the message response.
2.  **NVIDIA NIM Instruction Trial (`meta/llama-3.1-70b-instruct`)**:
    *   If the deep-reasoning model is rate-limited or fails, the engine falls back to Llama-3.1-70b.
3.  **Circuit Breaker Lockout**:
    *   If any NIM request returns an HTTP `429 Too Many Requests` status, a global circuit breaker flag (`nimCircuitBreakerUntil`) is set to expire in 15 seconds. All requests during this window skip NIM entirely to preserve latency.
4.  **Google Gemini Universal Fallback (`gemini-flash-lite-latest`)**:
    *   Invoked automatically if NIM is unconfigured, rate-limited, or fails.
    *   The prompt forces Gemini to format its response with an internal `<thought>...</thought>` XML block first, followed by the final investment note.
    *   **Parsing Logic**:
        ```typescript
        const thoughtMatch = resultText.match(/<thought>([\s\S]*?)<\/thought>/i);
        const reasoning = thoughtMatch ? thoughtMatch[1].trim() : "Standard evaluation pipeline active.";
        const thesis = resultText.replace(/<thought>[\s\S]*?<\/thought>/gi, '').trim();
        ```

---

## 6. Frontend Presentation & UI Experience
The user interface avoids rendering plain raw markdown blocks. Instead, it processes the structured payload into a highly readable, specialized container layout:

### A. AI Score Breakdown Card
*   Renders a beautiful layout displaying the dynamic, multi-factor AI confidence rating out of 100 alongside the original heuristic pillars.

### B. Institutional Thesis Block
*   Fades in smoothly. Displays the final 2-3 synthesized sentences in an elegant, high-contrast display card.

### C. Collapsible Reasoning Accordion
*   **The Component**: A dedicated disclosure button labeled `"View AI Reasoning Chain"`.
*   **The Content**: Renders the complete, unfiltered step-by-step thinking process in monospace styling (`font-mono`) inside a subtle, glowing, semi-transparent border matching our premium dark slate dashboard aesthetic.

---

## 7. Caching Strategy
*   **Disk Cache file**: `/ep_explanations_cache.json`  
*   **Performance Outcome**: Prevents re-calling expensive LLM endpoints on every page load. Once a symbol's quarterly detailed analysis is generated, subsequent detail page visits load in under **50ms**.
*   **Cache Invalidation**: The cache is invalidated automatically whenever a full background Episodic Pivot Refresh cycle compiles fresh price bars, quarterly filings, or news events for the respective symbol.
