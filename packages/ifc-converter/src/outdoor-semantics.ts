import type { OutdoorRoomType } from '@pascal-app/core'

export type OutdoorClassification = {
  roomType: OutdoorRoomType
  label: string
  covered: boolean
}

const STRUCTURAL_DECKING = /\b(?:metal|steel|corrugated|concrete\s+on)\s+deck(?:ing)?\b/i
const DECK_PATTERN =
  /\b(?:roof\s+deck|wood(?:en)?\s+deck|timber\s+deck|composite\s+deck|deck(?:ing)?)\b/i
const PORCH_PATTERN = /\b(?:porch|verandah?)\b/i
const PATIO_KEYWORDS: readonly (readonly [RegExp, string])[] = [
  [/\bbalcon(?:y|ies)\b/i, 'Balcony'],
  [/\bterraces?\b/i, 'Terrace'],
  [/\bcourtyards?\b/i, 'Courtyard'],
  [/\b(?:patio|alfresco)\b/i, 'Patio'],
]
const GENERIC_OUTDOOR = /\b(?:outdoor|outside|exterior|open\s+air|garden|pergola|carport)\b/i

const DIRECTIONAL_PAREN =
  /\(\s*(?:to|from|towards?|near|off|via|(?:up|down|access|leading)\s+to)\b[^)]*\)/gi

function normalizeText(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.replace(DIRECTIONAL_PAREN, ' ').replace(/[-_]+/g, ' ').trim()
}

/**
 * Classifies an IFC space or slab as an outdoor Pascal room (`deck`, `porch`,
 * `patio`) from its IFC labels/materials without misreading structural steel
 * decking as an outdoor timber deck.
 */
export function classifyOutdoorTexts(texts: readonly unknown[]): OutdoorClassification | null {
  const joined = texts.map(normalizeText).filter(Boolean).join(' ')
  if (!joined) return null
  if (DECK_PATTERN.test(joined) && !STRUCTURAL_DECKING.test(joined)) {
    return { roomType: 'deck', label: 'Deck', covered: false }
  }
  if (PORCH_PATTERN.test(joined)) {
    return { roomType: 'porch', label: 'Porch', covered: true }
  }
  for (const [pattern, label] of PATIO_KEYWORDS) {
    if (pattern.test(joined)) {
      return { roomType: 'patio', label, covered: false }
    }
  }
  return null
}

/** True when any IFC text explicitly marks an open/outdoor space. */
export function hasOutdoorMarker(texts: readonly unknown[]): boolean {
  const joined = texts.map(normalizeText).filter(Boolean).join(' ')
  return Boolean(joined && (GENERIC_OUTDOOR.test(joined) || classifyOutdoorTexts([joined])))
}

/** True when a zone name is only a generic placeholder (`Room`, `Room 1`, `Space 2`, or digits). */
export function isPlaceholderRoomName(name: string | undefined): boolean {
  const trimmed = (name ?? '').trim()
  return !trimmed || /^(?:room|space)(?:\s+\d+)?$/i.test(trimmed) || /^\d+$/.test(trimmed)
}

/** Picks the next free label on a level ("Deck", "Deck 2", ...). */
export function nextOutdoorLabel(baseLabel: string, usedNames: Iterable<string>): string {
  const taken = new Set(Array.from(usedNames, (n) => n.trim().toLowerCase()))
  if (!taken.has(baseLabel.toLowerCase())) return baseLabel
  for (let n = 2; ; n++) {
    const candidate = `${baseLabel} ${n}`
    if (!taken.has(candidate.toLowerCase())) return candidate
  }
}
