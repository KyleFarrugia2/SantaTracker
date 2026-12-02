import raw from './population.raw.json';
import local from './local-population.json';

/**
 * Population data. Three separate figures, never mixed:
 *
 *  national  – one figure per country (and per separately-counted territory), from a single
 *              dated source: World Bank WDI SP.POP.TOTL, reference year 2025
 *              (`npm run fetch-population` rebuilds population.raw.json). The Vatican, which
 *              the World Bank does not publish, comes from UN WPP 2024 (see its `source`).
 *              The world total is the sum of these, so every country is counted once.
 *  local     – the island / city population at a stop, only where a sourced figure exists
 *              (local-population.json). Blank otherwise. Display only.
 *  served    – the share of the national figure Santa delivers to at a stop (computed by the
 *              planner): a country's stops split its national figure, so the served values of
 *              all its stops add up exactly to the national figure (no double counting).
 */
export interface PopulationFigure {
  name: string;
  iso3: string;
  population: number;
  year: number;
  source: string;
  url: string;
}

export interface LocalFigure {
  population: number;
  year: number;
  area: string;
  source: string;
  url: string;
}

export const POPULATION_REF_YEAR: number = raw.refYear;
export const NATIONAL: ReadonlyMap<string, PopulationFigure> = new Map(
  (raw.countries as PopulationFigure[]).map((c) => [c.name, c]),
);
export const TERRITORIES: ReadonlyMap<string, PopulationFigure> = new Map(
  (raw.territories as PopulationFigure[]).map((c) => [c.name, c]),
);
export const LOCAL: ReadonlyMap<string, LocalFigure> = new Map(
  Object.entries(local).filter(([k]) => !k.startsWith('_')) as [string, LocalFigure][],
);

/** Sum of every national figure plus separately-counted territories: the presents total. */
export const WORLD_TOTAL: number = [...NATIONAL.values(), ...TERRITORIES.values()].reduce((a, c) => a + c.population, 0);
