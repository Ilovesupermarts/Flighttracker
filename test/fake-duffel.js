// A stand-in for Duffel with invented flights and prices, for tests only.
// Follows the shapes in Duffel's official library. Run it by hand with:
//   node test/fake-duffel.js
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const NAMES = { CX: 'Cathay Pacific', HX: 'Hong Kong Airlines', JL: 'Japan Airlines', CI: 'China Airlines', UO: 'HK Express', BA: 'British Airways' };
const airline = (iata_code) => ({ iata_code, name: NAMES[iata_code] });

function segment(code, number, from, to, depart, arrive, operator = code) {
  return {
    marketing_carrier: airline(code), marketing_carrier_flight_number: number, operating_carrier: airline(operator),
    origin: { iata_code: from }, destination: { iata_code: to }, departing_at: depart, arriving_at: arrive,
  };
}

export function makeOffers(body, cut = 0) {
  const [first, second] = body.slices;
  const [from, to, day, home] = [first.origin, first.destination, first.departure_date, second?.departure_date];
  const at = (d, time) => `${d}T${time}:00`;
  const outs = {
    CX: [2100, 'PT4H5M', [segment('CX', '520', from, to, at(day, '10:30'), at(day, '15:35'))]],
    HX: [1640, 'PT4H10M', [segment('HX', '612', from, to, at(day, '08:05'), at(day, '13:15'))]],
    JL: [2280, 'PT4H', [segment('JL', '736', from, to, at(day, '15:10'), at(day, '20:10'))]],
    CI: [1720, 'PT7H35M', [segment('CI', '904', from, 'TPE', at(day, '09:10'), at(day, '11:00')), segment('CI', '104', 'TPE', to, at(day, '14:20'), at(day, '18:45'))]],
    UO: [1500, 'PT4H', [segment('UO', '622', from, to, at(day, '23:00'), at(day, '23:59'))]],
  };
  const offers = [];
  const add = (owner, price, slices) => offers.push({
    id: `off_${offers.length}`, owner: airline(owner), live_mode: true, slices,
    total_amount: (price * body.passengers.length - cut).toFixed(2), total_currency: 'HKD',
  });
  for (const [code, [price, duration, segments]] of Object.entries(outs)) {
    const out = { duration, segments };
    if (!home) {
      add(code, price, [out]);
      add(code, price + 400, [out]); // A flexible fare on the same flight.
      if (code === 'CX') add('BA', 2090, [out]); // The same flight, sold by a partner airline.
      continue;
    }
    for (const [number, extra, leave, land] of [['505', 1800, '09:15', '13:15'], ['521', 2000, '16:20', '20:20']]) {
      add(code, price + extra, [out, { duration: 'PT5H', segments: [segment(code, number, to, from, at(home, leave), at(home, land))] }]);
    }
  }
  return offers.sort((a, b) => a.total_amount - b.total_amount);
}

export function fakeDuffel() {
  const control = { requests: [], cut: 0, fail: null, delay: 0, test: false, pageSize: 200 };
  let offers = [];
  const server = createServer(async (req, res) => {
    const reply = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    let raw = '';
    for await (const chunk of req) raw += chunk;
    if (control.delay) await new Promise((r) => setTimeout(r, control.delay));
    if (control.fail) return reply(...control.fail);
    const url = new URL(req.url, 'http://x');
    if (req.method === 'POST' && url.pathname === '/air/offer_requests') {
      const { data } = JSON.parse(raw);
      control.requests.push({ data, headers: req.headers });
      offers = makeOffers(data, control.cut).map((o) => ({ ...o, live_mode: !control.test }));
      return reply(201, { data: { id: 'orq_1' } });
    }
    if (url.pathname === '/air/offers' && url.searchParams.get('offer_request_id') === 'orq_1') {
      const start = Number(url.searchParams.get('after') ?? 0);
      const end = start + Math.min(control.pageSize, Number(url.searchParams.get('limit')));
      return reply(200, { data: offers.slice(start, end), meta: { after: end < offers.length ? String(end) : null } });
    }
    return reply(404, { errors: [{ message: 'Not found' }] });
  });
  return { server, control };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { server } = fakeDuffel();
  const port = Number(process.env.PORT) || 4000;
  server.listen(port, '127.0.0.1', () => console.log(`Invented prices on http://127.0.0.1:${port}`));
}
