// Everything is kept in one JSON file on this computer.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const empty = () => ({
  settings: { apiKey: '', cap: 250 },
  usage: { month: '', count: 0 },
  offers: [],
  trips: [],
});

export function openStore(file) {
  let data = empty();
  try {
    data = { ...data, ...JSON.parse(readFileSync(file, 'utf8')) };
  } catch (err) {
    // A damaged file should stop the app, not be silently replaced.
    if (err.code !== 'ENOENT') throw new Error(`Could not read ${file}: ${err.message}`);
  }
  return {
    data,
    save() {
      mkdirSync(dirname(file), { recursive: true });
      const temp = `${file}.tmp`;
      writeFileSync(temp, JSON.stringify(data, null, 2), { mode: 0o600 });
      renameSync(temp, file);
    },
  };
}
