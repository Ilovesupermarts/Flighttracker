# Flighttracker

A private flight price tracker that shows prices from airline websites and Trip.com only, then
takes off your discount codes and Cathay miles. It runs free in your own Google account, checks
tracked trips by itself, and emails you when one reaches your target price.

## Set it up

Use a computer for this part. You only do it once.

1. Open [script.google.com](https://script.google.com/) and choose **New project**. Click
   "Untitled project" and rename it `Flighttracker`.
2. Open [google/Code.gs](google/Code.gs) here and use **Copy raw file**. In your project, delete
   everything in `Code.gs` and paste.
3. Next to **Files**, choose **+**, then **HTML**, and name it `Index` with a capital I. Delete
   what's in it and paste [google/Index.html](google/Index.html).
4. Save the project (Ctrl+S, or Cmd+S on a Mac).
5. Choose **Deploy**, **New deployment**, then the gear icon and **Web app**. Set **Execute as**
   to **Me** and **Who has access** to **Only myself**, then choose **Deploy**.
6. Choose **Authorize access** and pick your account. Google warns that it hasn't verified the
   app, as it does for any personal script. Choose **Advanced**, **Go to Flighttracker**, then
   **Allow**. If there are boxes to tick, tick them all.
7. Copy the **Web app** address and open it on your phone, signed in to the same Google account.
8. Sign up at [serpapi.com](https://serpapi.com/), copy your key, and save it under **Settings**
   on the site.

Your phone's browser can add the page to your home screen.

### What it asks Google for

| Permission | Why |
| --- | --- |
| Connect to an external service | To look up prices at SerpApi |
| Send email as you | To send you price alerts |
| See your email address | To know where to send them |
| Run when you are not present | To check your tracked trips when they're due |

It can't read your email or files.

### Updating it

Paste the new files over the old ones and save. Then choose **Deploy**, **Manage deployments**,
the pencil icon, **New version** and **Deploy**. This keeps the same address and your saved
trips. Choosing **New deployment** instead gives you a different address.

### If something goes wrong

- **"Sorry, unable to open the file"** usually means the browser is signed in to more than one
  Google account. Open the address with only the right account signed in.
- **Trips aren't being checked:** in the project, open **Executions** to see each run.
- **To remove it all,** stop tracking your trips and delete the project.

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

- An email is sent when a trip reaches its target, then again only if the price drops further.
  If it rises above the target, the next drop counts as new.
- Tracked trips use listed fares, not prices you typed in.
- Codes are added by hand, because there is no reliable public list of them.
- The miles rate starts as a rough estimate from 2021 reviews. Replace it with the rate
  Cathay's checkout shows.
- Trips that need separate tickets from different sellers are left out.
- Your last search is kept for up to six hours, so reopening the page doesn't use up another.
- Your key, codes and trips are stored in your Google account, never in this repository.

## Working on it

Needs [Node.js](https://nodejs.org/) 20 or newer.

- `src/` runs on Google and `page/` is the site. `npm run build` turns them into the two files
  in `google/`.
- `npm install`, then `npm test` runs the finished files against invented prices and a stand-in
  for Google that enforces its limits.
- `npm run preview` opens the site on your computer with invented prices.
