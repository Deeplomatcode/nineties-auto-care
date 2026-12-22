// Whole-kilometre figures written in a customer reply, and the check that a model-reported
// mileage is one of them.

export const MILEAGE_MIN = 1
export const MILEAGE_MAX = 1_500_000

export type FigureForm = 'plain' | 'comma' | 'space' | 'k'

// Order matters: each alternative is tried at a position before the next one.
// 1 "48k" / "48.5 k"   2 "148,000"   3 "148 000"   4 "148000"
const FIGURE =
  /(?<![\d.,])(?:(\d+(?:\.\d+)?) ?[kK](?![A-Za-z0-9])|(\d{1,3}(?:,\d{3})+)(?!\d)|(\d{1,3}(?: \d{3})+)(?!\d)|(\d+))/g

export function figuresIn(text: string): number[] {
  const found = new Set<number>()
  for (const m of text.matchAll(FIGURE)) {
    let value: number
    if (m[1] !== undefined) value = Math.round(parseFloat(m[1]) * 1000)
    else if (m[2] !== undefined) value = parseInt(m[2].replace(/,/g, ''), 10)
    else if (m[3] !== undefined) value = parseInt(m[3].replace(/ /g, ''), 10)
    else value = parseInt(m[4], 10)
    if (Number.isFinite(value)) found.add(value)
  }
  return [...found]
}

export function acceptMileage(value: unknown, maskedText: string): value is number {
  if (typeof value !== 'number' || !Number.isInteger(value)) return false
  if (value < MILEAGE_MIN || value > MILEAGE_MAX) return false
  return figuresIn(maskedText).includes(value)
}

function grouped(n: number, sep: string): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, sep)
}

// Test helper: writes a whole figure in one of the forms people use.
// "k" form is used only when the figure is a multiple of 100 (48000 -> "48k", 48500 -> "48.5k");
// otherwise it falls back to plain digits, because no "k" spelling reads back as that figure.
export function formatFigure(n: number, form: FigureForm): string {
  switch (form) {
    case 'comma':
      return grouped(n, ',')
    case 'space':
      return grouped(n, ' ')
    case 'k':
      return n % 100 === 0 ? `${n / 1000}k` : String(n)
    default:
      return String(n)
  }
}
