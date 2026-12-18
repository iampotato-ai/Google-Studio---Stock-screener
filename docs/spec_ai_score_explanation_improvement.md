# Spec: AI Score Breakdown & Thesis Improvement (NVIDIA NIM Reasoning Model)

## Objective
The goal is to significantly enhance the "AI Score Breakdown & Thesis" generation for Episodic Pivots (EP) by utilizing the NVIDIA NIM reasoning model `openai/gpt-oss-120b`. The improved system should:
1. **Deep Conceptual Understanding**: Deeply understand what an Episodic Pivot (EP) is (sudden, massive repricing on a strong catalyst, supported by massive institutional accumulation/RVOL and positive close location).
2. **Multi-Score Grounding**: Evaluate the technical metrics: Catalyst Score, Repricing Score, Neglect Score, Close Location, RVOL, and Overall EP Score.
3. **Announcements & Catalyst Analysis**: Thoroughly analyze the last 6 months of Corporate Announcements & Events (order wins, rating upgrades, mergers, positive board decisions, etc.) to call out the exact structural catalyst.
4. **Fundamental Growth Verification**: Check the last 4 quarters of Quarterly Financial Results (YoY Revenue & Profit Growth) to verify fundamental strength.
5. **Reasoning Extraction & UI Display**: Extract the step-by-step reasoning chain (chain of thought) from the reasoning-enabled model and render it in an expandable, styled accordion block inside the UI.
6. **Robust Caching**: Save cached results as a structured JSON object (`{ explanation: string, reasoning: string }`) to maintain fast subsequent loads and minimize API cost/rate limits.

## Tech Stack
- Runtime: Node.js (TypeScript)
- LLM Provider: NVIDIA NIM (`openai/gpt-oss-120b`, fallback to `meta/llama-3.1-70b-instruct`) via `OpenAI` client SDK
- UI: Vanilla JS (`static/js/app.js`), Tailwind CSS + Custom HTML (`templates/index.html`)

## Commands
- Build: `npm run build`
- Dev: `npm run dev`
- Lint: `npm run lint`

## Project Structure
- `/server.ts` → Main backend API containing `/api/ep/:symbol/detail` which fetches the data, triggers the NIM call, and caches results.
- `/static/js/app.js` → Orchestrates UI rendering for the Episodic Pivot Details modal.
- `/templates/index.html` → Houses the HTML layout of the modal containing the AI Thesis block and the expandable reasoning accordion.
- `/docs/spec_ai_score_explanation_improvement.md` → This specification file.

## Code Style
We write type-safe TypeScript code, utilizing named imports at the top level and ensuring clean error handling when calling external APIs or reading/writing files.

### Example LLM Parameter Schema
```typescript
{
  model: 'openai/gpt-oss-120b',
  messages: [{ role: 'user', content: prompt }],
  max_tokens: 1024,
  temperature: 0.7
}
```

### Extraction Logic
```typescript
const txt = response.choices[0]?.message?.content;
const reasoning = response.choices[0]?.message?.reasoning_content || response.choices[0]?.message?.reasoning || response.choices[0]?.message?.thought || "";
```

## Testing Strategy
- Clear the local `ep_explanations_cache.json` disk file to force a fresh NIM generation.
- Send a `curl` request to the backend `/api/ep/:symbol/detail` to verify the JSON response contains both `score_explanation` and `score_explanation_reasoning`.
- Load the web app in the developer preview, open the EP Detail Modal for any stock (e.g. `BIRLACORPN`), and confirm:
  1. The AI Thesis is populated with a professional, non-markdown financial summary.
  2. The "View AI Reasoning Chain" collapsible panel appears.
  3. Clicking "View AI Reasoning Chain" displays the verbatim internal thoughts of `openai/gpt-oss-120b` in monospace green font.

## Boundaries
- **Always do**: Cache results correctly, handle fallback gracefully when the key is missing or model rate-limits, sanitize the thesis text to remove markdown asterisks or bold text.
- **Ask first**: Major database schema changes or adding heavy dependencies.
- **Never do**: Expose API keys in public code or UI, write mock data when actual metrics are available.

## Success Criteria
- [ ] The model transition to `openai/gpt-oss-120b` is fully functional with graceful fallback.
- [ ] The `/api/ep/:symbol/detail` API successfully extracts and returns the reasoning chain.
- [ ] The front-end UI renders the AI Thesis elegantly, and presents an interactive details accordion for the reasoning chain.
- [ ] The application compiles (`npm run build`) and lints (`npm run lint`) successfully.
- [ ] Caching is updated to support both fields (explanation + reasoning) seamlessly.
