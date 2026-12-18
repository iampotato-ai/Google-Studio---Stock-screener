# MomentumScan — NSE India Stock Screener & Charting Terminal

A high-performance Swing, Episodic Pivot (EP), and Intraday Momentum screener for the National Stock Exchange of India (NSE). Powered by a **Node.js + TypeScript + Express** backend, **Prisma (PostgreSQL)** persistence, **Nunjucks** templates, and **TradingView Lightweight Charts**, MomentumScan aggregates live market data from TradingView, Screener.in, NSE/BSE corporate filings, Yahoo Finance, and curated RSS wires into an institutional trading cockpit.

---

## Architecture Overview

- **Server & REST API (`server.ts`)**: Express server with dynamic Nunjucks templating, stale-while-revalidate caching, gzip compression, and cron-scheduled EOD market jobs.
- **Database (`prisma/schema.prisma`, `src/db/prisma.ts`)**: PostgreSQL via Prisma ORM for watchlists, trade journals, EP features/performance tracking, breadth history, earnings calendar, and news indexing.
- **Core Intelligence Engines (`src/utils/*`, `src/services/*`)**:
  - **MomentumCharts Pro (`static/js/momentum-charts*.js`)**: Multi-pane charting with synchronized benchmark strip, 4-quarter fundamentals card, Company Context card, Management Trust Score, HVY/VCP/pullback callouts, and interactive drawing tools with snapshot export.
  - **Episodic Pivot (EP) & Bull Snort Engines**: Forward performance tracking, catalyst scoring, and volume dry-up detection.
  - **Sector Rotation (RRG) & Market Regime Breadth**: Live 12-week sector rotation timeline and composite breadth dial.
  - **IPO Momentum Hub**: NSE/BSE mainboard tracking with Fresh Listings (≤ 30D) and listing-phase classification.
  - **Firebase Authentication (`firebase-applet-config.json`, `src/client/firebaseAuth.ts`)**: Client-side authentication bundled via `esbuild`.

---

## Running Locally in Antigravity (Windows + Docker PostgreSQL)

### Prerequisites on Windows

1. **Node.js 20 LTS or newer** — [nodejs.org](https://nodejs.org/) (verify with `node -v`).
2. **Git for Windows** — [git-scm.com](https://git-scm.com/).
3. **Docker Desktop for Windows** — [docker.com/products/docker-desktop](https://www.docker.com/products/docker-desktop/) (with WSL 2 backend enabled). Make sure Docker Desktop is started and shows **Engine running** before running setup.
4. **Antigravity IDE** — Open the cloned repository folder in Antigravity and open an integrated terminal (`PowerShell`).

---

### Option A: One-Command Setup (Recommended)

In the Antigravity terminal at the repository root:

```powershell
# 1. Install Node packages
npm install

# 2. Bootstrap .env, start Docker PostgreSQL, push Prisma schema & build client bundle
npm run setup:local

# 3. Start the server on http://localhost:3000
npm run dev
```

Then open **http://localhost:3000** in your browser or Antigravity's preview pane.

> **What `npm run setup:local` does automatically:**
> - Creates `.env` from `.env.example` (if missing) configured for local Docker PostgreSQL.
> - Verifies Docker Desktop is running and launches PostgreSQL 16 via `docker compose up -d`.
> - Waits until PostgreSQL is healthy on `localhost:5432`.
> - Runs `npx prisma generate` and `npx prisma db push` to initialize all tables.
> - Runs `npm run build` to compile the Firebase client auth bundle (`static/js/firebase-auth.bundle.js`) and server bundle.

---

### Option B: Manual Step-by-Step Setup

If you prefer running each step individually in PowerShell:

```powershell
# 1. Install dependencies
npm install

# 2. Create your local .env file
Copy-Item .env.example .env

# 3. Start PostgreSQL in Docker
npm run db:up

# 4. Generate Prisma client and push schema to PostgreSQL
npx prisma generate
npm run db:push

# 5. Build the client Firebase bundle
npm run build

# 6. Start the development server
npm run dev
```

---

### Daily Development Workflow in Antigravity

| Task | Command |
| :--- | :--- |
| Start local PostgreSQL container | `npm run db:up` |
| Start app server (port 3000) | `npm run dev` |
| Typecheck TypeScript | `npm run lint` |
| Build client & server bundles | `npm run build` |
| Sync schema edits to local DB | `npm run db:push` |
| Browse local PostgreSQL data | `npm run db:studio` |
| Stop PostgreSQL container (keeps data) | `npm run db:down` |

- Your local PostgreSQL data is persisted inside a Docker named volume (`momentumscan_pgdata`) across restarts.
- `.env` is loaded automatically at startup (`src/db/prisma.ts`) without needing extra shell exports—any cloud-injected variables override `.env` safely when deployed.

---

### Optional Configuration (`.env`)

Core market screeners, charts, EP/Bull Snort trackers, watchlists, and journals work with zero API keys. Add optional keys to `.env` if desired:

```dotenv
# Optional: enables AI Concall Audit & Chart AI Analyze
GEMINI_API_KEY="your-gemini-api-key"

# Optional: change server port if 3000 is already in use locally
PORT=3000
```

---

### Windows Troubleshooting

- **Docker error during `setup:local`**: Launch **Docker Desktop** from the Windows Start Menu and wait until the bottom-left indicator says **Engine running**, then run `npm run setup:local` again.
- **Port `5432` already in use**: Stop any existing local Windows PostgreSQL service (`Get-Service *postgres*` -> `Stop-Service`) or change the host port mapping in `docker-compose.yml` and update `DATABASE_URL` in `.env` to match.
- **Port `3000` already in use**: Set `PORT=3001` (or another free port) in `.env` and restart `npm run dev`.
- **Firebase Sign-In on localhost**: `http://localhost:3000` works out of the box with `firebase-applet-config.json` (`localhost` is authorized in Firebase Auth by default).

---

## Documentation

- **[Product Vision](PRODUCT.md)** – Target audience, use-cases, and product principles.
- **[Design Guide](DESIGN.md)** – Colour palette, typography, spacing, and visual architecture.
- **[Technical Specification](SPEC.md)** – Detailed screener & scoring specifications.
- **[Testing Guide](TESTING.md)** – Test strategy and verification commands.