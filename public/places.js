// Suggestions for the From and To boxes. Any three-letter airport code also works.
const LIST = `
Hong Kong|HKG
Singapore|SIN
Tokyo, all airports|TYO
Tokyo Haneda|HND
Tokyo Narita|NRT
Osaka Kansai|KIX
Nagoya|NGO
Fukuoka|FUK
Sapporo|CTS
Okinawa|OKA
Seoul, all airports|SEL
Seoul Incheon|ICN
Busan|PUS
Jeju|CJU
Taipei|TPE
Kaohsiung|KHH
Taichung|RMQ
Macau|MFM
Shanghai Pudong|PVG
Shanghai Hongqiao|SHA
Beijing, all airports|BJS
Beijing Capital|PEK
Beijing Daxing|PKX
Guangzhou|CAN
Shenzhen|SZX
Chengdu|TFU
Hangzhou|HGH
Xiamen|XMN
Bangkok Suvarnabhumi|BKK
Bangkok Don Mueang|DMK
Phuket|HKT
Chiang Mai|CNX
Krabi|KBV
Koh Samui|USM
Kuala Lumpur|KUL
Penang|PEN
Kota Kinabalu|BKI
Langkawi|LGK
Johor Bahru|JHB
Jakarta|CGK
Bali Denpasar|DPS
Surabaya|SUB
Manila|MNL
Cebu|CEB
Clark|CRK
Hanoi|HAN
Ho Chi Minh City|SGN
Da Nang|DAD
Phu Quoc|PQC
Phnom Penh|PNH
Yangon|RGN
Colombo|CMB
Male|MLE
Kathmandu|KTM
Dhaka|DAC
Delhi|DEL
Mumbai|BOM
Bengaluru|BLR
Chennai|MAA
Hyderabad|HYD
Kolkata|CCU
Dubai|DXB
Abu Dhabi|AUH
Doha|DOH
Riyadh|RUH
Jeddah|JED
Tel Aviv|TLV
Istanbul|IST
Cairo|CAI
Nairobi|NBO
Johannesburg|JNB
Cape Town|CPT
Mauritius|MRU
Sydney|SYD
Melbourne|MEL
Brisbane|BNE
Perth|PER
Adelaide|ADL
Cairns|CNS
Gold Coast|OOL
Auckland|AKL
Christchurch|CHC
Queenstown|ZQN
Fiji Nadi|NAN
London, all airports|LON
London Heathrow|LHR
London Gatwick|LGW
Manchester|MAN
Edinburgh|EDI
Dublin|DUB
Paris, all airports|PAR
Paris Charles de Gaulle|CDG
Amsterdam|AMS
Brussels|BRU
Frankfurt|FRA
Munich|MUC
Berlin|BER
Zurich|ZRH
Geneva|GVA
Vienna|VIE
Prague|PRG
Budapest|BUD
Warsaw|WAW
Copenhagen|CPH
Stockholm|ARN
Oslo|OSL
Helsinki|HEL
Reykjavik|KEF
Milan|MXP
Rome|FCO
Venice|VCE
Barcelona|BCN
Madrid|MAD
Lisbon|LIS
Porto|OPO
Athens|ATH
New York, all airports|NYC
New York JFK|JFK
New York Newark|EWR
Boston|BOS
Washington Dulles|IAD
Philadelphia|PHL
Atlanta|ATL
Miami|MIA
Orlando|MCO
Chicago O'Hare|ORD
Detroit|DTW
Minneapolis|MSP
Dallas Fort Worth|DFW
Houston|IAH
Denver|DEN
Las Vegas|LAS
Phoenix|PHX
Los Angeles|LAX
San Diego|SAN
San Francisco|SFO
Seattle|SEA
Portland|PDX
Honolulu|HNL
Vancouver|YVR
Calgary|YYC
Toronto|YYZ
Montreal|YUL
Mexico City|MEX
Cancun|CUN
Sao Paulo|GRU
Rio de Janeiro|GIG
Buenos Aires|EZE
Santiago|SCL
Lima|LIM
Bogota|BOG
`;

export const PLACES = LIST.trim()
  .split('\n')
  .map((line) => {
    const [name, code] = line.split('|');
    return { name, code, label: `${name} (${code})` };
  });

// Turns what was typed into an airport or city code, or null if it isn't recognised.
export function toAirport(typed) {
  const value = typed.trim();
  if (!value) return null;
  const same = (a) => a.toLowerCase() === value.toLowerCase();
  const exact = PLACES.find((p) => same(p.label) || same(p.name));
  if (exact) return exact.code;
  const inBrackets = value.match(/\(([A-Za-z]{3})\)\s*$/);
  if (inBrackets) return inBrackets[1].toUpperCase();
  // "Lima" is a place, but "HKG" is a code: names were already tried above.
  if (/^[A-Za-z]{3}$/.test(value)) return value.toUpperCase();
  const starts = PLACES.filter((p) => p.name.toLowerCase().startsWith(value.toLowerCase()));
  return starts[0]?.code ?? null;
}

// What 1,000 miles take off: S$6.60 in 2021 reviews, converted at rough rates.
export const MILES_RATES = {
  HKD: 39, SGD: 6.6, USD: 5, GBP: 3.8, EUR: 4.4, AUD: 7.5, NZD: 8.5, CAD: 7, JPY: 750, TWD: 155,
  MYR: 21, THB: 165, PHP: 290, KRW: 7000, INR: 430, CNY: 36, CHF: 4.1,
};

const SITES = {
  CX: 'cathaypacific.com', UO: 'hkexpress.com', HX: 'hongkongairlines.com', SQ: 'singaporeair.com',
  TR: 'flyscoot.com', JL: 'jal.com', NH: 'ana.co.jp', KE: 'koreanair.com', OZ: 'flyasiana.com',
  CI: 'china-airlines.com', BR: 'evaair.com', JX: 'starlux-airlines.com', MH: 'malaysiaairlines.com',
  AK: 'airasia.com', TG: 'thaiairways.com', VN: 'vietnamairlines.com', PR: 'philippineairlines.com',
  EK: 'emirates.com', QR: 'qatarairways.com', EY: 'etihad.com', TK: 'turkishairlines.com',
  BA: 'britishairways.com', VS: 'virginatlantic.com', LH: 'lufthansa.com', LX: 'swiss.com',
  OS: 'austrian.com', AF: 'airfrance.com', KL: 'klm.com', IB: 'iberia.com', AY: 'finnair.com',
  QF: 'qantas.com', JQ: 'jetstar.com', NZ: 'airnewzealand.com', UA: 'united.com', AA: 'aa.com',
  DL: 'delta.com', AC: 'aircanada.com', AI: 'airindia.com',
};
export const airlineSite = (code) => (SITES[code] ? `https://www.${SITES[code]}/` : null);
