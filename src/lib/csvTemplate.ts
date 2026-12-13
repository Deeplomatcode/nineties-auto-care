// The CSV_Template's columns (Requirement 9.1), in the exact order docs/product-spec.md section 7
// names them. Both the downloadable template and the Row_Validator read column names from this
// single list, so the two can never drift apart.
export const CSV_COLUMNS = [
  'customer name',
  'phone',
  'whatsapp',
  'email',
  'plate',
  'VIN',
  'make',
  'model',
  'year',
  'vehicle use',
  'last service date',
  'last service mileage',
  'service type',
  'interval days',
  'interval km',
  'consent',
] as const

export type CsvColumn = (typeof CSV_COLUMNS)[number]

/** One placeholder example row, in the same column order, showing the expected format per
 * column — not real-looking data (Checkpoint G plan). */
export const CSV_EXAMPLE_ROW: readonly string[] = [
  'Example Customer',
  '0800 000 0000',
  '',
  '',
  'DEM 000 AA',
  '',
  'Demo',
  'Saloon',
  '2015',
  'private',
  '01/02/2024',
  '45000',
  'General service',
  '90',
  '3000',
  'Y',
]

/** The note shown on the template header row and the import screen, next to the consent column
 * (Checkpoint G plan): consent must reflect a real decision, not a default assumption. */
export const CONSENT_COLUMN_NOTE = 'Only put Y if the customer actually agreed to reminders.'

function csvField(value: string): string {
  return /[",;\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

/** Builds the downloadable template's CSV text: header row, then one placeholder example row. */
export function buildCsvTemplate(): string {
  const header = CSV_COLUMNS.map(csvField).join(',')
  const example = CSV_EXAMPLE_ROW.map(csvField).join(',')
  return `${header}\n${example}\n`
}
