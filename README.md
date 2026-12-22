# StudentGuard — Student Dropout Risk Analytics & Advisor Platform

StudentGuard is a full-stack academic analytics and early-warning platform built on the **UCI Higher Education Students' Dropout and Academic Success** dataset (`4,424` students, `36` features). It combines an offline scikit-learn ML benchmark pipeline, a **FastAPI** backend with JWT-based RBAC, a **React + TypeScript** dashboard, and a **Google Gemini** AI Advisor Copilot grounded in live database metrics and project analysis artifacts.

## Architecture & Tech Stack

| Layer | Technologies | Directory |
| --- | --- | --- |
| Data Pipeline & ML Benchmark | Python, pandas, NumPy, scikit-learn | `StudentGuard_DataLead_bundle/` |
| Backend API & AI Copilot | FastAPI, SQLAlchemy, SQLite, PyJWT, bcrypt, Google Gemini (`google-genai`) | `studentGuard_backend/` |
| Frontend UI | React 18, TypeScript, Vite, Ant Design, Recharts, Axios | `studentGuard_frontend/` |

## Key Features

- **Institutional Analytics Dashboard:** KPI overview, target distribution, financial status breakdown, and grade/age visualizations powered by Recharts.
- **Student Directory & Profile View:** Searchable, filterable student table with detailed academic, family, financial, and semester-by-semester views.
- **3-Stage Risk Assessment API:** Endpoints tailored to different points in the student lifecycle:
  - `POST /api/predict/enrollment`
  - `POST /api/predict/semester-1`
  - `POST /api/predict/semester-2`
- **Prediction History & Audit Trail:** Stores and displays past risk assessments with filtering and history management.
- **Authentication & RBAC:** JWT login with bcrypt password hashing and role-based access control (`Admin`, `Academic Advisor`), plus admin user management.
- **AI Advisor Copilot (Gemini Mini-RAG):** Supports both **student-case mode** (intervention plan, outreach email, counseling script) and **institutional mode** (institutional reports), grounded with live SQLite metrics and EDA/benchmark files from `StudentGuard_DataLead_bundle/`.

## ML Benchmark Results

Evaluated in `StudentGuard_DataLead_bundle/src/model_training.py` using an **80/20 stratified train/test split** (`random_state=42`, `class_weight="balanced"`), exported to `StudentGuard_DataLead_bundle/outputs/model_comparison.json`:

| Model | Accuracy | Precision (Weighted) | Recall (Weighted) | F1 (Weighted) | F1 (Macro) |
| --- | ---: | ---: | ---: | ---: | ---: |
| **Random Forest** | **75.71%** | 76.81% | **75.71%** | **76.03%** | **70.95%** |
| Logistic Regression | 72.88% | **77.45%** | 72.88% | 74.34% | 69.27% |
| Decision Tree | 65.99% | 67.10% | 65.99% | 66.47% | 60.69% |

> **Implementation Note:** The offline benchmark trains and compares scikit-learn classifiers in `model_training.py`, while the live API prediction endpoint in `studentGuard_backend/main.py` currently uses a lightweight rule-based baseline scorer pending serialized `.pkl`/`.joblib` model integration.

## Setup & Run

### 1. Run the ML Benchmark

From the repository root:

```powershell
python -m pip install -r requirements.txt
python StudentGuard_DataLead_bundle/src/model_training.py
```

Results are saved to `StudentGuard_DataLead_bundle/outputs/model_comparison.json`.

### 2. Run the Backend API (`http://127.0.0.1:8000`)

```powershell
cd studentGuard_backend
python -m pip install -r requirements.txt google-genai python-dotenv
# Set GEMINI_API_KEY (and optional GEMINI_MODEL) in studentGuard_backend/.env to enable the AI Assistant endpoint
python seed.py
uvicorn main:app --reload
```

`seed.py` initializes the SQLite database (`4,424` student records) and creates two demo accounts:
- **Admin:** `admin` / `admin123`
- **Academic Advisor:** `advisor` / `advisor123`

Interactive API docs are available at `http://127.0.0.1:8000/docs`.

### 3. Run the Frontend UI (`http://localhost:5173`)

```powershell
cd studentGuard_frontend
npm install
npm run dev
```

Vite proxies `/api` requests directly to `http://127.0.0.1:8000` (configured in `studentGuard_frontend/vite.config.ts`).

## Project Structure

```text
.
├── StudentGuard_DataLead_bundle/   # Raw/cleaned UCI dataset, EDA docs, figures & ML benchmark
│   ├── data/
│   ├── docs/
│   ├── outputs/
│   └── src/
├── studentGuard_backend/           # FastAPI API, SQLAlchemy models, JWT RBAC & Gemini AI Assistant
│   ├── ai_assistant.py
│   ├── database.py
│   ├── extended_api.py
│   ├── main.py
│   ├── models.py
│   ├── schemas.py
│   ├── security.py
│   └── seed.py
├── studentGuard_frontend/          # React 18 + TypeScript + Vite + Ant Design UI
│   └── src/
├── README.md
└── requirements.txt
```
