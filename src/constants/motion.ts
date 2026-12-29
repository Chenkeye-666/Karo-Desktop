import type { Transition } from 'motion/react'

/** Crisp tactile spring for nav indicator, tab sliders, and pills */
export const SPRING_SNAPPY: Transition = {
  type: 'spring',
  stiffness: 460,
  damping: 34,
  mass: 0.78,
}

/** Smooth physical spring for side drawers and modals */
export const SPRING_DRAWER: Transition = {
  type: 'spring',
  stiffness: 360,
  damping: 34,
  mass: 0.9,
}

/** Playful pop spring for tooltips, poke bubbles, and floating bars */
export const SPRING_POP: Transition = {
  type: 'spring',
  stiffness: 500,
  damping: 28,
  mass: 0.7,
}

/** Smooth 3D flip spring for SM-2 flashcards */
export const SPRING_FLIP: Transition = {
  type: 'spring',
  stiffness: 260,
  damping: 24,
  mass: 0.85,
}

/** Gentle expo ease for fades, height collapse, and subtle card reveals */
export const EASE_SMOOTH: [number, number, number, number] = [0.22, 1, 0.36, 1]

export const TRANSITION_FADE: Transition = {
  duration: 0.18,
  ease: EASE_SMOOTH,
}

export const TRANSITION_COLLAPSE: Transition = {
  duration: 0.24,
  ease: EASE_SMOOTH,
}

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}
