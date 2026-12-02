/**
 * Rebuilds src/data/population.raw.json from one dated source:
 *   World Bank, World Development Indicators, SP.POP.TOTL ("Population, total"),
 *   reference year REF_YEAR (mid-year estimates).
 * Every national figure records its source, indicator, reference year and URL.
 * Countries the World Bank does not publish are filled from src/data/population-supplement.json,
 * which carries its own source and year per entry.
 *
 * Usage: node scripts/fetch-population.mjs [refYear]   (default 2025)
 */
import { readFileSync, writeFileSync } from 'node:fs';

const REF_YEAR = Number(process.argv[2] ?? 2025);
const API = `https://api.worldbank.org/v2/country/all/indicator/SP.POP.TOTL?date=${REF_YEAR}&format=json&per_page=400`;

/** Our 195 country names -> ISO 3166-1 alpha-3 (the World Bank keys countries by ISO3). */
export const ISO3 = {
  Afghanistan: 'AFG', Albania: 'ALB', Algeria: 'DZA', Andorra: 'AND', Angola: 'AGO', 'Antigua and Barbuda': 'ATG',
  Argentina: 'ARG', Armenia: 'ARM', Australia: 'AUS', Austria: 'AUT', Azerbaijan: 'AZE', Bahamas: 'BHS', Bahrain: 'BHR',
  Bangladesh: 'BGD', Barbados: 'BRB', Belarus: 'BLR', Belgium: 'BEL', Belize: 'BLZ', Benin: 'BEN', Bhutan: 'BTN',
  Bolivia: 'BOL', 'Bosnia and Herzegovina': 'BIH', Botswana: 'BWA', Brazil: 'BRA', Brunei: 'BRN', Bulgaria: 'BGR',
  'Burkina Faso': 'BFA', Burundi: 'BDI', 'Cabo Verde': 'CPV', Cambodia: 'KHM', Cameroon: 'CMR', Canada: 'CAN',
  'Central African Republic': 'CAF', Chad: 'TCD', Chile: 'CHL', China: 'CHN', Colombia: 'COL', Comoros: 'COM',
  'Republic of the Congo': 'COG', 'Costa Rica': 'CRI', "Côte d'Ivoire": 'CIV', Croatia: 'HRV', Cuba: 'CUB', Cyprus: 'CYP',
  Czechia: 'CZE', 'DR Congo': 'COD', Denmark: 'DNK', Djibouti: 'DJI', Dominica: 'DMA', 'Dominican Republic': 'DOM',
  Ecuador: 'ECU', Egypt: 'EGY', 'El Salvador': 'SLV', 'Equatorial Guinea': 'GNQ', Eritrea: 'ERI', Estonia: 'EST',
  Eswatini: 'SWZ', Ethiopia: 'ETH', Fiji: 'FJI', Finland: 'FIN', France: 'FRA', Gabon: 'GAB', Gambia: 'GMB',
  Georgia: 'GEO', Germany: 'DEU', Ghana: 'GHA', Greece: 'GRC', Grenada: 'GRD', Guatemala: 'GTM', Guinea: 'GIN',
  'Guinea-Bissau': 'GNB', Guyana: 'GUY', Haiti: 'HTI', Honduras: 'HND', Hungary: 'HUN', Iceland: 'ISL', India: 'IND',
  Indonesia: 'IDN', Iran: 'IRN', Iraq: 'IRQ', Ireland: 'IRL', Israel: 'ISR', Italy: 'ITA', Jamaica: 'JAM', Japan: 'JPN',
  Jordan: 'JOR', Kazakhstan: 'KAZ', Kenya: 'KEN', Kiribati: 'KIR', Kuwait: 'KWT', Kyrgyzstan: 'KGZ', Laos: 'LAO',
  Latvia: 'LVA', Lebanon: 'LBN', Lesotho: 'LSO', Liberia: 'LBR', Libya: 'LBY', Liechtenstein: 'LIE', Lithuania: 'LTU',
  Luxembourg: 'LUX', Madagascar: 'MDG', Malawi: 'MWI', Malaysia: 'MYS', Maldives: 'MDV', Mali: 'MLI', Malta: 'MLT',
  'Marshall Islands': 'MHL', Mauritania: 'MRT', Mauritius: 'MUS', Mexico: 'MEX', Micronesia: 'FSM', Moldova: 'MDA',
  Monaco: 'MCO', Mongolia: 'MNG', Montenegro: 'MNE', Morocco: 'MAR', Mozambique: 'MOZ', Myanmar: 'MMR', Namibia: 'NAM',
  Nauru: 'NRU', Nepal: 'NPL', Netherlands: 'NLD', 'New Zealand': 'NZL', Nicaragua: 'NIC', Niger: 'NER', Nigeria: 'NGA',
  'North Korea': 'PRK', 'North Macedonia': 'MKD', Norway: 'NOR', Oman: 'OMN', Pakistan: 'PAK', Palau: 'PLW',
  Panama: 'PAN', 'Papua New Guinea': 'PNG', Paraguay: 'PRY', Peru: 'PER', Philippines: 'PHL', Poland: 'POL',
  Portugal: 'PRT', Qatar: 'QAT', Romania: 'ROU', Russia: 'RUS', Rwanda: 'RWA', 'Saint Kitts and Nevis': 'KNA',
  'Saint Lucia': 'LCA', 'Saint Vincent and the Grenadines': 'VCT', Samoa: 'WSM', 'San Marino': 'SMR',
  'São Tomé and Príncipe': 'STP', 'Saudi Arabia': 'SAU', Senegal: 'SEN', Serbia: 'SRB', Seychelles: 'SYC',
  'Sierra Leone': 'SLE', Singapore: 'SGP', Slovakia: 'SVK', Slovenia: 'SVN', 'Solomon Islands': 'SLB', Somalia: 'SOM',
  'South Africa': 'ZAF', 'South Korea': 'KOR', 'South Sudan': 'SSD', Spain: 'ESP', 'Sri Lanka': 'LKA', Sudan: 'SDN',
  Suriname: 'SUR', Sweden: 'SWE', Switzerland: 'CHE', Syria: 'SYR', Tajikistan: 'TJK', Tanzania: 'TZA', Thailand: 'THA',
  'Timor-Leste': 'TLS', Togo: 'TGO', Tonga: 'TON', 'Trinidad and Tobago': 'TTO', Tunisia: 'TUN', Türkiye: 'TUR',
  Turkmenistan: 'TKM', Tuvalu: 'TUV', Uganda: 'UGA', Ukraine: 'UKR', 'United Arab Emirates': 'ARE',
  'United Kingdom': 'GBR', 'United States': 'USA', Uruguay: 'URY', Uzbekistan: 'UZB', Vanuatu: 'VUT', Venezuela: 'VEN',
  Vietnam: 'VNM', Yemen: 'YEM', Zambia: 'ZMB', Zimbabwe: 'ZWE', Palestine: 'PSE', 'Vatican City': 'VAT',
};

/** Territories with their own World Bank figure, which is not part of any of the 195 national figures. */
export const TERRITORY_ISO3 = {
  'Hong Kong': 'HKG', 'Puerto Rico': 'PRI', Guam: 'GUM', 'American Samoa': 'ASM', 'New Caledonia': 'NCL',
  'French Polynesia': 'PYF', Greenland: 'GRL', 'Faroe Islands': 'FRO',
  // Further territories with their own World Bank figure (not inside any national figure).
  Aruba: 'ABW', Bermuda: 'BMU', 'British Virgin Islands': 'VGB', 'Cayman Islands': 'CYM', 'Channel Islands': 'CHI',
  Curaçao: 'CUW', Gibraltar: 'GIB', 'Isle of Man': 'IMN', Kosovo: 'XKX', Macao: 'MAC', 'Northern Mariana Islands': 'MNP',
  'Sint Maarten': 'SXM', 'Saint Martin': 'MAF', 'Turks and Caicos Islands': 'TCA', 'US Virgin Islands': 'VIR',
  // Not published by the World Bank: filled from population-supplement.json (UN WPP 2024).
  Taiwan: 'TWN', 'Western Sahara': 'ESH', 'Falkland Islands': 'FLK', Niue: 'NIU', 'Saint Helena': 'SHN',
  'Cook Islands': 'COK', Tokelau: 'TKL', Anguilla: 'AIA', Montserrat: 'MSR', 'Wallis and Futuna': 'WLF',
  'Saint Pierre and Miquelon': 'SPM', 'Saint Barthélemy': 'BLM', 'Caribbean Netherlands': 'BES',
};

const supplement = JSON.parse(readFileSync(new URL('../src/data/population-supplement.json', import.meta.url), 'utf8'));
const res = await fetch(API);
const [meta, rows] = await res.json();
const byIso = new Map(rows.map((r) => [r.countryiso3code, r]));

const entry = (name, iso3) => {
  const r = byIso.get(iso3);
  if (r && r.value != null) {
    return {
      name, iso3, population: r.value, year: Number(r.date),
      source: 'World Bank, World Development Indicators (SP.POP.TOTL)',
      url: `https://data.worldbank.org/indicator/SP.POP.TOTL?locations=${iso3}`,
    };
  }
  const s = supplement[iso3];
  if (s) return { name, iso3, ...s };
  return { name, iso3, population: null };
};

const countries = Object.entries(ISO3).map(([n, i]) => entry(n, i));
const territories = Object.entries(TERRITORY_ISO3).map(([n, i]) => entry(n, i));
const missing = [...countries, ...territories].filter((c) => c.population == null).map((c) => `${c.name} (${c.iso3})`);
console.log(`WDI last updated ${meta.lastupdated}; ${countries.length} countries, ${territories.length} territories; missing: ${missing.join(', ') || 'none'}`);
writeFileSync(
  new URL('../src/data/population.raw.json', import.meta.url),
  JSON.stringify({ refYear: REF_YEAR, wdiLastUpdated: meta.lastupdated, countries, territories }, null, 1) + '\n',
);
if (missing.length) process.exitCode = 1;
