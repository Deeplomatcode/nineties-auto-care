// QR wrapper (service-passport task 10). Pure functions, no DOM.
// Nothing from the package is ever injected as HTML: we take only the boolean matrix and build our own path.
import { encode } from 'uqr'

/** Fixed error-correction level: 'M' recovers up to 15% damage, a good fit for printed stickers. */
export const QR_ECC = 'M' as const

/** The module matrix for the text. `true` is a dark module. No border: qrPath adds the quiet zone. */
export function qrMatrix(text: string): boolean[][] {
  return encode(text, { ecc: QR_ECC, border: 0, boostEcc: false }).data
}

/**
 * One SVG path for all dark modules. Horizontal runs are merged into single rectangles
 * ("M x y h w v 1 h -w z"). `size` is the view-box side: matrix size + 2 * quiet.
 */
export function qrPath(matrix: boolean[][], quiet = 4): { path: string; size: number } {
  const n = matrix.length
  const parts: string[] = []
  for (let y = 0; y < n; y++) {
    let x = 0
    while (x < n) {
      if (!matrix[y][x]) {
        x++
        continue
      }
      let end = x
      while (end < n && matrix[y][end]) end++
      const w = end - x
      parts.push(`M${x + quiet} ${y + quiet}h${w}v1h-${w}z`)
      x = end
    }
  }
  return { path: parts.join(''), size: n + 2 * quiet }
}
