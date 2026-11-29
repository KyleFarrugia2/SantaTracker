/**
 * Presents = people. Populations are approximate 2025 estimates (UN World Population
 * Prospects style figures, in people). They are scaled at load time so the trip
 * total is exactly PRESENTS_TARGET (2026 world population, ~8.3 billion).
 *
 * A country's population is shared equally between all of its stops on the route
 * (the capital plus any extra-city waypoints). Territories with their own figure
 * are listed by stop city in TERRITORY_POPULATION and are not taken from the parent.
 */
export const PRESENTS_TARGET = 8_300_000_000;

const M = 1_000_000;

export const COUNTRY_POPULATION: Record<string, number> = {
  Afghanistan: 43.8 * M, Albania: 2.77 * M, Algeria: 47.4 * M, Andorra: 0.081 * M, Angola: 39.0 * M,
  'Antigua and Barbuda': 0.094 * M, Argentina: 45.9 * M, Armenia: 2.95 * M, Australia: 26.97 * M, Austria: 9.11 * M,
  Azerbaijan: 10.4 * M, Bahamas: 0.403 * M, Bahrain: 1.64 * M, Bangladesh: 175.7 * M, Barbados: 0.283 * M,
  Belarus: 8.99 * M, Belgium: 11.9 * M, Belize: 0.42 * M, Benin: 14.8 * M, Bhutan: 0.796 * M,
  Bolivia: 12.6 * M, 'Bosnia and Herzegovina': 3.14 * M, Botswana: 2.56 * M, Brazil: 212.8 * M, Brunei: 0.466 * M,
  Bulgaria: 6.71 * M, 'Burkina Faso': 24.1 * M, Burundi: 14.4 * M, 'Cabo Verde': 0.527 * M, Cambodia: 17.8 * M,
  Cameroon: 29.9 * M, Canada: 40.1 * M, 'Central African Republic': 5.5 * M, Chad: 21.0 * M, Chile: 19.9 * M,
  China: 1416.1 * M, Colombia: 53.4 * M, Comoros: 0.882 * M, 'Republic of the Congo': 6.48 * M, 'Costa Rica': 5.15 * M,
  "Côte d'Ivoire": 32.7 * M, Croatia: 3.85 * M, Cuba: 10.9 * M, Cyprus: 1.37 * M, Czechia: 10.7 * M,
  'DR Congo': 112.8 * M, Denmark: 6.0 * M, Djibouti: 1.18 * M, Dominica: 0.066 * M, 'Dominican Republic': 11.5 * M,
  Ecuador: 18.3 * M, Egypt: 118.4 * M, 'El Salvador': 6.37 * M, 'Equatorial Guinea': 1.94 * M, Eritrea: 3.61 * M,
  Estonia: 1.34 * M, Eswatini: 1.26 * M, Ethiopia: 135.5 * M, Fiji: 0.933 * M, Finland: 5.62 * M,
  France: 66.65 * M, Gabon: 2.59 * M, Gambia: 2.82 * M, Georgia: 3.81 * M, Germany: 84.1 * M,
  Ghana: 35.1 * M, Greece: 9.94 * M, Grenada: 0.118 * M, Guatemala: 18.7 * M, Guinea: 15.1 * M,
  'Guinea-Bissau': 2.25 * M, Guyana: 0.835 * M, Haiti: 11.9 * M, Honduras: 11.0 * M, Hungary: 9.63 * M,
  Iceland: 0.399 * M, India: 1463.9 * M, Indonesia: 285.7 * M, Iran: 92.4 * M, Iraq: 47.0 * M,
  Ireland: 5.31 * M, Israel: 9.52 * M, Italy: 59.1 * M, Jamaica: 2.84 * M, Japan: 123.1 * M,
  Jordan: 11.5 * M, Kazakhstan: 20.8 * M, Kenya: 57.5 * M, Kiribati: 0.136 * M, Kuwait: 5.03 * M,
  Kyrgyzstan: 7.3 * M, Laos: 7.87 * M, Latvia: 1.85 * M, Lebanon: 5.85 * M, Lesotho: 2.36 * M,
  Liberia: 5.73 * M, Libya: 7.46 * M, Liechtenstein: 0.04 * M, Lithuania: 2.83 * M, Luxembourg: 0.68 * M,
  Madagascar: 32.7 * M, Malawi: 22.2 * M, Malaysia: 35.98 * M, Maldives: 0.53 * M, Mali: 25.2 * M,
  Malta: 0.545 * M, 'Marshall Islands': 0.037 * M, Mauritania: 5.32 * M, Mauritius: 1.27 * M, Mexico: 131.9 * M,
  Micronesia: 0.114 * M, Moldova: 2.38 * M, Monaco: 0.038 * M, Mongolia: 3.52 * M, Montenegro: 0.632 * M,
  Morocco: 38.4 * M, Mozambique: 35.6 * M, Myanmar: 54.9 * M, Namibia: 3.09 * M, Nauru: 0.012 * M,
  Nepal: 29.6 * M, Netherlands: 18.3 * M, 'New Zealand': 5.25 * M, Nicaragua: 7.01 * M, Niger: 27.9 * M,
  Nigeria: 237.5 * M, 'North Korea': 26.6 * M, 'North Macedonia': 1.81 * M, Norway: 5.62 * M, Oman: 5.49 * M,
  Pakistan: 255.2 * M, Palau: 0.018 * M, Panama: 4.57 * M, 'Papua New Guinea': 10.8 * M, Paraguay: 7.01 * M,
  Peru: 34.6 * M, Philippines: 116.8 * M, Poland: 38.1 * M, Portugal: 10.4 * M, Qatar: 3.12 * M,
  Romania: 18.9 * M, Russia: 144.0 * M, Rwanda: 14.6 * M, 'Saint Kitts and Nevis': 0.046 * M, 'Saint Lucia': 0.181 * M,
  'Saint Vincent and the Grenadines': 0.1 * M, Samoa: 0.219 * M, 'San Marino': 0.034 * M, 'São Tomé and Príncipe': 0.24 * M,
  'Saudi Arabia': 34.6 * M, Senegal: 18.9 * M, Serbia: 6.69 * M, Seychelles: 0.132 * M, 'Sierra Leone': 8.82 * M,
  Singapore: 5.87 * M, Slovakia: 5.47 * M, Slovenia: 2.12 * M, 'Solomon Islands': 0.838 * M, Somalia: 19.65 * M,
  'South Africa': 64.7 * M, 'South Korea': 51.7 * M, 'South Sudan': 12.2 * M, Spain: 47.9 * M, 'Sri Lanka': 23.2 * M,
  Sudan: 51.7 * M, Suriname: 0.639 * M, Sweden: 10.6 * M, Switzerland: 8.97 * M, Syria: 25.6 * M,
  Tajikistan: 10.8 * M, Tanzania: 70.5 * M, Thailand: 71.6 * M, 'Timor-Leste': 1.4 * M, Togo: 9.72 * M,
  Tonga: 0.104 * M, 'Trinidad and Tobago': 1.51 * M, Tunisia: 12.3 * M, Türkiye: 87.7 * M, Turkmenistan: 7.62 * M,
  Tuvalu: 0.0096 * M, Uganda: 51.4 * M, Ukraine: 38.98 * M, 'United Arab Emirates': 11.35 * M, 'United Kingdom': 69.6 * M,
  'United States': 347.3 * M, Uruguay: 3.38 * M, Uzbekistan: 37.1 * M, Vanuatu: 0.335 * M, Venezuela: 28.5 * M,
  Vietnam: 101.6 * M, Yemen: 41.8 * M, Zambia: 21.9 * M, Zimbabwe: 16.95 * M,
  Palestine: 5.6 * M, 'Vatican City': 0.0005 * M,
};

/** Waypoints that are territories with their own population (keyed by stop city). */
export const TERRITORY_POPULATION: Record<string, number> = {
  'Hong Kong': 7.4 * M,
  'San Juan, Puerto Rico': 3.24 * M,
  'Hagåtña, Guam': 0.17 * M,
  'Saint-Denis, Réunion': 0.89 * M,
  'Mamoudzou, Mayotte': 0.33 * M,
  'Nouméa, New Caledonia': 0.29 * M,
  'Cayenne, French Guiana': 0.31 * M,
  'Papeete, Tahiti': 0.28 * M,
  'Nuuk, Greenland': 0.056 * M,
  'Tórshavn, Faroe Islands': 0.055 * M,
  'Laayoune, Western Sahara': 0.6 * M,
  'Alofi, Niue': 1_600,
  'Pago Pago': 46_000,
  'Stanley, Falkland Islands': 3_700,
  'Jamestown, Saint Helena': 4_500,
  'McMurdo Station, Antarctica': 1_000,
};
