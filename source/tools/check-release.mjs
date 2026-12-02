// Checks what npm run dist made: the installer, and latest.yml, which tells installed copies about the update.
// Installed copies refuse an update whose fingerprint (sha512) doesn't match latest.yml.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '../release');
const { version } = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../package.json'), 'utf8'));
const info = fs.readFileSync(path.join(dir, 'latest.yml'), 'utf8');
const installer = fs.readFileSync(path.join(dir, 'Exile-Toolbelt-Setup.exe'));
const fingerprint = crypto.createHash('sha512').update(installer).digest('base64');
const problems = [
  !info.includes(`version: ${version}\n`) && `latest.yml isn't for version ${version}`,
  !info.includes('path: Exile-Toolbelt-Setup.exe') && 'latest.yml names another file',
  // It lists the fingerprint twice, and both must match.
  [...info.matchAll(/sha512: (\S+)/g)].map((m) => m[1]).join() !== `${fingerprint},${fingerprint}`
    && 'latest.yml has a different fingerprint from the installer',
].filter(Boolean);
if (problems.length) {
  console.error(`${problems.join('. ')}. Run npm run dist again.`);
  process.exit(1);
}
console.log(`Version ${version} is ready in source/release (${(installer.length / 1024 / 1024).toFixed(1)} MiB). npm run release puts it on GitHub.`);
