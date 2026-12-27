// Suggestions for the From and To boxes. Any three-letter airport code also works.
const LIST = `
Hong Kong|HKG
Singapore|SIN
Tokyo, all airports|HND,NRT
Tokyo Haneda|HND
Tokyo Narita|NRT
Osaka Kansai|KIX
Nagoya|NGO
Fukuoka|FUK
Sapporo|CTS
Okinawa|OKA
Seoul, all airports|ICN,GMP
Seoul Incheon|ICN
Busan|PUS
Jeju|CJU
Taipei|TPE
Kaohsiung|KHH
Taichung|RMQ
Macau|MFM
Shanghai, all airports|PVG,SHA
Shanghai Pudong|PVG
Beijing, all airports|PEK,PKX
Beijing Capital|PEK
Guangzhou|CAN
Shenzhen|SZX
Chengdu|TFU
Hangzhou|HGH
Xiamen|XMN
Bangkok, all airports|BKK,DMK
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
London, all airports|LHR,LGW,STN,LTN,LCY
London Heathrow|LHR
London Gatwick|LGW
Manchester|MAN
Edinburgh|EDI
Dublin|DUB
Paris, all airports|CDG,ORY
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
New York, all airports|JFK,EWR,LGA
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
    const [name, codes] = line.split('|');
    return { name, codes, label: codes.includes(',') ? name : `${name} (${codes})` };
  });

// Turns what was typed into airport codes, or null if it isn't recognised.
export function toAirports(typed) {
  const value = typed.trim();
  if (!value) return null;
  const same = (a) => a.toLowerCase() === value.toLowerCase();
  const exact = PLACES.find((p) => same(p.label) || same(p.name));
  if (exact) return exact.codes;
  const inBrackets = value.match(/\(([A-Za-z]{3})\)\s*$/);
  if (inBrackets) return inBrackets[1].toUpperCase();
  // "Lima" is a place, but "HKG" is a code: names were already tried above.
  if (/^[A-Za-z]{3}$/.test(value)) return value.toUpperCase();
  const starts = PLACES.filter((p) => p.name.toLowerCase().startsWith(value.toLowerCase()));
  return starts[0]?.codes ?? null;
}

// The miles figures are S$6.60 per 1,000 (2021 reviews) converted at rough rates.
export const MARKETS = [
  { country: 'hk', name: 'Hong Kong', currency: 'HKD', per1000: 39 },
  { country: 'sg', name: 'Singapore', currency: 'SGD', per1000: 6.6 },
  { country: 'my', name: 'Malaysia', currency: 'MYR', per1000: 21 },
  { country: 'tw', name: 'Taiwan', currency: 'TWD', per1000: 155 },
  { country: 'jp', name: 'Japan', currency: 'JPY', per1000: 750 },
  { country: 'kr', name: 'South Korea', currency: 'KRW', per1000: 7000 },
  { country: 'th', name: 'Thailand', currency: 'THB', per1000: 165 },
  { country: 'ph', name: 'Philippines', currency: 'PHP', per1000: 290 },
  { country: 'in', name: 'India', currency: 'INR', per1000: 430 },
  { country: 'au', name: 'Australia', currency: 'AUD', per1000: 7.5 },
  { country: 'nz', name: 'New Zealand', currency: 'NZD', per1000: 8.5 },
  { country: 'gb', name: 'United Kingdom', currency: 'GBP', per1000: 3.8 },
  { country: 'de', name: 'Germany', currency: 'EUR', per1000: 4.4 },
  { country: 'us', name: 'United States', currency: 'USD', per1000: 5 },
  { country: 'ca', name: 'Canada', currency: 'CAD', per1000: 7 },
];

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
