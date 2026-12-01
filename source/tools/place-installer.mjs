// Moves the new installer to the main folder, replacing the old one. Part of npm run dist.
import fs from 'node:fs';
import path from 'node:path';

const NAME = 'Exile-Toolbelt-Setup.exe';
const LIMIT = 100; // GitHub refuses files bigger than 100 MiB
const root = path.resolve(import.meta.dirname, '../..');
const built = path.resolve(import.meta.dirname, '../release', NAME);

const size = fs.statSync(built).size / 1024 / 1024;
if (size > LIMIT) {
  console.error(`The installer is ${size.toFixed(1)} MiB, and GitHub's limit is ${LIMIT} MiB. It's still in source/release, and the old one wasn't replaced.`);
  process.exit(1);
}
fs.renameSync(built, path.join(root, NAME));
console.log(`${NAME} is in the main folder (${size.toFixed(1)} MiB)`);
