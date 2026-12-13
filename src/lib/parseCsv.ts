// A small, dependency-free CSV parser for the import flow (Requirement 9.2: parsing happens
// entirely in the browser, so no library with its own network/DOM assumptions is needed for
// a format this simple). Handles the two real-world shapes a workshop's own spreadsheet export
// is likely to produce: a UTF-8 byte-order mark (Excel on Windows adds one to every "CSV UTF-8"
// export) and a semicolon delimiter (Excel in most non-US locales, including Nigeria's own
// regional settings, uses ';' as the list separator and exports CSVs delimited the same way).
//
// Quoted fields (RFC 4180 "..." with "" as an escaped quote) are supported, since a quoted comma
// or semicolon inside a field (e.g. a notes column) must not be read as a delimiter.

const BOM = '\uFEFF'

/** Strips a leading UTF-8 BOM, if present. */
export function stripBom(text: string): string {
  return text.startsWith(BOM) ? text.slice(1) : text
}

/** Detects the delimiter: ';' if the header line has more semicolons than commas, else ','. */
export function detectDelimiter(headerLine: string): ',' | ';' {
  const commas = (headerLine.match(/,/g) ?? []).length
  const semicolons = (headerLine.match(/;/g) ?? []).length
  return semicolons > commas ? ';' : ','
}

function parseLine(line: string, delimiter: string): string[] {
  const fields: string[] = []
  let current = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        current += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === delimiter) {
      fields.push(current)
      current = ''
    } else {
      current += ch
    }
  }
  fields.push(current)
  return fields
}

export interface ParsedCsv {
  header: string[]
  rows: string[][]
}

/**
 * Splits raw CSV text into a header row and data rows, handling a leading BOM and auto-detecting
 * comma vs. semicolon delimiting from the header line. Blank lines (common as a trailing newline,
 * or stray blank rows left by a spreadsheet export) are skipped entirely, not read as empty rows.
 */
export function parseCsv(text: string): ParsedCsv {
  const stripped = stripBom(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const lines = stripped.split('\n').filter((l) => l.trim() !== '')
  if (lines.length === 0) return { header: [], rows: [] }
  const delimiter = detectDelimiter(lines[0])
  const header = parseLine(lines[0], delimiter).map((h) => h.trim())
  const rows = lines.slice(1).map((l) => parseLine(l, delimiter))
  return { header, rows }
}

/** Maps each data row to an object keyed by the (trimmed) header names, for validateRow to read by column name. */
export function rowsToRecords(parsed: ParsedCsv): Record<string, string>[] {
  return parsed.rows.map((row) => {
    const record: Record<string, string> = {}
    parsed.header.forEach((h, i) => {
      record[h] = (row[i] ?? '').trim()
    })
    return record
  })
}
