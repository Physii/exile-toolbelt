// Puts the version from npm run dist on GitHub Releases. Installed copies of Toolbelt find it there.
// It refuses if anything isn't committed or uploaded, or the version is already on GitHub. Needs gh, signed in.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8' }).trim();
const stop = (why) => {
  console.error(why);
  process.exit(1);
};
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const tag = `v${version}`;
const files = ['Exile-Toolbelt-Setup.exe', 'latest.yml'].map((f) => path.join(root, 'release', f));

if (!files.every((f) => fs.existsSync(f))) stop('Run npm run dist first.');
if (!fs.readFileSync(files[1], 'utf8').includes(`version: ${version}`)) stop('The installer is for another version. Run npm run dist again.');
if (run('git', ['status', '--porcelain'])) stop('Commit your changes first.');
run('git', ['fetch', '-q', 'origin']);
if (run('git', ['rev-parse', 'HEAD']) !== run('git', ['rev-parse', '@{u}'])) stop('Push your commits to GitHub first.');
let exists = true;
try {
  run('gh', ['release', 'view', tag]);
} catch {
  exists = false;
}
if (exists) stop(`${tag} is already on GitHub. Raise the version in package.json for a new one.`);

const notes = process.argv[2] ?? `Exile Toolbelt ${version}. Download Exile-Toolbelt-Setup.exe and run it. Installed copies update themselves.`;
run('gh', ['release', 'create', tag, ...files, '--title', `Exile Toolbelt ${version}`, '--notes', notes, '--target', run('git', ['rev-parse', 'HEAD'])]);
console.log(`${tag} is on GitHub: https://github.com/Physii/exile-toolbelt/releases/tag/${tag}`);
