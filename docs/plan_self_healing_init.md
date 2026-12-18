# Implementation Plan: Self-Healing Python Dependency Initializer

This plan outlines the specific tasks required to implement the asynchronous, self-healing Python package initializer and dynamic status indicator.

---

## Technical Design Details

### 1. Backend State Variables (in `server.ts`)
```typescript
let isPythonEnvReady = false;
let isPythonEnvInstalling = false;
let pythonEnvInstallProgress = "Checking system environment...";
let pythonEnvPercent = 0;
let pythonEnvInstallError: string | null = null;
```

### 2. Initialization Flow (in `server.ts`)
- **Step 1: Pre-check**: Execute a test inference with a dummy feature list (e.g., using `runPythonInference` or a quick python sub-process).
- **Step 2: Fallback trigger**: If it fails with `ModuleNotFoundError` or other missing package errors, set `isPythonEnvInstalling = true`, and kick off the installer in the background.
- **Step 3: Background Installer**:
  - Run `apt-get update` -> Update progress.
  - Run `DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends python3-pip python3-joblib python3-xgboost python3-sklearn` -> Update progress.
  - Check if the model pickle `models/ep_scoring_model_latest.pkl` exists. If not, run `python3 scripts/train_ep_scoring_model.py` -> Update progress.
  - Set `isPythonEnvReady = true`, `isPythonEnvInstalling = false`, `pythonEnvPercent = 100`.
- **Step 4: Graceful Execution Fallback**:
  - Inside any route or scheduled job triggering EP Refresh, we check `isPythonEnvReady`. If `false`, log a warning and fall back to the built-in heuristic scorer.

### 3. API Endpoints
- **GET `/api/system/init-status`**:
  - Returns JSON:
    ```json
    {
      "ready": false,
      "installing": true,
      "progress_message": "Installing python3-xgboost and python3-sklearn (Apt)...",
      "percent": 45,
      "error": null
    }
    ```

### 4. Frontend Integration
- On the dashboard (`/templates/index.html`), add an event polling loop (every 5 seconds) to `/api/system/init-status`.
- Renders a gorgeous, matching dark-slate banner/toast in the bottom-right or header:
  - If `installing`: Show spinner, progress message, progress bar, and a friendly message: "⚡ Screener is active in Safe Heuristic Mode while AI Model initializes..."
  - If `ready` (just finished): Flash a success state ("✓ AI Inference Engine is fully active!") for 3 seconds, then hide the panel.
  - If already `ready` on load: Do not show anything, maintaining a clean header/footer interface.

---

## Tasks

### Phase 1: Backend Implementation

- [ ] **Task 1: Add state variables and `/api/system/init-status` route**
  - **Acceptance**: The `/api/system/init-status` returns the initial status correctly.
  - **Verify**: `curl -s http://localhost:3000/api/system/init-status`
  - **Files**: `server.ts`

- [ ] **Task 2: Implement self-healing background check and installation loop**
  - **Acceptance**: The server asynchronously checks Python capabilities and installs them using apt-get if missing.
  - **Verify**: Verify that the installation is triggered in the logs, and checks status dynamically.
  - **Files**: `server.ts`

- [ ] **Task 3: Implement automatic training trigger if model pickle is missing**
  - **Acceptance**: If model file `models/ep_scoring_model_latest.pkl` is absent, the system runs the training script and saves the model.
  - **Verify**: Check file creation inside `models/` directory after installation completes.
  - **Files**: `server.ts`

### Phase 2: Frontend Integration

- [ ] **Task 4: Add status indicator to `templates/index.html`**
  - **Acceptance**: A beautiful, floating minimalist toast appears when initializing, updating in real-time, and fades out when complete.
  - **Verify**: Inspect UI with DevTools or verify the HTML structure matches design guidelines.
  - **Files**: `templates/index.html`
