# Spec: Self-Healing Python Dependency Initializer

## ASSUMPTIONS
1. The application runs on a Debian/Ubuntu-based container environment where `apt-get` is available to install system packages.
2. System packages for Python are preferred over `pip` because compiling native wheels like `xgboost` or `scikit-learn` in a memory-constrained sandbox takes too long and can fail due to Out Of Memory (OOM) errors.
3. The server starts using `server.ts` on port 3000.
4. If Python packages are missing, the server can safely fall back to the built-in heuristic Node.js scoring engine so there is zero downtime.

---

## 1. Objective
Enable the application to automatically and asynchronously bootstrap its machine learning and Python prediction environment on first boot. The user or developer should not need to run manual shell commands (`apt-get install`, etc.) each time the sandbox restarts.

### User Stories / Acceptance Criteria
- **Zero-Config Startup**: When a new sandbox container starts, the server starts serving immediately and installs missing Python dependencies (`joblib`, `xgboost`, `scikit-learn`) in the background.
- **Downtime Mitigation**: During installation (which takes ~1-2 minutes), the app's EP screener features remain 100% available via a smart Heuristic Fallback engine.
- **Dynamic Activation**: Once packages are installed, the server auto-detects them and immediately switches to the real XGBoost ML model for subsequent scoring.
- **Initialization UI Notification**: A subtle, professional status panel or toast displays initialization progress on the frontend dashboard, reassuring the user.

---

## 2. Tech Stack
- **Backend**: Node.js/Express, TypeScript
- **Machine Learning**: Python3, XGBoost, Scikit-learn, Joblib
- **Database**: Prisma ORM, PostgreSQL/SQLite

---

## 3. Commands
- **Dev Server**: `npm run dev`
- **Build**: `npm run build`
- **Verify Init status**: `curl -s http://localhost:3000/api/system/init-status`
- **Trigger Test Inference**: `node query_predict.cjs`

---

## 4. Project Structure
- `server.ts` → Main backend entry point containing initialization logic and the `/api/system/init-status` route.
- `templates/index.html` → Main dashboard where a progress notification bar/toast is rendered during environment preparation.
- `scripts/predict_ep.py` → Inference script executed by the background runner.
- `docs/spec_self_healing_init.md` → This specification.

---

## 5. Code Style
### Initialization Logic Example
```typescript
let isPythonReady = false;
let isPythonInstalling = false;
let pythonInstallProgress = 0; // percentage or step description

async function checkAndInstallPythonEnv() {
  if (isPythonReady || isPythonInstalling) return;
  isPythonInstalling = true;
  pythonInstallProgress = 5;
  
  try {
    // 1. Check if python environment is already working
    await runPythonInferenceTest();
    isPythonReady = true;
    isPythonInstalling = false;
    pythonInstallProgress = 100;
  } catch (err) {
    // 2. Start asynchronous installation
    installPythonDependenciesAsync();
  }
}
```

---

## 6. Testing Strategy
- **Manual Verification**: Run `curl` to check the `/api/system/init-status` endpoint.
- **Integration Test**: Verify that the EP Refresh route `/api/ep/refresh` completes successfully and utilizes the XGBoost scores after initialization finishes.

---

## 7. Boundaries
- **Always do**: Run the environment check and package installation asynchronously so they do not block the HTTP server from binding to port 3000 and listening to incoming user requests.
- **Ask first**: Making major changes to Python model files or schema definitions.
- **Never do**: Force-terminate the node server or block requests with a synchronous wait loop during setup.

---

## 8. Success Criteria
- The server starts instantly on port 3000.
- `apt-get` packages are installed in the background without user intervention.
- The status endpoint `/api/system/init-status` returns detailed progress updates.
- The dashboard page shows a sleek progress toast that automatically fades out once initialized.
- If the Python model file `models/ep_scoring_model_latest.pkl` is missing after installation, the server automatically triggers the model training script `scripts/train_ep_scoring_model.py`.
