# Route and population method

## Countries

The coverage list is in `src/data/countries.ts`. It has 195 countries: the 193 UN member states, Palestine and Vatican City.

Each country has exactly one **main** stop in `src/data/catalog.ts`, at its capital or main city. Large countries, or countries that span several time zones, also have optional **regional** stops. Russia, the US, Canada, Brazil, Australia, Indonesia and Kiribati are examples.

## Territories

Separately counted territories are delivered and counted separately from the 195. Each has its own World Bank figure, and that figure is not inside any national figure:

- Hong Kong
- Puerto Rico
- Guam
- American Samoa
- New Caledonia
- French Polynesia
- Greenland
- Faroe Islands

Territories counted inside a national figure are regional stops of that country, so they are not counted twice:

- Réunion, Mayotte and French Guiana are part of France, because the World Bank figure for France includes its overseas departments.
- Somaliland is part of Somalia.

Places that are not visited:

- Antarctic bases
- Western Sahara
- Niue
- St Helena
- Falklands

None of these has a figure from the same source.

## Population

There are three separate figures. They are never mixed.

| Figure | What it is | Source |
|---|---|---|
| national | One per country or territory. Shown in the country summary. | World Bank WDI `SP.POP.TOTL`, reference year 2025 (`npm run fetch-population -- 2025`). The Vatican is the exception: UN WPP 2024 (501), because the World Bank publishes none. |
| local | Island or city population at a stop, only where a sourced figure exists. Otherwise left blank. | `src/data/local-population.json`. Kiritimati is 7,369 and Kanton is 41 (Kiribati 2020 census via citypopulation.de). South Tarawa is 63,439 (2020 census, via Wikipedia). |
| served | How many people Santa delivers to at this stop. | Computed by the planner. |

**Double counting.** A country's stops split its national figure:

- A regional stop with a sourced local figure serves that many people.
- The main stop and the other regional stops share what is left equally.

So the served figures of a country's stops add up exactly to its national figure. The presents total is the sum of the 195 national figures plus the 8 territories: 8,188,814,936.

## Planner

`npm run plan-route -- 2026 2027 2028` writes `src/data/routes/route-<year>.json`. All times in that file are UTC. Settings are in `src/data/route-config.ts`.

- **Times.** Every stop has a 23:10 local target and a window from 22:45 on Dec 24 to 00:00 on Dec 25. Both are worked out from the stop's real IANA zone and that year's December offset.
- **Order.** Stops are grouped by UTC offset, starting with UTC+14 (Kiritimati). Within a group the order is nearest-neighbour and then improved with 2-opt.
- **Timing.**
  - A flight takes the great-circle distance divided by the cruising speed (36,000 km/h). It is rounded to whole seconds.
  - A delivery takes `clamp(20 + 10·sqrt(served/1e6), 20, 150)` seconds.
  - Within a group Santa flies straight on from stop to stop. Between groups he waits for the clock.
- **Dropping stops.** If a group cannot fit its window, optional regional stops are dropped, starting with the one that saves the most time. Each dropped stop is then retried. Any remaining misses are reported with their local times and reasons.

`npm test` checks:

- coverage
- order
- flight durations
- delivery windows
- population sums
- determinism (the committed file must equal a fresh planner run)
