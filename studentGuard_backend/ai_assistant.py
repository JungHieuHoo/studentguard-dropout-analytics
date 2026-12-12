import os
import json
from pathlib import Path
from typing import List, Optional, Literal

from dotenv import load_dotenv
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session
from google import genai
from google.genai import types

import database
import models
import security

# Load environment variables from studentGuard_backend/.env
ENV_PATH = Path(__file__).resolve().parent / ".env"
load_dotenv(dotenv_path=ENV_PATH)

router = APIRouter(prefix="/api/ai", tags=["5. AI Assistant"])

# Path to Data Lead knowledge artifacts (Mini-RAG context)
DATA_BUNDLE_DIR = Path(__file__).resolve().parent.parent / "StudentGuard_DataLead_bundle"


# ==========================================
# SCHEMAS
# ==========================================
class ChatTurn(BaseModel):
    role: Literal["user", "model"]
    text: str


class AIChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=3000)
    student_code: Optional[str] = Field(
        None, description="Target student code (e.g., SV0001). Leave empty for Institutional Mode."
    )
    action_type: Optional[
        Literal["chat", "intervention_plan", "outreach_email", "counseling_script", "institutional_report"]
    ] = "chat"
    history: List[ChatTurn] = Field(default_factory=list)


class AIChatResponse(BaseModel):
    reply: str
    mode: Literal["student_case", "institutional"]
    student_code: Optional[str] = None
    model_used: str


# ==========================================
# HELPERS: PROJECT KNOWLEDGE & DB CONTEXT
# ==========================================
def _read_text_safe(path: Path, max_chars: int = 3500) -> str:
    if not path.exists():
        return ""
    try:
        content = path.read_text(encoding="utf-8", errors="ignore").strip()
        return content[:max_chars]
    except Exception:
        return ""


def _load_project_knowledge() -> str:
    """Load EDA and ML evaluation artifacts from StudentGuard_DataLead_bundle."""
    parts = []
    eda_text = _read_text_safe(DATA_BUNDLE_DIR / "docs" / "eda_summary.md", 3000)
    if eda_text:
        parts.append(f"### EDA Summary:\n{eda_text}")

    model_comp = _read_text_safe(DATA_BUNDLE_DIR / "outputs" / "model_comparison.json", 2000)
    if model_comp:
        parts.append(f"### Model Comparison (JSON):\n{model_comp}")

    quality_rep = _read_text_safe(DATA_BUNDLE_DIR / "outputs" / "quality_report.json", 1200)
    if quality_rep:
        parts.append(f"### Data Quality Report (JSON):\n{quality_rep}")

    return "\n\n".join(parts) if parts else "No extended knowledge artifacts found."


def _get_institutional_stats(db: Session) -> dict:
    """Aggregate live institutional metrics from student_guard.db."""
    total = db.query(func.count(models.Student.id)).scalar() or 0
    dropout = db.query(func.count(models.Student.id)).filter(models.Student.target == "Dropout").scalar() or 0
    enrolled = db.query(func.count(models.Student.id)).filter(models.Student.target == "Enrolled").scalar() or 0
    graduate = db.query(func.count(models.Student.id)).filter(models.Student.target == "Graduate").scalar() or 0
    overdue = db.query(func.count(models.Student.id)).filter(models.Student.tuition_fees_up_to_date == 0).scalar() or 0
    debtors = db.query(func.count(models.Student.id)).filter(models.Student.debtor == 1).scalar() or 0
    scholarships = db.query(func.count(models.Student.id)).filter(models.Student.scholarship_holder == 1).scalar() or 0
    avg_gpa_s1 = db.query(func.avg(models.Student.curricular_units_1st_sem_grade)).scalar() or 0.0
    avg_gpa_s2 = db.query(func.avg(models.Student.curricular_units_2nd_sem_grade)).scalar() or 0.0
    high_risk_logs = (
        db.query(func.count(models.PredictionHistory.id))
        .filter(models.PredictionHistory.risk_level == "High")
        .scalar()
        or 0
    )

    return {
        "total_students": total,
        "dropout_count": dropout,
        "dropout_rate_pct": round((dropout / total) * 100, 1) if total else 0,
        "enrolled_count": enrolled,
        "graduate_count": graduate,
        "tuition_overdue_count": overdue,
        "debtors_count": debtors,
        "scholarship_holders_count": scholarships,
        "mean_sem1_gpa_scale_20": round(float(avg_gpa_s1), 2),
        "mean_sem2_gpa_scale_20": round(float(avg_gpa_s2), 2),
        "high_risk_predictions_logged": high_risk_logs,
    }


def _build_anonymized_student_profile(
    student: models.Student, latest_pred: Optional[models.PredictionHistory]
) -> dict:
    """Extract an anonymized student profile (PII-masked) for LLM context."""
    profile = {
        "profile_ref": "Anonymous Student",
        "age_at_enrollment": student.age_at_enrollment,
        "course_code": student.course,
        "attendance_mode": "Daytime" if student.daytime_evening_attendance == 1 else "Evening",
        "admission_grade_scale_200": student.admission_grade,
        "previous_qualification_grade": student.previous_qualification_grade,
        "tuition_fees_up_to_date": bool(student.tuition_fees_up_to_date == 1),
        "is_debtor": bool(student.debtor == 1),
        "scholarship_holder": bool(student.scholarship_holder == 1),
        "displaced_from_home": bool(student.displaced == 1),
        "educational_special_needs": bool(student.educational_special_needs == 1),
        "international_student": bool(student.international == 1),
        "semester_1": {
            "enrolled_units": student.curricular_units_1st_sem_enrolled,
            "approved_units": student.curricular_units_1st_sem_approved,
            "evaluations": student.curricular_units_1st_sem_evaluations,
            "without_evaluations": student.curricular_units_1st_sem_without_evaluations,
            "gpa_scale_20": round(float(student.curricular_units_1st_sem_grade), 2),
        },
        "semester_2": {
            "enrolled_units": student.curricular_units_2nd_sem_enrolled,
            "approved_units": student.curricular_units_2nd_sem_approved,
            "evaluations": student.curricular_units_2nd_sem_evaluations,
            "without_evaluations": student.curricular_units_2nd_sem_without_evaluations,
            "gpa_scale_20": round(float(student.curricular_units_2nd_sem_grade), 2),
        },
        "historical_status": student.target,
    }

    if latest_pred:
        profile["latest_ml_prediction"] = {
            "stage": latest_pred.stage,
            "risk_score_pct": round(latest_pred.risk_score * 100, 1),
            "risk_level": latest_pred.risk_level,
            "predicted_label": latest_pred.predicted_label,
        }
    else:
        profile["latest_ml_prediction"] = "No prediction record found in Prediction Logs yet."

    return profile


def _get_gemini_client() -> tuple[genai.Client, str]:
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key or api_key == "your_gemini_api_key_here":
        raise HTTPException(
            status_code=503,
            detail="GEMINI_API_KEY is not configured in studentGuard_backend/.env",
        )
    model_name = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip()
    return genai.Client(api_key=api_key), model_name


# ==========================================
# API ENDPOINTS
# ==========================================
@router.get("/status")
def get_ai_status(
    current_user: models.User = Depends(security.require_advisor_or_admin),
):
    """Check Gemini API configuration status and loaded Mini-RAG knowledge files."""
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    configured = bool(api_key and api_key != "your_gemini_api_key_here")
    return {
        "configured": configured,
        "model": os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite"),
        "knowledge_files": {
            "eda_summary": (DATA_BUNDLE_DIR / "docs" / "eda_summary.md").exists(),
            "model_comparison": (DATA_BUNDLE_DIR / "outputs" / "model_comparison.json").exists(),
            "quality_report": (DATA_BUNDLE_DIR / "outputs" / "quality_report.json").exists(),
        },
    }


@router.get("/suggested-students")
def get_suggested_students(
    q: Optional[str] = Query(None, description="Search by student code (e.g., SV0001)"),
    limit: int = Query(15, ge=1, le=50),
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(security.require_advisor_or_admin),
):
    """Return prioritized at-risk students (overdue tuition / debtors / low GPA) or search results."""
    query = db.query(models.Student)
    if q and q.strip():
        query = query.filter(models.Student.student_code.ilike(f"%{q.strip()}%"))
    else:
        # Prioritize students with financial risk flags and low Semester 1 GPA
        query = query.order_by(
            models.Student.tuition_fees_up_to_date.asc(),
            models.Student.debtor.desc(),
            models.Student.curricular_units_1st_sem_grade.asc(),
        )

    students = query.limit(limit).all()
    results = []
    for s in students:
        latest_pred = (
            db.query(models.PredictionHistory)
            .filter(models.PredictionHistory.student_code == s.student_code)
            .order_by(models.PredictionHistory.created_at.desc())
            .first()
        )
        results.append(
            {
                "student_code": s.student_code,
                "target": s.target,
                "sem1_gpa": round(float(s.curricular_units_1st_sem_grade), 2),
                "sem2_gpa": round(float(s.curricular_units_2nd_sem_grade), 2),
                "sem1_approved": s.curricular_units_1st_sem_approved,
                "sem1_enrolled": s.curricular_units_1st_sem_enrolled,
                "tuition_up_to_date": bool(s.tuition_fees_up_to_date == 1),
                "debtor": bool(s.debtor == 1),
                "scholarship_holder": bool(s.scholarship_holder == 1),
                "latest_risk_level": latest_pred.risk_level if latest_pred else None,
                "latest_risk_score": round(latest_pred.risk_score * 100, 1) if latest_pred else None,
            }
        )
    return results


@router.post("/chat", response_model=AIChatResponse)
def chat_with_ai_assistant(
    req: AIChatRequest,
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(security.require_advisor_or_admin),
):
    client, model_name = _get_gemini_client()

    # 1. Build grounded Mini-RAG context from database and project artifacts
    inst_stats = _get_institutional_stats(db)
    project_knowledge = _load_project_knowledge()

    student_profile = None
    mode: Literal["student_case", "institutional"] = "institutional"

    if req.student_code and req.student_code.strip():
        code = req.student_code.strip()
        student = db.query(models.Student).filter(models.Student.student_code == code).first()
        if not student:
            raise HTTPException(status_code=404, detail=f"Student '{code}' not found")

        latest_pred = (
            db.query(models.PredictionHistory)
            .filter(models.PredictionHistory.student_code == code)
            .order_by(models.PredictionHistory.created_at.desc())
            .first()
        )
        student_profile = _build_anonymized_student_profile(student, latest_pred)
        mode = "student_case"

    # 2. System instruction with academic domain guardrails & ethical guidelines
    system_instruction = f"""
You are **StudentGuard AI Assistant**, an intelligent academic advising copilot integrated into the Early Prediction of Student Dropout system.
Current user: {current_user.full_name} (Role: {current_user.role}).

MANDATORY RULES:
1. **Data Grounding:** Base all analysis strictly on the real database statistics and project artifacts provided below. Never fabricate numbers. Note that GPA in UCI Dataset #697 is on a 0-20 scale (scores below 10 are failing).
2. **Domain Guardrail:** Only assist with topics related to academic advising, student dropout risk analysis, financial/well-being support, outreach drafting, counseling scripts, EDA insights, and StudentGuard ML models. Politely decline unrelated off-topic requests and remind the user of your scope.
3. **Ethical AI & Empathy:** When drafting outreach emails or counseling scripts for students, NEVER use stigmatizing language or explicitly state "our AI predicts you will drop out." Always maintain an encouraging, empathetic, and supportive tone.
4. **Language & Formatting:** Always reply in the same language as the user's message (English if asked in English, Vietnamese if asked in Vietnamese). Use clean Markdown formatting (bullet points, bold key takeaways).

--- LIVE INSTITUTIONAL STATISTICS (FROM DATABASE) ---
{json.dumps(inst_stats, ensure_ascii=False, indent=2)}

--- PROJECT EDA & ML KNOWLEDGE ARTIFACTS ---
{project_knowledge}
"""

    if student_profile:
        system_instruction += f"""

--- SELECTED STUDENT PROFILE (ANONYMIZED) ---
{json.dumps(student_profile, ensure_ascii=False, indent=2)}
"""

    # 3. Quick action prompt templates
    action_prompts = {
        "intervention_plan": (
            "Based on the selected student profile, generate a structured **Personalized Intervention Plan** "
            "divided into 3 areas: 1) Academic Support, 2) Financial Aid, and 3) Well-being & Engagement. "
            "Specify Priority (High/Medium) and recommended timeframe for each action."
        ),
        "outreach_email": (
            "Based on the selected student profile, draft an **Empathetic Outreach Email** inviting the student "
            "to an advising check-in. Include a Subject line and Body. Keep the tone warm and encouraging, "
            "and never mention 'dropout prediction' or 'AI risk score'."
        ),
        "counseling_script": (
            "Based on the selected student profile, create a **15-Minute Advising Conversation Script** including: "
            "Warm Opening, 3-4 Open-Ended Discovery Questions, Concrete Support Options, and Phrases to Avoid."
        ),
        "institutional_report": (
            "Based on the live institutional statistics and EDA/ML artifacts, write a concise **Executive Dropout Risk Summary** "
            "covering: Key Metrics, Highest-Priority Risk Segments, and 3 Strategic Recommendations for university leadership."
        ),
    }

    user_message = req.message
    if req.action_type and req.action_type in action_prompts:
        user_message = f"{action_prompts[req.action_type]}\n\nAdditional advisor note: {req.message}"

    # 4. Append recent conversation history (capped at 10 turns)
    contents: List[types.Content] = []
    for turn in req.history[-10:]:
        contents.append(
            types.Content(
                role=turn.role,
                parts=[types.Part.from_text(text=turn.text)],
            )
        )
    contents.append(
        types.Content(
            role="user",
            parts=[types.Part.from_text(text=user_message)],
        )
    )

    # 5. Call Gemini API with safe error handling
    try:
        response = client.models.generate_content(
            model=model_name,
            contents=contents,
            config=types.GenerateContentConfig(
                system_instruction=system_instruction,
                temperature=0.4,
            ),
        )
        reply_text = response.text or "No response was generated by the AI model. Please try again."
        return AIChatResponse(
            reply=reply_text,
            mode=mode,
            student_code=req.student_code.strip() if req.student_code else None,
            model_used=model_name,
        )
    except Exception as e:
        err_msg = str(e)
        if "429" in err_msg or "RESOURCE_EXHAUSTED" in err_msg:
            raise HTTPException(
                status_code=429,
                detail="Gemini API rate limit exceeded. Please wait a few seconds and try again.",
            )
        if "API_KEY_INVALID" in err_msg or "401" in err_msg:
            raise HTTPException(
                status_code=401,
                detail="Invalid Gemini API Key. Please check studentGuard_backend/.env.",
            )
        raise HTTPException(status_code=502, detail=f"Gemini API error: {err_msg}")