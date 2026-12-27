# Flighttracker

A private website that finds and tracks flight prices from airline websites and Trip.com only,
then takes off your discount codes and Cathay miles. It works on a phone or computer and keeps
checking tracked trips by itself.

## Put it online

The code lives on GitHub. The site runs on Cloudflare's free plan, because GitHub Pages can't
run searches or keep a key secret.

1. Sign up at [cloudflare.com](https://dash.cloudflare.com/sign-up).
2. Open **Workers & Pages**, choose **Create application**, then import this repository from
   GitHub. Name it `flighttracker`, keep the suggested settings, and deploy.
3. In the new app, open **Settings**, then **Variables and Secrets**. Add a **Secret** called
   `SITE_PASSWORD` with a password of at least 10 characters. Use one you don't use elsewhere.
4. Open the `workers.dev` address Cloudflare shows and sign in.
5. Sign up at [serpapi.com](https://serpapi.com/), copy your key, and paste it into **Settings**
   on the site.

On a phone, use the browser's **Add to Home Screen** to open it like an app. Every change pushed
to this repository's default branch updates the site.

## How a price is worked out

1. Flights come from Google Flights through SerpApi. Google's own headline price can come from
   any website, so it is never shown. It only decides which flights to price first.
2. Each flight is then checked for sellers. Everyone except airlines and Trip.com is dropped.
3. If you type in the price from a booking page, it replaces the listed fare. You can also do
   this when the airline or Trip.com isn't listed.
4. The single code that saves the most is applied. Expired codes, and codes whose rules don't
   fit, are skipped.
5. Miles come off fares on Cathay Pacific's website, from 5,000 miles upwards. A code and miles
   are combined only if you marked the code as allowing it.

The result is an estimate. Confirm it at the seller's checkout.

## Searches used

| Action | One way | Return |
| --- | --- | --- |
| Finding flights | 1 | 1 |
| Pricing one flight | 1 | 2 |

Searching prices three flights automatically. The site stops at the monthly limit in Settings.

## Good to know

- Tracked trips use listed fares, not prices you typed in.
- Codes are added by hand, because there is no reliable public list of them.
- The miles rate starts as a rough estimate from 2021 reviews. Replace it with the rate
  Cathay's checkout shows.
- Trips that need separate tickets from different sellers are left out.
- Your key, codes and trips are stored in your Cloudflare account, never in this repository.
- Changing `SITE_PASSWORD` signs out every device.

## Working on it

Needs [Node.js](https://nodejs.org/) 22.19 or newer.

- `npm install`, then `npm test` runs everything against invented flights and prices.
- `npm run dev` starts it locally. Put `SITE_PASSWORD=...` in a file called `.dev.vars` first.
