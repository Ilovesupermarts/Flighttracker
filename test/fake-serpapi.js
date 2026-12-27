// A stand-in for SerpApi with invented flights and prices, for tests only.
// Follows SerpApi's documented response shape. Run it by hand with:
//   node test/fake-serpapi.js
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const seg = (number, airline, from, to, depart, arrive, extra = {}) => ({
  flight_number: number, airline,
  departure_airport: { id: from, time: depart },
  arrival_airport: { id: to, time: arrive },
  ...extra,
});

const book = (book_with, price, extra = {}) => ({
  together: {
    book_with, price,
    booking_request: { url: 'https://www.google.com/travel/clk/f', post_data: `u=${encodeURIComponent(book_with)}` },
    ...extra,
  },
});
const direct = (name, price) => book(name, price, { airline: true });

function outbound(q) {
  const [from, to, day] = [q.get('departure_id').split(',')[0], q.get('arrival_id').split(',')[0], q.get('outbound_date')];
  const token = q.get('type') === '1' ? 'departure_token' : 'booking_token';
  const item = (id, price, minutes, flights, layovers = []) => ({
    flights, layovers, total_duration: minutes, price, [token]: id,
  });
  return {
    best_flights: [
      item('CX', 2100, 245, [seg('CX 520', 'Cathay Pacific', from, to, `${day} 10:30`, `${day} 15:35`)]),
      // The cheapest headline price, but only an unwanted site sells it that low.
      item('HX', 1200, 250, [seg('HX 612', 'Hong Kong Airlines', from, to, `${day} 08:05`, `${day} 13:15`)]),
    ],
    other_flights: [
      item('JL', 2300, 240, [seg('JL 736', 'Japan Airlines', from, to, `${day} 15:10`, `${day} 20:10`)]),
      item('CI', 1500, 455, [
        seg('CI 904', 'China Airlines', from, 'TPE', `${day} 09:10`, `${day} 11:00`),
        seg('CI 104', 'China Airlines', 'TPE', to, `${day} 14:20`, `${day} 18:45`),
      ], [{ id: 'TPE' }]),
      item('UO', 1300, 260, [seg('UO 622', 'HK Express', from, to, `${day} 23:50`, `${day} 23:59`)]),
    ],
  };
}

function returns(q) {
  const day = q.get('return_date');
  const [from, to] = [q.get('arrival_id').split(',')[0], q.get('departure_id').split(',')[0]];
  const out = q.get('departure_token');
  const name = { CX: 'Cathay Pacific', HX: 'Hong Kong Airlines', JL: 'Japan Airlines', CI: 'China Airlines', UO: 'HK Express' }[out];
  return {
    best_flights: [
      { booking_token: `${out}-late`, total_duration: 300, price: 4100, flights: [seg(`${out} 521`, name, from, to, `${day} 16:20`, `${day} 20:20`)] },
      { booking_token: `${out}-early`, total_duration: 300, price: 3900, flights: [seg(`${out} 505`, name, from, to, `${day} 09:15`, `${day} 13:15`)] },
    ],
  };
}

export function sellers(token, cut = 0) {
  const [id, back] = token.split('-');
  const extra = { late: 2000, early: 1800 }[back] ?? 0;
  const p = (n) => n + extra - cut;
  const lists = {
    CX: [book('Mytrip', p(1980)), book('Trip.com', p(2050)), direct('Cathay Pacific', p(2100))],
    HX: [book('Gotogate', p(1200)), book('Trip.com', p(1640)), direct('Hong Kong Airlines', p(1690))],
    JL: [direct('Japan Airlines', p(2300)), book('Trip.com', p(2280))],
    CI: [book('Kiwi.com', p(1500)), direct('China Airlines', p(1720))],
    UO: [book('eDreams', p(1300))],
  };
  return { booking_options: lists[id] ?? [] };
}

export function fakeSerpApi() {
  const calls = [];
  const control = { calls, cut: 0, failWith: null, delay: 0 };
  const server = createServer(async (req, res) => {
    if (control.delay) await new Promise((r) => setTimeout(r, control.delay));
    const q = new URL(req.url, 'http://x').searchParams;
    calls.push(Object.fromEntries(q));
    const reply = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (control.failWith) return reply(...control.failWith);
    if (q.get('booking_token')) return reply(200, sellers(q.get('booking_token'), control.cut));
    if (q.get('departure_token')) return reply(200, returns(q));
    return reply(200, outbound(q));
  });
  return { server, control };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { server } = fakeSerpApi();
  const port = Number(process.env.PORT) || 4000;
  server.listen(port, '127.0.0.1', () => {
    console.log(`Invented prices on http://127.0.0.1:${port}`);
  });
}
