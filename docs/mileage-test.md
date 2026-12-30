# Mileage prediction test

This is an offline test of how well the app predicts the day a car reaches its due mileage. It uses
invented cars only. It does not touch the database or the network, and it changes no prediction
code. Run it again with `npx tsx scripts/eval-mileage.ts` (add `--seed 7` for a different fleet).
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

Two methods were compared:

1. **Ours (current).** The app's own function: the car's km per day is its first reading to its
   latest reading (`resolveKmPerDayTier` in `src/lib/kmPerDayTiers.ts`), then the app's own
   `estimatedCurrentMileage` and `effectiveDaysToDue` give the days left. The functions are
   imported from `src`, not copied.
2. **Recent readings.** The same functions, but the km per day comes from only the car's last 3
   readings. If the last 3 readings are less than 14 days apart, it falls back to ours.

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

## Decision for the owner

No prediction code was changed. Switching to recent readings would improve changing habits and
gaps, and would cost a little accuracy on low-mileage cars. A mixed rule is also possible (for
example, recent readings only for cars that have enough readings in the last few months). The choice
is yours.
