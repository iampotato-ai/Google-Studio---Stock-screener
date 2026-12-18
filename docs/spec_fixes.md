# Spec: Robust Prisma Volume Storage & Fast NVIDIA NIM Integration

## Objective
To eliminate database crashes caused by integer overflow on stock trading volumes, and resolve synthesis bottlenecks and circuit-breaker lockouts by replacing the sluggish `openai/gpt-oss-120b` NIM model with the ultra-fast and reliable `meta/llama-3.3-70b-instruct` reasoning model.

## Tech Stack
- Runtime: Node.js (v18+) with TypeScript
- ORM: Prisma Client
- DB: PostgreSQL (Cloud SQL)
- APIs: @google/genai TypeScript SDK, openai SDK (for NVIDIA NIM)

## Commands
- Run Linting: `npm run lint`
- Build Application: `npm run build`
- Dev Mode: `npm run dev`

## Project Structure
- `server.ts` - Primary server-side logic containing API endpoints, database operations, and AI synthesis.
- `prisma/schema.prisma` - DB models (DailyBar where `volume` is Int?).

## Code Style
### Safe Integer Volume Insertion
Ensure volume values are always parsed and coerced to fit within a signed 32-bit integer range (`[0, 2147483647]`):
```typescript
const safeVolume = Math.max(0, Math.min(Math.round(volumeValue || 0), 2147483647));
```

### High-Performance NIM Inference
Utilize `meta/llama-3.3-70b-instruct` as the primary reasoning engine:
```typescript
const r = await callNvidiaNimWithRetry(openai, {
  model: 'meta/llama-3.3-70b-instruct',
  messages: [{ role: 'user', content: prompt }],
  ...
});
```

## Testing Strategy
- Verify compiled output with `compile_applet`.
- Perform sanity lint checks with `lint_applet`.

## Boundaries
- Always: Clamp volume values to prevent SQL/Prisma runtime crashes.
- Always: Fallback to highly available models when a chosen AI provider fails or times out.
- Never: Suppress the root cause/underlying error in fallback warning logs.

## Success Criteria
1. `server.ts` compiles cleanly with zero syntax or TS errors.
2. The database volume values are safely clamped to avoid SQL integer range constraint violations.
3. The AI model orchestration uses the fast, responsive Llama-3.3-70b model, eliminating timeouts.
