# Mileage prediction test

This is an offline test of how well the app predicts the day a car reaches its due mileage. It uses
invented cars only. It does not touch the database or the network. Run it again with `npx tsx scripts/eval-mileage.ts` (add `--seed 7` for a different fleet).
It is not part of `npm test`.

## What was tested

A fleet of 40 fictional cars, 10 in each of four groups, each followed for 12 months with a known
true odometer for every day:

- **Steady drivers.** The same habit all year.
- **Changing habits.** Five cars start driving about half as far part-way through the year, and five
  start driving about 1.6 to 2 times as far.
- **Low mileage.** Cars that are mostly parked, 6 to 15 km a day.
- **Gap in readings.** Five cars have no readings for 5 months in the middle of the year. Five have
  no reading for the last 6 months. In six of these ten cars the driving habit changed during the gap.

Every car has one reading about each month (except in its gap). Each day's distance wobbles by up
to 40% either side of the car's habit, so no car is perfectly regular. At the end of the 12 months,
each car has 2,000 km left until its next service. The test asks each method for the day the car
reaches that mileage, then compares it with the day it really does.

Three methods were compared (the third, "mixed", was added later and is now what the app does, see "What we changed"):

1. **Ours (current).** The app's own function: the car's km per day is its first reading to its
   latest reading (`resolveKmPerDayTier` in `src/lib/kmPerDayTiers.ts`), then the app's own
   `estimatedCurrentMileage` and `effectiveDaysToDue` give the days left. The functions are
   imported from `src`, not copied.
2. **Recent readings.** The same functions, but the km per day comes from only the car's last 3
   readings. If the last 3 readings are less than 14 days apart, it falls back to ours.

3. **Mixed.** Ours, except when the car's habit has really changed. The last 3 readings are used
   only when they span at least 14 days, all fall within the last 120 days, and their rate differs
   from the long-history rate by more than a set share. Otherwise the long-history rate stays.
   Voided readings are ignored.

Only the mileage figure was tested. The test leaves out the date-based due date, because the app
uses whichever comes first and this test is about the mileage side.

## Results (one fleet of 40 cars)

| | Ours (current) | Recent readings |
|---|---|---|
| Average error | 21.3 days | 12.8 days |
| Typical (median) error | 3 days | 3 days |
| Cars reminded after the true due day | 14 of 40 | 14 of 40 |
| Cars reminded more than 7 days after the true due day | 7 of 40 | 4 of 40 |

"Reminded too late" means the predicted due day comes after the day the car really reaches the due
mileage. Many of the 14 are late by one to three days, which matters little. The row for more than
7 days late is the one that counts.

By group, average error in days (ours / recent readings), and cars more than 7 days late:

| Group | Average error | More than 7 days late |
|---|---|---|
| Steady drivers | 2.0 / 2.3 | 1 / 1 |
| Changing habits | 33.4 / 2.4 | 5 / 0 |
| Low mileage | 2.3 / 5.6 | 0 / 1 |
| Gap in readings | 47.6 / 40.8 | 1 / 2 |

## Where ours loses

- **Drivers whose habits change.** This is the clear loss. Our method averages the whole history, so
  after a change it keeps believing the old habit. The 5 cars that started driving more were
  predicted 10 to 21 days too late, which is a missed reminder. The 5 cars that started driving less
  were predicted 21 to 97 days too early, which is a reminder that comes far too soon. Using only the
  last 3 readings brought the error for this group from 33.4 days to 2.4 days.
- **Cars with a long gap and a change of habit.** When there is no reading for 6 months and the
  habit changed in that time, neither method can know. Both were off by 100 to 155 days on those
  cars, in both directions (#36 to #38 in the script output). A new reading is the only fix.

## Where ours wins

- **Low-mileage cars.** Ours averaged 2.3 days of error and recent readings averaged 5.6. A car that
  drives 10 km a day adds only a few hundred km between readings, so the short window is a small
  sample and the day-to-day wobble moves the answer more. The longer history is steadier.
- **Steady drivers.** About equal (2.0 against 2.3 days).

## Is one fleet enough?

One fleet of 40 can be lucky or unlucky, so the same test was repeated on 200 other randomly built
fleets of 40 cars. The pattern held. Average error across all cars was 19.3 days for ours against
8.6 days for recent readings. Ours was better on steady drivers (1.7 against 2.1 days) and on
low-mileage cars (3.5 against 5.7 days). Recent readings were much better on changing habits (29.2
against 2.4 days) and on gaps (42.8 against 24.1 days). Cars reminded after the true due day, per
fleet of 40: 14.8 for ours and 13.1 for recent readings.

## What this test does not show

- The cars, habits and readings are invented to be plausible. The test cannot say how often real
  drivers change habit. The size of the gain from recent readings depends on that.
- Readings are exact here. Real readings can be mis-typed or estimated by the customer.
- Every car has about one reading a month. A workshop that takes readings only at service visits
  has far fewer readings, and "the last 3 readings" would then reach back much further.
- It compares two methods only. Other methods, such as weighting recent readings more heavily, were
  not tried.

## What we changed

Before: the app used one rate for every car, the whole history from first reading to latest. That
rate is steady, but it keeps believing an old habit after a driver changes.

Now: the app still uses the whole history. It switches to the rate from the last 3 readings only when
those readings really show a new habit. That means the last 3 readings are at least 14 days apart,
all within the last 120 days, and their rate differs from the long-history rate by more than 20%.
Voided readings never count. A car with fewer than 3 readings, or with no recent readings, behaves
exactly as before. The rule is one function, `mixedTier1Rate` in `src/lib/kmPerDayTiers.ts`. The
nightly job calls it through `resolveKmPerDayTier` and stores the result in `vehicles.km_per_day`,
which the app and the API read. No SQL works out this rate, so no migration was needed. The nightly
job's bundled copy is rebuilt and redeployed only when you decide to deploy.

The 20% was chosen by trying 20%, 30% and 40% on the 200 other fleets. Average error in days
(average of each fleet's mean error):

| Group | Before | Recent readings | Mixed 20% | Mixed 30% | Mixed 40% |
|---|---|---|---|---|---|
| All cars | 19.3 | 8.6 | **11.4** | 12.4 | 15.0 |
| Steady drivers | 1.7 | 2.1 | 1.7 | 1.7 | 1.7 |
| Changing habits | 29.2 | 2.4 | 2.4 | 3.1 | 11.8 |
| Low mileage | 3.5 | 5.7 | 3.5 | 3.5 | 3.5 |
| Gap in readings | 42.8 | 24.1 | 38.2 | 41.2 | 42.8 |

All three thresholds are as good as before on steady and low-mileage cars. 20% has the lowest average
error, so it was chosen. On the first fleet of 40 cars the average error went from 21.3 to 13.3 days,
and cars more than 7 days late went from 7 to 3.

What mixed gives up compared with using recent readings everywhere:
- **Gaps in readings.** Recent readings alone averaged 24.1 days of error on the 200 fleets, mixed
  38.2. When a car has no recent readings, mixed keeps the long-history rate on purpose. Overall
  that is 11.4 days for mixed against 8.6 for recent readings.
- **Cars with a gap and a changed habit.** Still 100 to 155 days off, as before. A new reading is
  the only fix.
- **Small changes.** A habit shift smaller than 20% is not picked up.

In return, mixed does not hurt low-mileage cars (3.5 days, the same as before, against 5.7 for
recent readings alone).
