/**
 * File tasks ("find the files in Downloads that are clearly unnecessary", "clean up my Desktop").
 * Reflex inspects real files through the host's file tools, explains every proposal, and only
 * moves files to the Trash (recoverable) after an explicit confirmation from the permission kernel.
 */

export interface FileEntry {
  path: string;
  name: string;
  size: number;
  modifiedAt: number;
  isDir: boolean;
  /** Content hash, filled in by the host only for same-size candidates. */
  hash?: string;
}

export interface FileTools {
  /** Absolute path for a known folder name ("downloads", "desktop", …) or a `~/…`/absolute path; null if unknown. */
  resolveFolder(name: string): Promise<string | null>;
  /** Direct children of `dir` (hidden files excluded). */
  list(dir: string, signal?: AbortSignal): Promise<FileEntry[]>;
  /** Content hash of a file (for duplicate detection). */
  hash(path: string, signal?: AbortSignal): Promise<string>;
  /** Move files to the system Trash / Recycle Bin (recoverable). */
  trash(paths: string[]): Promise<{ ok: string[]; failed: { path: string; error: string }[] }>;
  exists(path: string): Promise<boolean>;
}

export type FileIntent = "find" | "clean" | "list" | "large" | "duplicates";

export interface FileTask {
  folder: string;
  intent: FileIntent;
  /** File kinds the user wants kept ("keep the PDFs"). */
  keepKinds: FileKind[];
  /** Only files older than this many days, when the user said so. */
  olderThanDays?: number;
}

export type FileKind = "installer" | "archive" | "document" | "image" | "video" | "audio" | "code" | "partial" | "other";

const KNOWN_FOLDERS = ["downloads", "desktop", "documents", "pictures", "photos", "movies", "videos", "music", "home"];

const KIND_WORDS: [RegExp, FileKind][] = [
  [/\b(pdfs?|documents?|docs?|spreadsheets?|presentations?)\b/i, "document"],
  [/\b(images?|photos?|pictures?|screenshots?|pics)\b/i, "image"],
  [/\b(videos?|movies?|recordings?)\b/i, "video"],
  [/\b(music|audio|songs?)\b/i, "audio"],
  [/\b(installers?|dmgs?|pkgs?|setups?)\b/i, "installer"],
  [/\b(zips?|archives?)\b/i, "archive"],
  [/\b(code|projects?|repos?)\b/i, "code"],
];

/** Detect a request about files in a folder. Returns null for everything else. */
export function parseFileTask(text: string): FileTask | null {
  const t = text.trim();
  const folderMatch =
    t.match(/\b(?:in|from|inside|of|clean(?:\s+up)?|tidy(?:\s+up)?|clear(?:\s+out)?|organi[sz]e)\s+(?:my\s+|the\s+)?(downloads|desktop|documents|pictures|photos|movies|videos|music|home)(?:\s+folder)?\b/i) ??
    t.match(/\b(?:my\s+|the\s+)(downloads|desktop|documents|pictures|photos|movies|videos|music)(?:\s+folder)?\b/i) ??
    t.match(/(?:^|\s)((?:~|\/)[^\s"']+)/);
  if (!folderMatch) return null;
  const folder = folderMatch[1];
  if (!KNOWN_FOLDERS.includes(folder.toLowerCase()) && !/^[~/]/.test(folder)) return null;
  const aboutFiles = /\b(files?|folder|clean(?:\s+up)?|tidy|clear(?:\s+out)?|unnecessary|useless|junk|unneeded|not needed|don'?t need|old|large|big|biggest|duplicates?|delete|remove|trash|organi[sz]e|what'?s in|space|storage)\b/i.test(t);
  if (!aboutFiles) return null;
  let intent: FileIntent = "find";
  if (/\b(duplicates?|copies)\b/i.test(t)) intent = "duplicates";
  else if (/\b(large|big|biggest|largest|taking up space)\b/i.test(t) && !/\bunnecessary|useless|junk\b/i.test(t)) intent = "large";
  else if (/^(?:please\s+)?(?:clean|tidy|clear|delete|remove|trash|get rid of|empty)\b/i.test(t) || /\b(delete|remove|trash|get rid of)\b/i.test(t)) intent = "clean";
  else if (/\b(what'?s in|list|show me (?:the )?files)\b/i.test(t) && !/\bunnecessary|useless|junk|unneeded\b/i.test(t)) intent = "list";
  const keepKinds: FileKind[] = [];
  const keep = t.match(/\bkeep(?:ing)?\s+(?:the\s+|my\s+|all\s+)?(.+?)(?:[.,;]|$)/i);
  if (keep) for (const [re, kind] of KIND_WORDS) if (re.test(keep[1])) keepKinds.push(kind);
  const older = t.match(/\bolder than\s+(\d+)\s*(day|week|month|year)s?\b/i);
  const olderThanDays = older ? Number(older[1]) * { day: 1, week: 7, month: 30, year: 365 }[older[2].toLowerCase() as "day"] : undefined;
  return { folder, intent, keepKinds, ...(olderThanDays ? { olderThanDays } : {}) };
}

const EXT_KIND: Record<string, FileKind> = {};
for (const e of ["dmg", "pkg", "mpkg", "exe", "msi", "msix", "appx", "deb", "rpm", "appimage", "apk", "iso"]) EXT_KIND[e] = "installer";
for (const e of ["zip", "tar", "gz", "tgz", "bz2", "xz", "7z", "rar"]) EXT_KIND[e] = "archive";
for (const e of ["pdf", "doc", "docx", "xls", "xlsx", "csv", "ppt", "pptx", "key", "pages", "numbers", "txt", "md", "rtf", "odt", "ods", "epub"]) EXT_KIND[e] = "document";
for (const e of ["png", "jpg", "jpeg", "gif", "heic", "webp", "svg", "tiff", "bmp", "raw"]) EXT_KIND[e] = "image";
for (const e of ["mp4", "mov", "mkv", "avi", "webm", "m4v"]) EXT_KIND[e] = "video";
for (const e of ["mp3", "wav", "m4a", "aac", "flac", "ogg"]) EXT_KIND[e] = "audio";
for (const e of ["js", "ts", "py", "java", "go", "rs", "c", "cpp", "h", "swift", "json", "yml", "yaml", "html", "css", "ipynb"]) EXT_KIND[e] = "code";
for (const e of ["crdownload", "part", "partial", "download", "tmp", "opdownload"]) EXT_KIND[e] = "partial";

export function extOf(name: string): string {
  const m = name.toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1] : "";
}

export function kindOf(entry: Pick<FileEntry, "name" | "isDir">): FileKind {
  if (entry.isDir) return /\.app$/i.test(entry.name) ? "installer" : "other";
  return EXT_KIND[extOf(entry.name)] ?? "other";
}

export interface CleanupProposal {
  entry: FileEntry;
  kind: FileKind;
  /** Plain-language reason shown to the user. */
  reason: string;
  /** Only "clear" proposals are offered for the Trash; "maybe" ones are listed for information. */
  certainty: "clear" | "maybe";
}

const DAY = 86_400_000;

/** "report (1).pdf" / "report copy.pdf" / "report-2.pdf" → "report.pdf". */
export function originalName(name: string): string | null {
  const m = name.match(/^(.*?)(?:\s\(\d+\)|\scopy(?:\s\d+)?|-\d)(\.[^.]+)?$/i);
  return m && m[1] ? `${m[1]}${m[2] ?? ""}` : null;
}

export function fmtSize(n: number): string {
  if (n < 1024) return `${n} B`;
  const u = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
}

/**
 * Deterministic classification of "clearly unnecessary" files. Conservative on purpose:
 * documents, photos and code are never proposed unless they are byte-identical duplicates.
 */
export function classifyForCleanup(entries: FileEntry[], task: FileTask, now: number): { proposals: CleanupProposal[]; kept: number } {
  const byName = new Map(entries.map((e) => [e.name.toLowerCase(), e]));
  const dirs = new Set(entries.filter((e) => e.isDir).map((e) => e.name.toLowerCase()));
  const proposals: CleanupProposal[] = [];
  for (const e of entries) {
    const kind = kindOf(e);
    if (task.keepKinds.includes(kind)) continue;
    const ageDays = (now - e.modifiedAt) / DAY;
    if (task.olderThanDays !== undefined && ageDays < task.olderThanDays) continue;
    const propose = (reason: string, certainty: CleanupProposal["certainty"] = "clear") => proposals.push({ entry: e, kind, reason, certainty });

    if (e.isDir) continue;
    if (kind === "partial") {
      propose(ageDays >= 1 ? "Unfinished download that was never completed" : "Download in progress or interrupted", ageDays >= 1 ? "clear" : "maybe");
      continue;
    }
    if (e.size === 0) {
      propose("Empty file (0 bytes)");
      continue;
    }
    const orig = originalName(e.name);
    const twin = orig ? byName.get(orig.toLowerCase()) : undefined;
    if (twin && !twin.isDir && twin.size === e.size && (!e.hash || !twin.hash || e.hash === twin.hash)) {
      propose(`Exact duplicate of “${twin.name}”`, e.hash && twin.hash ? "clear" : "maybe");
      continue;
    }
    if (kind === "installer") {
      if (ageDays >= 3) propose(`Installer downloaded ${Math.floor(ageDays)} days ago — the app is usually installed already`);
      else propose("Installer downloaded recently — you may still need it", "maybe");
      continue;
    }
    if (kind === "archive") {
      const stem = e.name.replace(/\.(tar\.gz|tar\.bz2|tar\.xz|[^.]+)$/i, "").toLowerCase();
      if (dirs.has(stem)) {
        propose(`Archive already extracted into the “${e.name.replace(/\.(tar\.gz|tar\.bz2|tar\.xz|[^.]+)$/i, "")}” folder`);
        continue;
      }
    }
  }
  const order = { clear: 0, maybe: 1 };
  proposals.sort((a, b) => order[a.certainty] - order[b.certainty] || b.entry.size - a.entry.size);
  return { proposals, kept: entries.length - proposals.filter((p) => p.certainty === "clear").length };
}

/** Same-size groups worth hashing to confirm exact duplicates. */
export function duplicateCandidates(entries: FileEntry[]): FileEntry[] {
  const byName = new Map(entries.map((e) => [e.name.toLowerCase(), e]));
  const out = new Set<FileEntry>();
  for (const e of entries) {
    if (e.isDir) continue;
    const orig = originalName(e.name);
    const twin = orig ? byName.get(orig.toLowerCase()) : undefined;
    if (twin && !twin.isDir && twin.size === e.size && e.size > 0) {
      out.add(e);
      out.add(twin);
    }
  }
  return [...out];
}

/** The largest files, for "what's taking up space in Downloads". */
export function largestFiles(entries: FileEntry[], n = 10): FileEntry[] {
  return entries.filter((e) => !e.isDir).sort((a, b) => b.size - a.size).slice(0, n);
}
