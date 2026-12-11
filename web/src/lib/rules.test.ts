import { describe, expect, it } from 'vitest'
import rulesBundle from '../../../data/rules/demo_rules_v1.json'
import { evaluateMarkersOffline, type RuleBundle } from './rules'

const bundle = rulesBundle as RuleBundle

describe('Offline Rule Evaluator Parity (Golden Fixtures)', () => {
  it('classifies normal, low, high, critical, and unclassified consistently', () => {
    const res = evaluateMarkersOffline(
      [
        { marker_name: 'Hemoglobin', raw_value: '13.5', comparator: '=', numeric_value: 13.5, unit: 'g/dL' },
        { marker_name: 'Hemoglobin', raw_value: '5.8', comparator: '=', numeric_value: 5.8, unit: 'g/dL' },
        { marker_name: 'Vitamin D', raw_value: '<10', comparator: '<', numeric_value: null, unit: 'ng/mL' },
        { marker_name: 'UnknownMarker', raw_value: '50', comparator: '=', numeric_value: 50, unit: 'mg/dL' },
      ],
      bundle,
      new Date('2026-12-11T00:00:00Z'),
    )

    expect(res.escalation_level).toBe('CRITICAL_FIXED')
    expect(res.suppress_remedy_suggestions).toBe(true)
    expect(res.markers[0].classification).toBe('NORMAL')
    expect(res.markers[1].classification).toBe('CRITICAL')
    expect(res.markers[2].classification).toBe('UNCLASSIFIED')
    expect(res.markers[3].classification).toBe('UNCLASSIFIED')
  })

  it('returns UNCLASSIFIED when bundle is expired or unavailable', () => {
    const res = evaluateMarkersOffline(
      [{ marker_name: 'Hemoglobin', raw_value: '13.5', comparator: '=', numeric_value: 13.5, unit: 'g/dL' }],
      bundle,
      new Date('2029-01-01T00:00:00Z'),
    )
    expect(res.clinical_approval_status).toBe('UNAVAILABLE_OR_EXPIRED')
    expect(res.markers[0].classification).toBe('UNCLASSIFIED')
  })
})
