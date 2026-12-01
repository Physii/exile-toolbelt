// Blocks ads in the Tools tab, using Ghostery's ad blocker with EasyList and uBlock Origin's lists. It runs a script in
// every page of the session it's given, so GGG's site has a separate session and never goes through it.
import { ElectronBlocker } from '@ghostery/adblocker-electron';
import { app, type Session } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';

const MAX_AGE = 3 * 24 * 60 * 60 * 1000;
let starting: Promise<boolean> | undefined;

async function loadLists(): Promise<ElectronBlocker> {
  const file = path.join(app.getPath('userData'), 'ad-lists.bin');
  const saved = async () => ElectronBlocker.deserialize(new Uint8Array(await fs.readFile(file)));
  const age = await fs.stat(file).then((s) => Date.now() - s.mtimeMs, () => Infinity);
  if (age < MAX_AGE) {
    try {
      return await saved();
    } catch { /* saved by another version of the ad blocker, so download them again */ }
  }
  try {
    const blocker = await ElectronBlocker.fromPrebuiltAdsOnly(
      (url) => fetch(url, { signal: AbortSignal.timeout(20_000) }));
    await fs.writeFile(file, blocker.serialize()).catch((err) => console.error(err)); // they still work this time
    return blocker;
  } catch (err) {
    if (age === Infinity) throw err;
    return saved(); // old lists are better than none
  }
}

/** Starts blocking, once. Returns whether it worked. If it didn't, the next call tries again. */
export function startAdBlocker(ses: Session): Promise<boolean> {
  starting ??= loadLists().then((blocker) => {
    blocker.enableBlockingInSession(ses);
    return true;
  }).catch((err) => {
    console.error(err);
    starting = undefined;
    return false;
  });
  return starting;
}
