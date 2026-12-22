// Removes phone-like digit runs from a customer reply before it goes anywhere else.
//
// Rule (design.md, "Masking rule"):
// - A run is made of digit groups. Hyphens, dots and brackets always join two groups.
//   A single space joins two groups only when each has 4 or fewer digits, except that a run starting
//   with "+" or "0" is joined by a single space to the next group whatever its length. A comma never joins.
// - A run is phone-like when it holds 10 or more digits, or it starts with "+" or "0"
//   and holds at least 7 digits.

export const PLACEHOLDER = '[number removed]'

const GROUP = /\d+/y
// Hyphens, dots and brackets, with a single optional space on each side (dots take no spaces,
// so "148000. 0801..." at a sentence end is not joined).
const JOINER = /(?: ?[-()[\]]+ ?|[.]+)(?=\d)/y

function isPhoneLike(digits: number, startsWithPlus: boolean, firstDigit: string): boolean {
  if (digits >= 10) return true
  return (startsWithPlus || firstDigit === '0') && digits >= 7
}

export function maskPhoneLike(text: string): string {
  let out = ''
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch < '0' || ch > '9') {
      out += ch
      i += 1
      continue
    }

    // A run starts here.
    const plus = out.endsWith('+')
    GROUP.lastIndex = i
    let m = GROUP.exec(text) as RegExpExecArray
    let end = i + m[0].length
    let digits = m[0].length
    let lastGroupLen = m[0].length
    // A run that starts with "+" or "0" is joined by a single space to the next group, whatever its length.
    const leadsPhone = plus || text[i] === '0'

    for (;;) {
      JOINER.lastIndex = end
      const j = JOINER.exec(text)
      let next = -1
      if (j) {
        next = end + j[0].length
      } else if (text[end] === ' ' && (leadsPhone || lastGroupLen <= 4)) {
        GROUP.lastIndex = end + 1
        const g = GROUP.exec(text)
        if (g && (leadsPhone || g[0].length <= 4)) next = end + 1
      }
      if (next < 0) break
      GROUP.lastIndex = next
      m = GROUP.exec(text) as RegExpExecArray
      end = next + m[0].length
      digits += m[0].length
      lastGroupLen = m[0].length
    }

    if (isPhoneLike(digits, plus, text[i])) {
      if (plus) out = out.slice(0, -1)
      out += PLACEHOLDER
    } else {
      out += text.slice(i, end)
    }
    i = end
  }
  return out
}
