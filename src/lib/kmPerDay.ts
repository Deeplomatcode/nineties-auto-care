// Decision D23 (owner's project decision log, approved 11 Dec): default km/day estimates by
// vehicle use, the third and last tier of the mileage-estimate fallback chain for a vehicle with
// no readings yet (vehicles.km_per_day_source = 'default'):
//   1. own_history        — the vehicle's own odometer readings (not built yet; Spec 3).
//   2. workshop_average    — the workshop's own average for vehicles of the same vehicle_use,
//                           once 5+ such vehicles have history (not built yet; Spec 3).
//   3. default (this table) — a per-vehicle-use constant, used only when neither of the above
//                           applies yet.
// This file only holds the constants. Spec 3's reminder engine is the one that reads them to
// compute km_per_day; nothing in this spec computes or writes that column.

/** Spec 1's `vehicles.vehicle_use` check constraint accepts exactly these four values (design.md). */
export type VehicleUse = 'private' | 'ride_hailing' | 'commercial' | 'fleet'

/**
 * D23's three named groups, mapped onto all four `vehicles.vehicle_use` database values:
 * - "private" -> private
 * - "commercial / ride-hailing" -> commercial, ride_hailing
 * - "company / fleet" -> fleet
 * Confirmed with the user: this mapping covers every vehicle_use value exactly once.
 */
export const DEFAULT_KM_PER_DAY_BY_VEHICLE_USE: Readonly<Record<VehicleUse, number>> = {
  private: 12,
  ride_hailing: 30,
  commercial: 30,
  fleet: 90,
}

function isVehicleUse(v: string): v is VehicleUse {
  return v in DEFAULT_KM_PER_DAY_BY_VEHICLE_USE
}

/** The D23 default for a vehicle_use, or null for an unrecognised value (should not happen: the
 * database's own check constraint already restricts vehicle_use to these four values). */
export function defaultKmPerDay(vehicleUse: string | null | undefined): number | null {
  if (!vehicleUse || !isVehicleUse(vehicleUse)) return null
  return DEFAULT_KM_PER_DAY_BY_VEHICLE_USE[vehicleUse]
}
