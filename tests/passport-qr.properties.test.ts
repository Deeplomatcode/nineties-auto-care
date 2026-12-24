// Service-passport task 10.1: Property 15 (QR path matches the package matrix) plus a fixed example.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { encode } from 'uqr'
import { qrMatrix, qrPath, QR_ECC } from '../src/lib/qr.ts'

const NUM_RUNS = Math.max(100, Number(process.env.PBT_NUM_RUNS ?? 100))

const addressArb = fc
  .tuple(
    fc.constantFrom('https://host.example', 'https://preview.nineties.example', 'http://localhost:5173'),
    fc.stringMatching(/^[0-9a-f]{32}$/),
  )
  .map(([host, token]) => `${host}/#/passport/${token}`)

/** Parse "M x y h w v 1 h -w z" commands back into a grid of size x size. */
function parsePath(path: string, size: number): boolean[][] {
  assert.match(path, /^(M\d+ \d+h\d+v1h-\d+z)*$/, 'path holds only path commands and numbers')
  const grid = Array.from({ length: size }, () => Array<boolean>(size).fill(false))
  for (const m of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-(\d+)z/g)) {
    const [x, y, w, w2] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])]
    assert.equal(w, w2)
    for (let i = 0; i < w; i++) {
      assert.equal(grid[y][x + i], false, 'no module drawn twice')
      grid[y][x + i] = true
    }
  }
  return grid
}

test('Feature: service-passport, Property 15: QR path matches the package matrix', () => {
  fc.assert(
    fc.property(addressArb, (address) => {
      const matrix = qrMatrix(address)
      assert.deepEqual(matrix, encode(address, { ecc: QR_ECC, border: 0 }).data)
      const quiet = 4
      const { path, size } = qrPath(matrix, quiet)
      assert.equal(size, matrix.length + 2 * quiet)
      const grid = parsePath(path, size)
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const inside = x >= quiet && x < size - quiet && y >= quiet && y < size - quiet
          if (!inside) assert.equal(grid[y][x], false, 'margin has no dark module')
          else assert.equal(grid[y][x], matrix[y - quiet][x - quiet])
        }
      }
    }),
    { numRuns: NUM_RUNS },
  )
})

test('Property 15 fixed example: known address gives a stable matrix size and dark-module count', () => {
  const address = 'https://host.example/#/passport/0123456789abcdef0123456789abcdef'
  const matrix = qrMatrix(address)
  const { path, size } = qrPath(matrix)
  const dark = matrix.flat().filter(Boolean).length
  assert.equal(matrix.length, EXPECTED_SIZE)
  assert.equal(size, EXPECTED_SIZE + 8)
  assert.equal(dark, EXPECTED_DARK)
  assert.equal(parsePath(path, size).flat().filter(Boolean).length, EXPECTED_DARK)
})

const EXPECTED_SIZE = 37 // QR version 5 (17 + 4 * 5)
const EXPECTED_DARK = 684
