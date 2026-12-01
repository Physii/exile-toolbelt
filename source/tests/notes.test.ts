import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { createLibrary, type LibraryOptions } from '../src/main/library.ts';
import { afterMove, isInside, nameOf, nameProblem, parentOf } from '../src/shared/note-paths.ts';

let base: string;
let root: string;
let trashed: string[];
let notes: ReturnType<typeof createLibrary>;
const NOTES: LibraryOptions = { extension: '.md', noun: 'note', folders: ['Builds', 'Crafting', 'Leveling'] };
beforeEach(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'toolbelt-notes-'));
  root = path.join(base, 'Notes');
  trashed = [];
  notes = createLibrary(root, async (file) => {
    trashed.push(path.relative(root, file));
    fs.rmSync(file, { recursive: true });
  }, NOTES);
});
afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

const onDisk = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const put = (rel: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
};
const paths = async () => (await notes.list()).map((e) => e.path).sort();

test('the first start makes folders and keeps older notes, and later starts leave everything alone', async () => {
  await notes.start([{ name: 'My notes', text: 'my old notes' }]);
  assert.deepEqual(await paths(), ['Builds', 'Crafting', 'Leveling', 'My notes.md']);
  assert.equal(onDisk('My notes.md'), 'my old notes');
  await notes.remove('Leveling');
  await notes.start([]);
  assert.ok(!(await paths()).includes('Leveling'));
  await notes.start([{ name: 'My notes', text: 'more' }]);
  assert.deepEqual([onDisk('My notes.md'), onDisk('My notes 2.md')], ['my old notes', 'more']);
});

test('notes can be made, saved, renamed and moved between folders', async () => {
  await notes.start([]);
  const first = await notes.create('Crafting', false);
  assert.deepEqual([first, await notes.create('Crafting', false)], ['Crafting/New note.md', 'Crafting/New note 2.md']);
  assert.equal(await notes.save(first, 'Essence spam\nthen bench', ''), first);
  const boots = await notes.move(first, 'Crafting', 'Boots');
  assert.equal(boots, 'Crafting/Boots.md');
  const folder = await notes.create('Builds', true);
  assert.equal(await notes.move(boots, folder, 'Boots'), 'Builds/New folder/Boots.md');
  assert.equal(await notes.move(folder, '', 'RF Chieftain'), 'RF Chieftain');
  assert.equal(await notes.read('RF Chieftain/Boots.md'), 'Essence spam\nthen bench');
});

test('moving never replaces anything, and a folder can\'t go inside itself', async () => {
  put('A/Same.md', 'a');
  put('B/Same.md', 'b');
  put('A/Inner/x.md', 'x');
  await assert.rejects(notes.move('A/Same.md', 'B', 'Same'), /already a note called "Same"/);
  await assert.rejects(notes.move('A/Same.md', 'B', 'SAME'), /already a note/);
  await assert.rejects(notes.move('A', 'A/Inner', 'A'), /inside itself/);
  await assert.rejects(notes.move('A', 'a/inner', 'A'), /inside itself/);
  await assert.rejects(notes.move('A', 'Missing', 'A'), /isn't there any more/);
  assert.deepEqual([onDisk('A/Same.md'), onDisk('B/Same.md')], ['a', 'b']);
  assert.equal(await notes.move('A/Same.md', 'A', 'same'), 'A/same.md'); // only the capitals change
  assert.ok(fs.readdirSync(path.join(root, 'A')).includes('same.md'));
});

test('a note changed in another app keeps both versions', async () => {
  put('Builds/Cyclone.md', 'changed in Obsidian');
  assert.equal(await notes.save('Builds/Cyclone.md', 'changed in Toolbelt', 'original'), 'Builds/Cyclone (Toolbelt copy).md');
  assert.deepEqual([onDisk('Builds/Cyclone.md'), onDisk('Builds/Cyclone (Toolbelt copy).md')], ['changed in Obsidian', 'changed in Toolbelt']);
});

test('Windows line endings don\'t count as a change, and a deleted note is saved again', async () => {
  put('Guide.md', '\uFEFFone\r\ntwo');
  const text = await notes.read('Guide.md');
  assert.equal(text, 'one\ntwo');
  assert.equal(await notes.save('Guide.md', 'one\ntwo\nthree', text), 'Guide.md');
  assert.equal(await notes.save('Gone/Note.md', 'still typing', 'before'), 'Gone/Note.md');
  assert.equal(onDisk('Gone/Note.md'), 'still typing');
  assert.ok(!fs.readdirSync(root).some((f) => f.endsWith('.tmp')));
});

test('nothing outside the notes folder can be read or changed', async () => {
  await notes.start([]);
  fs.writeFileSync(path.join(base, 'secret.md'), 'secret');
  for (const bad of ['../secret.md', 'Crafting/../../secret.md', '..\\secret.md', 'C:/secret.md', '/secret.md', 'Crafting//x.md', './x.md', '.hidden/x.md']) {
    await assert.rejects(notes.read(bad), /isn't a place in these folders/, bad);
    await assert.rejects(notes.save(bad, 'x', ''), /isn't a place in these folders/, bad);
    await assert.rejects(notes.remove(bad), /isn't a place in these folders/, bad);
    await assert.rejects(notes.move('Crafting', bad, 'x'), /isn't a place in these folders/, bad);
    await assert.rejects(notes.create(bad, true), /isn't a place in these folders/, bad);
  }
  await assert.rejects(notes.move('Crafting', '', '../out'), /doesn't allow that name/);
  await assert.rejects(notes.remove(''), /Pick a note or folder/);
  await assert.rejects(notes.move('', 'Builds', 'x'), /Pick a note or folder/);
  await assert.rejects(notes.save('Crafting/run.bat', 'x', ''), /isn't a note/);
  assert.equal(fs.readFileSync(path.join(base, 'secret.md'), 'utf8'), 'secret');
  assert.deepEqual(trashed, []);
});

test('deleting goes to the Recycle Bin, and only notes are listed', async () => {
  put('Builds/Old/a.md', 'a');
  put('Builds/picture.png', 'x');
  put('.obsidian/app.md', 'x');
  assert.deepEqual(await paths(), ['Builds', 'Builds/Old', 'Builds/Old/a.md']);
  await notes.remove('Builds/Old');
  assert.deepEqual(trashed, [path.join('Builds', 'Old')]);
  await assert.rejects(notes.remove('Builds/Old'), /isn't there any more/);
});

test('search needs every word, in the name, folder or text', async () => {
  put('Crafting/Boots.md', 'Intro\n  Use Deafening Essence of Zeal  \nend');
  put('Builds/Cyclone.md', 'boots with move speed');
  assert.deepEqual(await notes.search('essence BOOTS'), [{ path: 'Crafting/Boots.md', line: 'Use Deafening Essence of Zeal' }]);
  assert.deepEqual((await notes.search('boots')).map((m) => m.path).sort(), ['Builds/Cyclone.md', 'Crafting/Boots.md']);
  assert.deepEqual(await notes.search('crafting'), [{ path: 'Crafting/Boots.md', line: '' }]);
  assert.deepEqual(await notes.search('  '), []);
});

test('names and paths', () => {
  for (const ok of ['3.30 builds', 'Boots & gloves', 'Économie', 'Console']) assert.equal(nameProblem(ok), undefined, ok);
  for (const bad of ['', 'a/b', 'a\\b', 'what?', 'CON', 'nul.txt', 'ends.', '..', '.hidden', 'x'.repeat(81)]) assert.ok(nameProblem(bad), bad);
  assert.deepEqual([parentOf('A/B/c.md'), parentOf('c.md'), nameOf('A/v1.2.md', false), nameOf('A/x.md', true)], ['A/B', '', 'v1.2', 'x.md']);
  assert.deepEqual([afterMove('A/b.md', 'A', 'C/A'), afterMove('AB/b.md', 'A', 'C')], ['C/A/b.md', 'AB/b.md']);
  assert.deepEqual([isInside('AB', 'A'), isInside('A/b', 'A')], [false, true]);
});

test('saved searches use the same library, with examples and their own file type', async () => {
  const other = path.join(base, 'Regex');
  const searches = createLibrary(other, async () => undefined, {
    extension: '.json', noun: 'search', folders: ['Maps', 'Vendors'], files: [['Maps/Safe', '{}']],
  });
  await searches.start([{ name: 'Old: search?', text: 'a' }, { name: 'Six links', text: 'b' }]);
  assert.deepEqual((await searches.list()).map((e) => e.path).sort(), ['Maps', 'Maps/Safe.json', 'My search.json', 'Six links.json', 'Vendors']);
  assert.equal(await searches.create('Beasts', false, 'Beasts search', '{"a":1}'), 'Beasts/Beasts search.json');
  assert.equal(await searches.read('Beasts/Beasts search.json'), '{"a":1}');
  assert.equal(await searches.move('Beasts/Beasts search.json', 'Maps', 'Red'), 'Maps/Red.json');
  assert.equal(nameOf('Maps/Red.json', false), 'Red');
  await assert.rejects(searches.read('Maps/Red.md'), /isn't a search/);
  await assert.rejects(searches.create('Maps', false, '../x'), /doesn't allow that name/);
});
