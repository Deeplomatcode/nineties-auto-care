// Upper-cases and keeps only A-Z and 0-9, so the result always matches ^[A-Z0-9]*$.
export function normalisePlate(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '')
}
