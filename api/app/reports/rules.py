import json
import math
from pathlib import Path
from typing import Any, Dict, List, Optional


_DEFAULT_RULES_PATH = Path(__file__).resolve().parents[3] / "data" / "rules" / "demo_rules_v1.json"


def load_rule_bundle(path: Optional[Path] = None) -> Dict[str, Any]:
    target = path or _DEFAULT_RULES_PATH
    return json.loads(target.read_text(encoding="utf-8"))


def evaluate_markers(markers: List[Dict[str, Any]], bundle: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    rules = bundle or load_rule_bundle()
    marker_defs = rules.get("markers", {})
    alias_map: Dict[str, Dict[str, Any]] = {}
    for k, v in marker_defs.items():
        alias_map[k.lower()] = v
        for al in v.get("aliases", []):
            alias_map[str(al).lower()] = v
    escalation_texts = rules.get("escalation_texts", {})

    evaluated: List[Dict[str, Any]] = []
    has_critical = False
    has_abnormal = False

    for m in markers:
        name_raw = str(m.get("marker_name", "")).strip()
        name_key = name_raw.lower()
        comparator = str(m.get("comparator", "=")).strip()
        unit_raw = m.get("unit")
        unit_key = str(unit_raw).strip().lower() if unit_raw else ""
        val = m.get("numeric_value")

        rule = alias_map.get(name_key)
        # Unknown marker, missing unit, mismatched unit, unsupported comparator, or non-finite value -> UNCLASSIFIED
        if (
            rule is None
            or not unit_key
            or unit_key not in rule.get("allowed_units", [])
            or comparator != "="
            or val is None
            or not isinstance(val, (int, float))
            or not math.isfinite(float(val))
        ):
            evaluated.append(
                {
                    "marker_name": name_raw,
                    "raw_value": m.get("raw_value"),
                    "unit": unit_raw,
                    "classification": "UNCLASSIFIED",
                    "reason": "Unknown marker, unit, comparator, or missing clinical context.",
                }
            )
            continue

        num = float(val)
        if num < rule["critical_low"] or num > rule["critical_high"]:
            cls = "CRITICAL"
            has_critical = True
        elif num < rule["low"]:
            cls = "LOW"
            has_abnormal = True
        elif num > rule["high"]:
            cls = "HIGH"
            has_abnormal = True
        else:
            cls = "NORMAL"

        evaluated.append(
            {
                "marker_name": rule["display_name"],
                "raw_value": m.get("raw_value"),
                "numeric_value": num,
                "unit": unit_raw,
                "classification": cls,
                "ref_low": rule["low"],
                "ref_high": rule["high"],
            }
        )

    if has_critical:
        escalation_level = "CRITICAL_FIXED"
        escalation_message = escalation_texts.get("CRITICAL_FIXED", "")
        suppress_remedies = True
    elif has_abnormal:
        escalation_level = "ABNORMAL_REFERRAL"
        escalation_message = escalation_texts.get("ABNORMAL_REFERRAL", "")
        suppress_remedies = True
    else:
        escalation_level = "NONE"
        escalation_message = None
        suppress_remedies = False

    return {
        "rule_version_tag": rules["version_tag"],
        "is_demo_only": rules.get("is_demo_only", True),
        "clinical_approval_status": rules.get("clinical_approval_status", "UNAPPROVED_DEMO_ONLY"),
        "disclaimer": rules.get("disclaimer", ""),
        "escalation_level": escalation_level,
        "escalation_message": escalation_message,
        "suppress_remedy_suggestions": suppress_remedies,
        "markers": evaluated,
    }
