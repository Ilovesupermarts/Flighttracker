// Shows the site on this computer with invented flights and prices: npm run preview
// The page sits in a locked-down frame from another address, as it does on Google.
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { fakeGoogle } from './fake-google.js';
import { fakeSerpApi } from './fake-serpapi.js';

const SANDBOX = 'allow-downloads allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-same-origin allow-scripts allow-top-navigation-by-user-activation';

// Stands in for google.script.run, which Google adds to the page itself.
const bridge = `<script>window.google = { script: { get run() {
  let done = () => {}, failed = () => {};
  const run = {
    withSuccessHandler(f) { done = f; return run; },
    withFailureHandler(f) { failed = f; return run; },
    api(...args) { fetch('/run', { method: 'POST', body: JSON.stringify(args) }).then((r) => r.text()).then(done, failed); },
  };
  return run;
} } };</script>`;

export function preview({ delay = 300 } = {}) {
  const serpapi = fakeSerpApi();
  const google = fakeGoogle(serpapi);
  const server = createServer(async (req, res) => {
    const { port } = server.address();
    const send = (type, text) => { res.writeHead(200, { 'content-type': `${type}; charset=utf-8` }); res.end(text); };
    if (req.url === '/run') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const [name, json] = JSON.parse(body);
      setTimeout(() => send('text/plain', JSON.stringify(google.run(name, JSON.parse(json)))), delay);
    } else if (req.url === '/frame') {
      send('text/html', google.page().html.replace('<head>', () => `<head>${bridge}`));
    } else {
      const { title, meta } = google.page();
      send('text/html', `<!DOCTYPE html><title>${title}</title><meta name="viewport" content="${meta.viewport}">
<style>html, body, iframe { margin: 0; width: 100%; height: 100%; border: 0; display: block; }</style>
<iframe title="${title}" src="http://127.0.0.1:${port}/frame" sandbox="${SANDBOX}"></iframe>`);
    }
  });
  return { server, google, control: serpapi.control };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { server } = preview();
  server.listen(Number(process.env.PORT) || 3000, () => {
    console.log(`Invented prices on http://localhost:${server.address().port}`);
  });
}
