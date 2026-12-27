// Turns src/ and page/ into the two files that get pasted into Google Apps Script:
// google/Code.gs and google/Index.html.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { buildSync, transformSync } from 'esbuild';

const bundle = (entry, options) =>
  buildSync({ entryPoints: [entry], bundle: true, write: false, format: 'iife', target: 'es2019', ...options }).outputFiles[0].text;

const note = 'Made by "npm run build". Change the files in src/ and page/ instead of this one.';

// Google looks for its functions by name at the top level of the file.
const entries = { doGet: '', api: 'name, json', checkDueTrips: '' };
writeFileSync('google/Code.gs', `// ${note}\n${bundle('src/main.js', { globalName: 'Flighttracker' })}
${Object.entries(entries).map(([name, args]) => `function ${name}(${args}) { return Flighttracker.${name}(${args}); }`).join('\n')}\n`);

// Apps Script has been known to treat "//" inside text as the start of a comment,
// so none is left in the page's script, comments included. "/\/" means the same thing in JavaScript.
const plain = bundle('page/app.js');
const script = plain.replace(/^\s*\/\/ .*\n/gm, '').replace(/\/\//g, '/\\/');
const same = (code) => transformSync(code, { minify: true }).code;
assert.equal(same(script), same(plain), 'Escaping changed what the script does');
assert.ok(!/<\/script|<!--/i.test(script), 'The script would end early inside the page');

const swap = (html, tag, content) => {
  assert.equal(html.split(tag).length, 2, `Expected ${tag} once`);
  return html.replace(tag, () => content);
};
let html = readFileSync('page/index.html', 'utf8');
html = swap(html, '<!DOCTYPE html>', `<!DOCTYPE html>\n<!-- ${note} -->`);
html = swap(html, '<link rel="stylesheet" href="style.css">', `<style>\n${readFileSync('page/style.css', 'utf8')}</style>`);
html = swap(html, '<script src="app.js"></script>', `<script>\n${script}</script>`);
writeFileSync('google/Index.html', html);
