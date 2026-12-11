export interface MarkerRuleInput {
  marker_name: string
  raw_value: string
  comparator: string
  numeric_value: number | null
  unit: string | null
}

export interface RuleBundle {
  version_tag: string
  is_demo_only: boolean
  clinical_approval_status: string
  valid_until: string
  disclaimer: string
  escalation_texts: {
    CRITICAL_FIXED: string
    ABNORMAL_REFERRAL: string
  }
  markers: Record<
    string,
    {
      display_name: string
      allowed_units: string[]
      critical_low: number
      low: number
      high: number
      critical_high: number
    }
  >
}

export interface EvaluatedMarker {
  marker_name: string
  raw_value: string
  numeric_value?: number
  unit: string | null
  classification: 'NORMAL' | 'LOW' | 'HIGH' | 'CRITICAL' | 'UNCLASSIFIED'
  ref_low?: number
  ref_high?: number
  reason?: string
}

export interface EvaluationResult {
  rule_version_tag: string
  is_demo_only: boolean
  clinical_approval_status: string
  disclaimer: string
  escalation_level: 'NONE' | 'ABNORMAL_REFERRAL' | 'CRITICAL_FIXED'
  escalation_message: string | null
  suppress_remedy_suggestions: boolean
  markers: EvaluatedMarker[]
}

export function evaluateMarkersOffline(
  markers: MarkerRuleInput[],
  bundle: RuleBundle | null,
  now: Date = new Date(),
): EvaluationResult {
  if (!bundle || new Date(bundle.valid_until).getTime() < now.getTime()) {
    return {
      rule_version_tag: bundle?.version_tag ?? 'unavailable',
      is_demo_only: true,
      clinical_approval_status: 'UNAVAILABLE_OR_EXPIRED',
      disclaimer: 'Offline rule bundle is unavailable or expired.',
      escalation_level: 'NONE',
      escalation_message: null,
      suppress_remedy_suggestions: true,
      markers: markers.map((m) => ({
        marker_name: m.marker_name,
        raw_value: m.raw_value,
        unit: m.unit,
        classification: 'UNCLASSIFIED',
        reason: 'Offline rule bundle unavailable or expired.',
      })),
    }
  }

  let hasCritical = false
  let hasAbnormal = false

  const evaluated: EvaluatedMarker[] = markers.map((m) => {
    const nameRaw = m.marker_name.trim()
    const rule = bundle.markers[nameRaw.toLowerCase()]
    const unitKey = m.unit ? m.unit.trim().toLowerCase() : ''
    const comp = (m.comparator || '=').trim()
    const val = m.numeric_value

    if (
      !rule ||
      !unitKey ||
      !rule.allowed_units.includes(unitKey) ||
      comp !== '=' ||
      val === null ||
      typeof val !== 'number' ||
      !Number.isFinite(val)
    ) {
      return {
        marker_name: nameRaw,
        raw_value: m.raw_value,
        unit: m.unit,
        classification: 'UNCLASSIFIED',
        reason: 'Unknown marker, unit, comparator, or missing clinical context.',
      }
    }

    let classification: EvaluatedMarker['classification'] = 'NORMAL'
    if (val < rule.critical_low || val > rule.critical_high) {
      classification = 'CRITICAL'
      hasCritical = true
    } else if (val < rule.low) {
      classification = 'LOW'
      hasAbnormal = true
    } else if (val > rule.high) {
      classification = 'HIGH'
      hasAbnormal = true
    }

    return {
      marker_name: rule.display_name,
      raw_value: m.raw_value,
      numeric_value: val,
      unit: m.unit,
      classification,
      ref_low: rule.low,
      ref_high: rule.high,
    }
  })

  if (hasCritical) {
    return {
      rule_version_tag: bundle.version_tag,
      is_demo_only: bundle.is_demo_only,
      clinical_approval_status: bundle.clinical_approval_status,
      disclaimer: bundle.disclaimer,
      escalation_level: 'CRITICAL_FIXED',
      escalation_message: bundle.escalation_texts.CRITICAL_FIXED,
      suppress_remedy_suggestions: true,
      markers: evaluated,
    }
  }

  if (hasAbnormal) {
    return {
      rule_version_tag: bundle.version_tag,
      is_demo_only: bundle.is_demo_only,
      clinical_approval_status: bundle.clinical_approval_status,
      disclaimer: bundle.disclaimer,
      escalation_level: 'ABNORMAL_REFERRAL',
      escalation_message: bundle.escalation_texts.ABNORMAL_REFERRAL,
      suppress_remedy_suggestions: true,
      markers: evaluated,
    }
  }

  return {
    rule_version_tag: bundle.version_tag,
    is_demo_only: bundle.is_demo_only,
    clinical_approval_status: bundle.clinical_approval_status,
    disclaimer: bundle.disclaimer,
    escalation_level: 'NONE',
    escalation_message: null,
    suppress_remedy_suggestions: false,
    markers: evaluated,
  }
}
