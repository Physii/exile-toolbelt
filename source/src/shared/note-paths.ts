// Paths for notes and saved searches, such as "Crafting/Boots.md". They always use / and never start with it. "" is the top level.

/** Whether Windows allows this as a file or folder name. Names that start with a dot are hidden, like .obsidian. */
export const isSafeName = (name: string) => !!name && !/[<>:"/\\|?*\u0000-\u001f]/.test(name) && !/^\.|[. ]$|^ /.test(name)
  && !/^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\.|$)/i.test(name);

/** What's wrong with a name someone typed, if anything. */
export function nameProblem(name: string): string | undefined {
  if (!name) return 'Enter a name.';
  if (name.length > 80) return 'Use 80 characters or fewer.';
  if (!isSafeName(name)) return 'Windows doesn\'t allow that name. Avoid < > : " / \\ | ? * and don\'t start or end it with a dot.';
  return undefined;
}

export const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
export const joinPath = (parent: string, name: string) => (parent ? `${parent}/${name}` : name);

/** The name to show: without the folders before it, or a file's .md or .json. */
export function nameOf(path: string, folder: boolean): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return folder ? name : name.replace(/\.(md|json)$/i, '');
}

export const isInside = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);

/** Where a path ends up after `from` moves to `to`. */
export const afterMove = (path: string, from: string, to: string) => (isInside(path, from) ? to + path.slice(from.length) : path);
