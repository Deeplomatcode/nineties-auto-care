// Vehicle details with labels, next to the decorative car drawing (service-passport task 12).
import type { PassportView } from '../../lib/passportModel'
import CarDrawing from './CarDrawing'
export default function VehicleSpec({ vehicle, drawing }: { vehicle: PassportView['vehicle']; drawing: PassportView['drawing'] }) {
  const rows: [string, string][] = [
    ['Make', vehicle.make], ['Model', vehicle.model], ['Year', vehicle.year], ['Fuel', vehicle.fuel], ['Plate', vehicle.plate],
  ]
  return (
    <section className="passport-vehicle" aria-labelledby="passport-vehicle-title">
      <h2 id="passport-vehicle-title" className="passport-h2">Vehicle details</h2>
      <div className="passport-vehicle__drawing"><CarDrawing bodyType={drawing} /></div>
      <dl className="passport-spec">
        {rows.map(([label, value]) => (
          <div key={label} className="passport-spec__row">
            <dt className="passport-spec__label">{label}</dt>
            <dd className="passport-spec__value">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
