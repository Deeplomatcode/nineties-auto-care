// Address and click-to-chat builders for the public Service Passport. Messages carry the vehicle's
// make, model, year and MASKED plate only: never the full plate, VIN or any owner detail.

export type LinkVehicle = {
  make?: string | null
  model?: string | null
  year?: number | string | null
  masked_plate?: string | null
}

/** The address a QR code or link opens: the base (origin + path, no hash) then "#/passport/<token>". */
export function passportAddress(base: string, token: string): string {
  const hash = base.indexOf('#')
  const clean = hash === -1 ? base : base.slice(0, hash)
  return `${clean}#/passport/${token}`
}

/** All but the last three characters become "*" (the same rule the database function uses). */
export function maskPlate(plate: string): string {
  const chars = Array.from(plate)
  const keep = Math.min(3, chars.length)
  return '*'.repeat(chars.length - keep) + chars.slice(chars.length - keep).join('')
}

function vehicleText(v: LinkVehicle): string {
  const name = [v.make, v.model, v.year].map((p) => (p === null || p === undefined ? '' : String(p).trim())).filter(Boolean).join(' ')
  const plate = (v.masked_plate ?? '').trim()
  if (name && plate) return `${name} (plate ${plate})`
  if (name) return name
  return plate ? `vehicle with plate ${plate}` : 'vehicle'
}

function waLink(workshopWhatsapp: string | null | undefined, message: string): string | null {
  const digits = (workshopWhatsapp ?? '').replace(/\D/g, '')
  if (!digits) return null
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`
}

export function contactMessage(v: LinkVehicle): string {
  return `Hello, I am looking at the service passport for the ${vehicleText(v)}. I would like to ask about it.`
}

export function reportMessage(v: LinkVehicle, reference?: string | null): string {
  const ref = (reference ?? '').trim()
  return `Hello, I think there is a mistake on the service passport for the ${vehicleText(v)}.${ref ? ` Record ${ref}.` : ''} Please check it.`
}

/** "Contact workshop" link; null when the workshop has no WhatsApp number. */
export function contactLink(workshopWhatsapp: string | null | undefined, v: LinkVehicle): string | null {
  return waLink(workshopWhatsapp, contactMessage(v))
}

/** "Report an error" link; the record reference is added only when one entry was chosen. */
export function reportLink(workshopWhatsapp: string | null | undefined, v: LinkVehicle, reference?: string | null): string | null {
  return waLink(workshopWhatsapp, reportMessage(v, reference))
}
