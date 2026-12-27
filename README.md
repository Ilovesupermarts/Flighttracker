# Flighttracker

Finds and tracks flight prices from airline websites and Trip.com only, then takes off your
discount codes and Cathay miles.

## Start it

You need [Node.js](https://nodejs.org/) 20 or newer. There is nothing else to install.

1. In this folder, run `npm start`.
2. Open http://localhost:3000.
3. In **Settings**, paste a key from [serpapi.com](https://serpapi.com/).

Your key, codes and price history are saved in `data/db.json` on your computer. The site only
answers pages opened on the same computer.

## How a price is worked out

1. Flights come from Google Flights through SerpApi. Google's own headline price can come from
   any website, so it is never shown. It only decides which flights to price first.
2. Each flight is then checked for sellers. Everyone except airlines and Trip.com is dropped.
3. The single code that saves the most is applied. Expired codes, and codes whose rules don't
   fit, are skipped.
4. Miles come off fares sold on Cathay Pacific's website, from 5,000 miles upwards. A code and
   miles are combined only if you marked the code as allowing it.

The result is an estimate. Confirm it at the seller's checkout.

## Searches used

| Action | One way | Return |
| --- | --- | --- |
| Finding flights | 1 | 1 |
| Pricing one flight | 1 | 2 |

Searching prices three flights automatically. Flighttracker stops at the monthly limit in Settings.

## Limits

- Tracked trips are checked only while Flighttracker is running.
- Codes are added by hand, because there is no reliable public list of them.
- The miles rate starts as a rough estimate from 2021 reviews. Replace it with the rate
  Cathay's checkout shows.
- Trips that need separate tickets from different sellers are left out.

## Tests

`npm test` runs against invented flights and prices in `test/fake-serpapi.js`.
