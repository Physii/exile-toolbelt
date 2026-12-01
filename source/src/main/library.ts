// Notes and saved searches are ordinary files in ordinary folders, so they can be backed up or opened in other apps.
import fs from 'node:fs/promises';
import path from 'node:path';
import { isSafeName, joinPath, nameOf, nameProblem, parentOf } from '../shared/note-paths.ts';
import type { FileEntry, FileMatch } from '../shared/types.ts';

export interface LibraryOptions {
  extension: '.md' | '.json';
  /** What one of these is called. */
  noun: string;
  /** Folders and files to make the first time. */
  folders: string[];
  files?: [path: string, text: string][];
}

/** Text boxes only use \n, so line endings are compared and saved that way. */
const clean = (text: string) => text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
const exists = (file: string) => fs.access(file).then(() => true, () => false);
/** Windows treats "Boots" and "boots" as the same name. */
const isSame = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function createLibrary(root: string, trash: (file: string) => Promise<void>, options: LibraryOptions) {
  const { extension, noun } = options;
  const isFile = (name: string) => name.toLowerCase().endsWith(extension);
  let queue: Promise<unknown> = Promise.resolve();

  /** One change at a time, with errors people can understand. */
  function inOrder<A extends unknown[], T>(action: (...args: A) => Promise<T>): (...args: A) => Promise<T> {
    return (...args) => {
      const job = queue.then(() => action(...args)).catch((err: NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT') throw new Error(`That ${noun} or folder isn't there any more.`);
        if (err.code) throw new Error(`Windows couldn't do that (${err.code}). Another app may be using the file.`);
        throw err;
      });
      queue = job.catch(() => undefined);
      return job;
    };
  }

  /** The real location. Checking every part means a path can't leave this folder. */
  function locate(rel: string): string {
    if (typeof rel !== 'string' || (rel && !rel.split('/').every(isSafeName))) throw new Error('That isn\'t a place in these folders.');
    return path.join(root, ...rel.split('/'));
  }
  function locateFile(rel: string): string {
    if (typeof rel !== 'string' || !isFile(rel)) throw new Error(`That isn't a ${noun}.`);
    return locate(rel);
  }
  function locateItem(rel: string): string {
    if (!rel) throw new Error(`Pick a ${noun} or folder first.`);
    return locate(rel);
  }

  /** A path in this folder that isn't used yet: "New note", then "New note 2" and so on. */
  async function unused(parent: string, name: string, end: string): Promise<string> {
    for (let i = 1; ; i++) {
      const rel = joinPath(parent, `${name}${i > 1 ? ` ${i}` : ''}${end}`);
      if (!await exists(locate(rel))) return rel;
    }
  }

  async function walk(parent = ''): Promise<FileEntry[]> {
    const found: FileEntry[] = [];
    for (const item of await fs.readdir(locate(parent), { withFileTypes: true })) {
      if (!isSafeName(item.name)) continue;
      const rel = joinPath(parent, item.name);
      if (item.isDirectory()) found.push({ path: rel, folder: true }, ...await walk(rel).catch(() => []));
      else if (item.isFile() && isFile(item.name)) found.push({ path: rel, folder: false });
    }
    return found;
  }

  /** Never leaves a half-written file behind. */
  async function writeFile(file: string, text: string) {
    const temporary = path.join(path.dirname(file), `.${path.basename(file)}.tmp`);
    try {
      await fs.writeFile(temporary, text);
      await fs.rename(temporary, file);
    } catch (err) {
      await fs.rm(temporary, { force: true }).catch(() => undefined);
      throw err;
    }
  }

  return {
    /** Makes the starter folders and files the first time, and turns an older version's data into files. */
    start: inOrder(async (older: { name: string; text: string }[]) => {
      if (!await exists(root)) {
        await fs.mkdir(root, { recursive: true });
        for (const name of options.folders) await fs.mkdir(locate(name));
        for (const [rel, text] of options.files ?? []) await writeFile(locate(rel + extension), text);
      }
      for (const { name, text } of older) await writeFile(locate(await unused('', nameProblem(name) ? `My ${noun}` : name, extension)), text);
    }),

    list: inOrder(async () => {
      await fs.mkdir(root, { recursive: true }); // in case it was deleted
      return walk();
    }),

    read: inOrder(async (rel: string) => clean(await fs.readFile(locateFile(rel), 'utf8'))),

    /**
     * Saves a file and returns its path. `was` is the text this version was based on. If another app has changed the
     * file since then, its version stays and this one is saved as a copy beside it.
     */
    save: inOrder(async (rel: string, text: string, was: string) => {
      const file = locateFile(rel);
      const now = await fs.readFile(file, 'utf8').then(clean, (err: NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT') return undefined; // deleted or moved, so put it back
        throw err;
      });
      if (now === text) return rel;
      if (now !== undefined && now !== was) {
        const copy = await unused(parentOf(rel), `${nameOf(rel, false)} (Toolbelt copy)`, extension);
        await writeFile(locate(copy), text);
        return copy;
      }
      await fs.mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, text);
      return rel;
    }),

    /** Makes a file or folder with a spare name, and the folder it goes in if that's missing. Returns its path. */
    create: inOrder(async (parent: string, folder: boolean, newName?: string, text?: string) => {
      const name = newName ?? `New ${folder ? 'folder' : noun}`;
      const problem = nameProblem(name);
      if (problem) throw new Error(problem);
      const rel = await unused(parent, name, folder ? '' : extension);
      await fs.mkdir(locate(parent), { recursive: true });
      if (folder) await fs.mkdir(locate(rel));
      else await fs.writeFile(locate(rel), text ?? '', { flag: 'wx' });
      return rel;
    }),

    /** Renames or moves a file or folder, and returns its new path. Never replaces anything. */
    move: inOrder(async (rel: string, parent: string, name: string) => {
      const from = locateItem(rel);
      const problem = nameProblem(name);
      if (problem) throw new Error(problem);
      const folder = (await fs.stat(from)).isDirectory();
      const next = joinPath(parent, folder ? name : name + extension);
      const to = locate(next);
      if (next === rel) return rel;
      if (folder && `${parent}/`.toLowerCase().startsWith(`${rel}/`.toLowerCase())) throw new Error('A folder can\'t go inside itself.');
      if (!(await fs.stat(locate(parent))).isDirectory()) throw new Error('That isn\'t a folder.');
      if (!isSame(from, to) && await exists(to)) {
        throw new Error(`There's already a ${folder ? 'folder' : noun} called "${name}" there. Use another name.`);
      }
      await fs.rename(from, to);
      return next;
    }),

    /** Moves a file, or a folder and everything in it, to the Recycle Bin. */
    remove: inOrder(async (rel: string) => {
      const file = locateItem(rel);
      await fs.access(file);
      await trash(file);
    }),

    /** Files with every word somewhere in their path or text. */
    search: inOrder(async (query: string): Promise<FileMatch[]> => {
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      const matches: FileMatch[] = [];
      for (const { path: rel, folder } of words.length ? await walk() : []) {
        if (folder) continue;
        const text = await fs.readFile(locate(rel), 'utf8').then(clean, () => '');
        const all = `${rel.slice(0, -extension.length)}\n${text}`.toLowerCase();
        if (!words.every((w) => all.includes(w))) continue;
        const line = extension === '.json' ? '' : text.split('\n').find((l) => words.some((w) => l.toLowerCase().includes(w))) ?? '';
        matches.push({ path: rel, line: line.trim().slice(0, 120) });
      }
      return matches;
    }),
  };
}
