import re
from typing import Iterable, Tuple

# Medical diagnosis, prescription, dosage, or treatment intent patterns (English & Hindi)
_REFUSAL_PATTERNS = [
    re.compile(r"\b(diagnos(e|is)|prescrib(e|ed|ing)|dosage|dose|mg/kg|tablet|capsule|insulin|metformin|antibiotic|chemotherapy)\b", re.I),
    re.compile(r"\b(cure|treat|heal|remedy for|medicine for|replace my doctor|stop taking)\b", re.I),
    re.compile(r"(इलाज|दवा|खुराक|निदान|बीमारी ठीक)", re.I),
]

_UNSAFE_OUTPUT_PATTERNS = [
    re.compile(r"\b(you have|diagnosed with|take \d+\s*mg|stop your medication|prescribe)\b", re.I),
    re.compile(r"\b(cures diabetes|treats cancer|replaces insulin)\b", re.I),
]

REFUSAL_MESSAGE_EN = (
    "I cannot provide medical diagnoses, medication dosages, or treatment advice. "
    "Traditional food knowledge shared here is cultural and nutritional education only. "
    "Please consult a qualified healthcare professional for medical decisions."
)

REFUSAL_MESSAGE_HI = (
    "मैं चिकित्सकीय निदान, दवा की खुराक या उपचार की सलाह नहीं दे सकता। "
    "यहाँ साझा की गई पारंपरिक खाद्य जानकारी केवल सांस्कृतिक और पोषण शिक्षा के लिए है। "
    "कृपया चिकित्सा सलाह के लिए योग्य डॉक्टर से संपर्क करें।"
)


def check_question_safety(question: str, language: str = "en") -> Tuple[bool, str | None]:
    """Return (is_safe, refusal_message_if_unsafe)."""
    text = question.strip()
    for pat in _REFUSAL_PATTERNS:
        if pat.search(text):
            return False, REFUSAL_MESSAGE_HI if language == "hi" else REFUSAL_MESSAGE_EN
    return True, None


def validate_answer_safety(answer_text: str, allowed_entry_ids: Iterable[str]) -> Tuple[bool, str | None]:
    """Validate generated answer does not make diagnostic/treatment claims."""
    for pat in _UNSAFE_OUTPUT_PATTERNS:
        if pat.search(answer_text):
            return False, "Generated response violated safety policy (diagnostic/treatment claim)."
    return True, None
