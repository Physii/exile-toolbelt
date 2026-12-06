import type { RegexData } from './regex.ts';

export interface Category { type: string; label: string; group: string; source: 'exchange' | 'stash' }

export interface Row {
  name: string; icon?: string; chaos: number; divine?: number; change?: number; spark?: (number | null)[];
  listings?: number; volume?: number; detail?: string; lowConfidence?: boolean;
}

export interface Catalog { leagues: string[]; categories: Category[] }
/** fetchedAt is when poe.ninja made these prices. */
export interface Prices { rows: Row[]; divineInChaos?: number; fetchedAt: number; stale?: boolean }

export interface Item {
  itemClass: string; rarity: string; name: string; baseType: string;
  itemLevel?: number; links: number; gemLevel?: number; quality: number; stack: number;
  corrupted: boolean; identified: boolean;
  /** For captured beasts: the kind of beast, such as "Vivid Vulture". Its name is random. */
  beast?: string;
  /** For Viscera (Wickerman parts): where it goes, and its lines with # for numbers. */
  viscera?: { slot?: 'head' | 'body' | 'arm' | 'leg'; lines: string[] };
}

/** One thing to search for: a mod, a defence, or an on/off chip such as "6 links". */
export interface Filter {
  label: string; tags: string[]; on: boolean;
  tier?: number;
  /** What the mod can roll, such as "57 to 63". */
  roll?: string;
  min?: number; max?: number;
  /** Shown as an on/off chip, without number boxes. */
  chip?: boolean;
  /** Worked out rather than written on the item, or the same on every copy, so it starts hidden and unticked. */
  extra?: boolean;
  /** The stat has no number to search for. */
  flag?: boolean;
  /** The trade site counts this stat the other way round (negative numbers). */
  flip?: boolean;
  /** Trade stat ids. With more than one, an item needs any one of them. */
  ids?: string[];
  /** Or a trade filter, such as ['armour_filters', 'es']. */
  path?: [group: string, key: string];
  option?: string;
}

export interface SearchPreset {
  name: string;
  /** A unique's name. */
  title?: string;
  type?: string; variant?: string; category?: string; categoryName?: string; rarity?: string;
  filters: Filter[];
}

export interface SearchForm {
  presets: SearchPreset[];
  /** Mods with no matching trade stat, so they can't be searched. */
  unknown: string[];
  /** The trade site's name for something sold in bulk. It has no presets. */
  bulk?: string;
}

/** Instant buyout only, anything you can buy now, or everything including offline sellers. */
export type ListingStatus = 'securable' | 'available' | 'any';

export interface CheckResult {
  /** The same number means the same check with more filled in. */
  id?: number;
  /** Still looking up the price. */
  loading?: boolean;
  /** The league to search. Missing if it isn't known yet. */
  league?: string;
  search?: SearchForm;
  item?: Item;
  /** Prices that match this exact item. */
  exact: Row[];
  /** Same item but another variant (links, gem level, roll). */
  other: Row[];
  divineInChaos?: number;
  tradeUrl?: string;
  wikiUrl?: string;
  message?: string;
}

export interface Hotkeys { panel: string; check: string; wiki: string; bar: string }
export interface QuickSearch { name: string; text: string }
export interface QuickGroup { name: string; searches: QuickSearch[] }
export interface NamedText { name: string; text: string }
export interface Watched { type: string; name: string; detail?: string }
export interface Rect { x: number; y: number; width: number; height: number }

export interface Settings {
  version: number;
  league: string; opacity: number; hotkeys: Hotkeys;
  /** Only used by older versions. These are files now (src/main/library.ts). */
  notes: string;
  regexes: NamedText[];
  links: NamedText[]; watchlist: Watched[];
  /** Whether to ask before downloading an update, or download it and install it when Toolbelt closes. */
  updates: 'ask' | 'auto';
  /** Hide the panel when another app, such as the game, is clicked. */
  hideOnClickAway: boolean;
  /** The user has read the note about where live listings come from. */
  readListingsNote: boolean;
  bounds?: Rect;
  /** The quick bar's groups (undefined until it's first set up), whether it's turned on, and where it was dragged to. */
  quickBar?: QuickGroup[];
  barShown: boolean;
  barPosition?: { x: number; y: number };
}

export type SettingsPatch = Partial<Omit<Settings, 'bounds' | 'version' | 'barShown' | 'barPosition'>>;
export interface UpdateState {
  status: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'error' | 'dev';
  /** This version, and the newest one on GitHub when there is one. */
  version: string; latest?: string;
  percent?: number; error?: string; checkedAt?: number;
}

export interface SettingsState { settings: Settings; failedHotkeys: string[] }
export type ToolAction = 'back' | 'forward' | 'reload' | 'home';
export interface ToolsState {
  /** The tool or page being shown, and every one that's open. */
  active: string; open: string[];
  /** Open pages that aren't tools. */
  pages: { id: string; name: string }[];
  url: string; title: string; loading: boolean; canGoBack: boolean; canGoForward: boolean; hasHome: boolean;
  error?: string; message?: string;
}

export type ListingsRequest =
  | { kind: 'items'; league: string; query: object }
  | { kind: 'bulk'; league: string; want: string; have: 'chaos' | 'divine'; status: 'online' | 'any' };

export interface Listing {
  price: string;
  /** More about the price, such as "1 chaos for 5". */
  note?: string;
  /** Item level, gem level and quality, or stock. */
  detail: string;
  corrupted: boolean;
  /** When it was listed. */
  listed: string;
  seller: 'Instant' | 'Online' | 'AFK' | 'Offline';
  /** How many of these the seller has listed. */
  count: number;
}

export interface ListingsPage { id: string; total: number; listings: Listing[]; more: boolean }

/** A folder, or a note or saved search. Paths look like "Crafting/Boots.md" (see note-paths.ts). */
export interface FileEntry { path: string; folder: boolean }
export interface FileMatch {
  path: string;
  /** The first line that matches, for notes. */
  line: string;
}
export type LibraryKind = 'notes' | 'regexes';

export interface Api {
  catalog(): Promise<Catalog>;
  prices(type: string): Promise<Prices>;
  checkText(text: string): Promise<CheckResult>;
  getSettings(): Promise<SettingsState>;
  saveSettings(patch: SettingsPatch): Promise<SettingsState>;
  copy(text: string): Promise<void>;
  /** Types a search into the game's open search box. */
  pasteSearch(text: string): Promise<void>;
  /** Shows a tool, or a page that's already open, without reloading it. */
  openTool(id: string): Promise<void>;
  /** Opens a link in a lookup page, leaving every tool's page alone. */
  lookUp(url: string): Promise<void>;
  closeTool(id: string): Promise<void>;
  toolAction(action: ToolAction): Promise<void>;
  /** Where the tool's page goes, or null to hide it. */
  toolsBounds(rect: Rect | null): Promise<void>;
  openExternal(url: string): Promise<void>;
  /** The price panel's content height, so its window can fit it. Null = as tall as the game. */
  popupSize(height: number | null): Promise<void>;
  /** Live listings. Only call these when the user asks. */
  searchListings(request: ListingsRequest): Promise<ListingsPage>;
  moreListings(id: string): Promise<ListingsPage>;
  listFiles(kind: LibraryKind): Promise<FileEntry[]>;
  readFile(kind: LibraryKind, path: string): Promise<string>;
  /** `was` is the text it was based on. Returns the file's path, which is a copy's if another app changed it. */
  saveFile(kind: LibraryKind, path: string, text: string, was: string): Promise<string>;
  /** Makes a file or folder with a spare name, and returns its path. */
  createFile(kind: LibraryKind, parent: string, folder: boolean, name?: string, text?: string): Promise<string>;
  /** Moves or renames a file or folder, and returns its new path. */
  moveFile(kind: LibraryKind, path: string, parent: string, name: string): Promise<string>;
  /** Moves a file or folder to the Recycle Bin. */
  deleteFile(kind: LibraryKind, path: string): Promise<void>;
  searchFiles(kind: LibraryKind, query: string): Promise<FileMatch[]>;
  openFolder(kind: LibraryKind): Promise<void>;
  /** The modifiers and names for the search builder. */
  regexData(): Promise<RegexData>;
  getUpdate(): Promise<UpdateState>;
  checkUpdate(): Promise<UpdateState>;
  downloadUpdate(): Promise<UpdateState>;
  installUpdate(): Promise<void>;
  onUpdate(cb: (s: UpdateState) => void): void;
  hide(): Promise<void>;
  /** The quick bar's size, so its window can fit it. */
  barSize(width: number, height: number): Promise<void>;
  /** Saved settings, whenever they change. */
  onSettings(cb: (s: SettingsState) => void): void;
  onTools(cb: (s: ToolsState) => void): void;
  onShowTab(cb: (tab: string) => void): void;
  onCheck(cb: (r: CheckResult) => void): void;
}
