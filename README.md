# BloodMap AI

[![CI Pipeline](https://github.com/gowthamkaruppaiah2007/bloodmap/actions/workflows/ci.yml/badge.svg)](https://github.com/gowthamkaruppaiah2007/bloodmap/actions/workflows/ci.yml)
[![CD Pipeline](https://github.com/gowthamkaruppaiah2007/bloodmap/actions/workflows/cd.yml/badge.svg)](https://github.com/gowthamkaruppaiah2007/bloodmap/actions/workflows/cd.yml)
[![Model Retraining](https://github.com/gowthamkaruppaiah2007/bloodmap/actions/workflows/retrain.yml/badge.svg)](https://github.com/gowthamkaruppaiah2007/bloodmap/actions/workflows/retrain.yml)

BloodMap is an AI-powered blood donation matching and regional demand forecasting platform connecting hospitals, donors, and recipients in real-time.

---

## 🏗️ Architecture

- **Frontend Web Application** (`/src`): React 19, TypeScript, Vite, Tailwind CSS v4, Lucide icons, Leaflet interactive map, and Supabase client.
- **Backend & Database** (`/supabase`): Supabase PostgreSQL with Row-Level Security (RLS), stored procedures, and triggers.
- **ML & MLOps Service** (`/ml`): Python 3.11, FastAPI, XGBoost Learning-to-Rank (LTR) matcher, time-series demand forecaster, Prometheus metrics, and automated retraining pipelines.

---

## ⚙️ Automated CI/CD Pipelines

BloodMap features a fully functional GitHub Actions CI/CD infrastructure:

### 1. Continuous Integration (`.github/workflows/ci.yml`)

Triggers on every `push` and `pull_request` to `main`:

- **Frontend CI (`web-ci`)**: Runs Node 20, caches npm packages, validates ESLint code quality (`npm run lint`), enforces strict TypeScript typing (`npm run typecheck`), and compiles a production bundle (`npm run build`).
- **ML Service CI (`ml-ci`)**: Sets up Python 3.11, caches pip dependencies, verifies Python syntax across all modules, and runs the Pytest unit test suite (`pytest tests/ -v`).
- **Docker Validation (`docker-ci`)**: Verifies that the multi-stage Dockerfile (`ml/Dockerfile`) builds cleanly using Docker Buildx and GitHub Actions layer caching.

### 2. Continuous Delivery (`.github/workflows/cd.yml`)

Triggers automatically on merge to `main` (and via manual `workflow_dispatch`):

- **Container Registry Publication (`publish-ml-docker`)**: Builds and pushes multi-platform Docker images to **GitHub Container Registry (GHCR)** (`ghcr.io/gowthamkaruppaiah2007/bloodmap/bloodmap-ml:latest` and `sha-...`) using GitHub's zero-config token.
- **Automatic Redeploy Trigger**: If `RENDER_DEPLOY_HOOK_URL` or `DEPLOY_HOOK_URL` secret is defined, triggers instant service redeployment.
- **Web App Delivery (`deploy-web`)**: Archives the production build bundle, and optionally deploys directly to Netlify or Vercel if respective tokens are configured.

### 3. Automated Model Retraining (`.github/workflows/retrain.yml`)

Scheduled weekly on Sundays at midnight UTC (and on-demand via `workflow_dispatch`):

- Executes the full MLOps pipeline: `extract` &rarr; `preprocess` &rarr; `train_matcher` &rarr; `train_forecaster` &rarr; `evaluate` &rarr; `register`.
- Archives the newly trained model artifacts (`ml/models_data/`) in GitHub Actions.
- Automatically notifies the live running ML service via `/retrain` webhook to hot-reload new weights with zero downtime.

---

## 🛠️ Local Development

### Frontend

```bash
# Install dependencies
npm install

# Run local development server
npm run dev

# Run full CI quality check locally (lint + typecheck + build)
npm run ci:check
```

### ML Service

```bash
cd ml

# Option A: Run with Docker Compose
docker-compose up --build

# Option B: Run locally with Python
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

---

## 🔐 Repository Secrets Configuration

To take full advantage of deployment and retraining automations, configure these secrets in **GitHub Repo &rarr; Settings &rarr; Secrets and variables &rarr; Actions**:

| Secret Name                              | Required For             | Description                                         |
| ---------------------------------------- | ------------------------ | --------------------------------------------------- |
| `SUPABASE_URL`                           | Model Retraining         | Your Supabase project URL                           |
| `SUPABASE_SERVICE_ROLE_KEY`              | Model Retraining         | Supabase service role key for ETL extraction        |
| `RENDER_DEPLOY_HOOK_URL`                 | Continuous Delivery (CD) | Deploy Hook URL from Render Web Service (optional)  |
| `NETLIFY_AUTH_TOKEN` & `NETLIFY_SITE_ID` | Web App CD               | Netlify deployment credentials (optional)           |
| `VERCEL_TOKEN` & `VERCEL_PROJECT_ID`     | Web App CD               | Vercel deployment credentials (optional)            |
| `ML_API_URL` & `ML_API_KEY`              | Retraining & Web         | ML service endpoint and bearer authentication token |

---

## 📄 License

MIT
