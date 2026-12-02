# Route and population method

## Countries

The coverage list is in `src/data/countries.ts`. It has 195 countries: the 193 UN member states, Palestine and Vatican City.

Each country has exactly one **main** stop in `src/data/catalog.ts`, at its capital or main city. Many countries also have **regional** stops: big cities, islands and regions such as Sicily and Sardinia (Italy), Corsica, Guadeloupe and Martinique (France), Mallorca and the Canary Islands (Spain), Madeira and the Azores (Portugal), Crete (Greece), Shetland (UK), Okinawa (Japan) and Hainan (China). Large or multi-zone countries have many: Russia, the US, Canada, Brazil, Australia, Indonesia and Kiribati.

The 2026 route has 499 stops and drops none of them.

## Territories

Separately counted territories are delivered and counted separately from the 195. Each has its own population figure, and that figure is not inside any national figure. There are 36:

- From the World Bank: Hong Kong, Macao, Puerto Rico, Guam, Northern Mariana Islands, American Samoa, US Virgin Islands, New Caledonia, French Polynesia, Saint Martin, Greenland, Faroe Islands, Aruba, Curaçao, Sint Maarten, Bermuda, British Virgin Islands, Cayman Islands, Turks and Caicos Islands, Channel Islands, Isle of Man, Gibraltar, Kosovo.
- From UN WPP 2024 (the World Bank publishes no figure): Taiwan, Western Sahara, Falkland Islands, Saint Helena, Niue, Cook Islands, Tokelau, Anguilla, Montserrat, Wallis and Futuna, Saint Pierre and Miquelon, Saint Barthélemy, Caribbean Netherlands.

Taiwan (Taipei, Kaohsiung) and the Channel Islands (Jersey, Guernsey) have two stops each, which share the territory's figure.

Territories counted inside a national figure are regional stops of that country, so they are not counted twice:

- Réunion, Mayotte, French Guiana, Guadeloupe and Martinique are part of France, because the World Bank figure for France includes its overseas departments.
- Christmas Island, the Cocos (Keeling) Islands and Norfolk Island are part of Australia.
- Somaliland is part of Somalia.

Places that are not visited, because neither source has a figure for them:

- Antarctic bases
- Pitcairn Islands

## Population

There are three separate figures. They are never mixed.

| Figure | What it is | Source |
|---|---|---|
| national | One per country or territory. Shown in the country summary. | World Bank WDI `SP.POP.TOTL`, reference year 2025 (`npm run fetch-population -- 2025`). The Vatican and the 13 territories listed above are the exception: UN WPP 2024, from `src/data/population-supplement.json`, because the World Bank publishes none. |
| local | Island or city population at a stop, only where a sourced figure exists. Otherwise left blank. | `src/data/local-population.json`. Kiritimati is 7,369 and Kanton is 41 (Kiribati 2020 census via citypopulation.de). South Tarawa is 63,439 (2020 census, via Wikipedia). |
| served | How many people Santa delivers to at this stop. | Computed by the planner. |

**Double counting.** A country's stops split its national figure:

- A regional stop with a sourced local figure serves that many people.
- The main stop and the other regional stops share what is left equally.

Territories with several stops split their figure the same way. So the served figures of a country's or territory's stops add up exactly to its figure. The presents total is the sum of the 195 national figures plus the 36 territories: 8,215,897,315.

## Planner

`npm run plan-route -- 2026 2027 2028` writes `src/data/routes/route-<year>.json`. All times in that file are UTC. Settings are in `src/data/route-config.ts`.

- **Times.** Every stop has a 23:10 local target (the planner's starting point) and a window from 22:45 on Dec 24 to 00:00 on Dec 25. Both are worked out from the stop's real IANA zone and that year's December offset.
- **Order.** Stops are grouped by UTC offset, starting with UTC+14 (Kiritimati). Within a group the order is nearest-neighbour and then improved with 2-opt.
- **Timing.**
  - A flight takes at least the great-circle distance divided by the cruising speed (60,000 km/h, the top speed). Times are whole seconds.
  - A delivery takes `clamp(10 + 6·sqrt(served/1e6), 10, 90)` seconds.
  - **Pacing.** Packing every time zone around 23:10 at full speed made Santa dash through a time zone and then sit still for up to an hour (55% of the night parked). So after planning, arrivals are spread through each stop's window in proportion to the distance flown and the delivering done, and every flight starts the moment the previous delivery ends. Santa never waits and never flies faster than cruising speed; flights are slower where there is time to spare. The cost: fewer stops land exactly at 23:10 (about a third within ±10 min, over 80% within ±30 min), but all are inside the window.
- **Dropping stops.** If a group cannot fit its window, optional regional stops are dropped, starting with the one that saves the most time. Each dropped stop is then retried. Any remaining misses are reported with their local times and reasons. With the current settings nothing is dropped and nothing misses, and a test keeps it that way.

`npm test` checks:

- coverage
- order
- flight durations
- delivery windows
- population sums
- determinism (the committed file must equal a fresh planner run)
