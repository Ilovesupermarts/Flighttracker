# Flighttracker

A private website that finds and tracks airline fares, then takes off your discount codes and
Cathay miles. It works on a phone or computer and keeps checking tracked trips by itself.

## Put it online

The code lives on GitHub. The site runs on Cloudflare's free plan, because GitHub Pages can't
run searches or keep a key secret.

1. Sign up at [cloudflare.com](https://dash.cloudflare.com/sign-up).
2. Open **Workers & Pages**, choose **Create application**, then import this repository from
   GitHub. Name it `flighttracker`, keep the suggested settings, and deploy.
3. In the new app, open **Settings**, then **Variables and Secrets**. Add a **Secret** called
   `SITE_PASSWORD` with a password of at least 10 characters. Use one you don't use elsewhere.
4. Open the `workers.dev` address Cloudflare shows and sign in.
5. Sign up at [app.duffel.com](https://app.duffel.com/), create an access token, and paste it
   into **Settings** on the site. Test tokens show made-up fares. Real fares need a live token,
   which Duffel provides once it has verified your account.

On a phone, use the browser's **Add to Home Screen** to open it like an app. Every change pushed
to this repository's default branch updates the site.

## How a price is worked out

1. Fares come from the airlines through [Duffel](https://duffel.com/), not from Google Flights
   or other comparison sites. They can differ from the price on an airline's website.
2. The single code that saves the most is applied. Expired codes, and codes whose rules don't
   fit, are skipped.
3. Miles come off fares sold by Cathay Pacific, from 5,000 miles upwards. A code and miles are
   combined only if you marked the code as allowing it.
4. Trip.com only shares prices with approved partners. Type in the price you see there, and your
   Trip.com codes are taken off it.

The result is an estimate. Confirm it at the seller's checkout.

## Good to know

- Duffel doesn't cover every airline. Budget airlines are the likeliest to be missing.
- Prices are in the currency of your Duffel account.
- Codes are added by hand, because there is no reliable public list of them.
- The miles rate starts as a rough estimate from 2021 reviews. Replace it with the rate
  Cathay's checkout shows.
- Your key, codes and trips are stored in your Cloudflare account, never in this repository.
- Changing `SITE_PASSWORD` signs out every device.

## Working on it

Needs [Node.js](https://nodejs.org/) 22.19 or newer.

- `npm install`, then `npm test` runs everything against invented fares.
- `npm run dev` starts it locally. Put `SITE_PASSWORD=...` in a file called `.dev.vars` first.
