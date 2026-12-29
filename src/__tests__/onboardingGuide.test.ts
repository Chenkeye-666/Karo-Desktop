import { describe, expect, it } from 'vitest'
import { getFirstTourStepForNav, TOUR_MODULES, TOUR_STEPS } from '../components/OnboardingGuide'

describe('OnboardingGuide full-module coverage', () => {
  it('covers all 6 workspaces with 2 focused steps each (12 interactive steps + welcome)', () => {
    expect(TOUR_STEPS[0].id).toBe('welcome')
    expect(TOUR_STEPS).toHaveLength(13)
    expect(TOUR_MODULES.map((m) => m.nav)).toEqual([
      'timer',
      'twin',
      'brain',
      'solve',
      'palace',
      'settings',
    ])

    for (const mod of TOUR_MODULES) {
      const modSteps = TOUR_STEPS.filter((s) => s.module === mod.nav)
      expect(modSteps.length).toBeGreaterThanOrEqual(2)
      const firstIdx = getFirstTourStepForNav(mod.nav)
      expect(TOUR_STEPS[firstIdx]?.module).toBe(mod.nav)
      expect(TOUR_STEPS[firstIdx]?.nav).toBe(mod.nav)
    }
  })

  it('defines non-empty primary and fallback selectors for every spotlight step', () => {
    for (const step of TOUR_STEPS.slice(1)) {
      expect(step.nav).toBeTruthy()
      expect(step.target).toMatch(/^\[data-tour="[^"]+"\]$/)
      expect(step.fallbackTarget).toMatch(/^\[data-tour="[^"]+"\]$/)
      expect(step.tips && step.tips.length).toBeGreaterThanOrEqual(2)
    }
  })
})
