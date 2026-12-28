// Body type choice for the vehicle form (service-passport task 14, Requirement 9.7). Staff roles only:
// a mechanic does not see it. The value is one of the four database values, or '' for "Not set".
import { isPassportStaff, type PanelRole } from './PassportPanel'

export type BodyType = '' | 'saloon' | 'suv' | 'pickup' | 'hatchback'

export const BODY_TYPE_LABEL = 'Body type'
export const BODY_TYPE_OPTIONS: ReadonlyArray<{ value: BodyType; label: string }> = [
  { value: '', label: 'Not set' },
  { value: 'saloon', label: 'Saloon' },
  { value: 'suv', label: 'SUV' },
  { value: 'pickup', label: 'Pickup' },
  { value: 'hatchback', label: 'Hatchback' },
]

/** Turns a stored value (possibly null or unknown) into a value the select can show. */
export function toBodyType(value: string | null | undefined): BodyType {
  return BODY_TYPE_OPTIONS.some((o) => o.value === value) ? (value as BodyType) : ''
}

export interface BodyTypeSelectProps {
  role: PanelRole
  value: BodyType
  onChange?: (value: BodyType) => void
  id?: string
  disabled?: boolean
}

export function BodyTypeSelect({ role, value, onChange, id = 'vehicle-body-type', disabled }: BodyTypeSelectProps) {
  if (!isPassportStaff(role)) return null
  return (
    <div className="auth-field">
      <label htmlFor={id}>{BODY_TYPE_LABEL}</label>
      <select
        id={id}
        name="bodyType"
        className="auth-select pp-select"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange?.(toBodyType(e.target.value))}
      >
        {BODY_TYPE_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </div>
  )
}

export default BodyTypeSelect
