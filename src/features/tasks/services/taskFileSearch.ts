import { promises as fs } from "node:fs";
import path from "node:path";
import { listTaskFiles } from "../../../lib/tasks-core.ts";

const IGNORED = new Set([
  "node_modules",
  ".next",
  ".git",
  ".taskdir",
  ".browser-sessions",
  "dist",
  "build",
  "out",
  ".turbo",
  ".vercel",
]);

export const MAX_FILE_SEARCH_RESULTS = 50;
const FILE_SEARCH_CACHE_TTL_MS = 2_000;

interface FileSearchCache {
  root: string;
  excludeKey: string;
  loadedAt: number;
  paths: string[];
}

let fileSearchCache: FileSearchCache | null = null;

export function clearFileSearchCache(): void {
  fileSearchCache = null;
}

function shouldSkipEntry(name: string): boolean {
  if (IGNORED.has(name)) return true;
  if (name.startsWith(".") && name !== ".gitignore" && name !== ".mcp.json") {
    return name !== ".env.example";
  }
  return false;
}

function samePath(a: string, b: string): boolean {
  const norm = (p: string) => {
    const r = path.resolve(p);
    return process.platform === "win32" ? r.toLowerCase() : r;
  };
  return norm(a) === norm(b);
}

async function walk(
  root: string,
  current: string,
  out: string[],
  exclude: readonly string[],
): Promise<void> {
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(current, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (shouldSkipEntry(entry.name)) continue;

    const abs = path.join(current, entry.name);
    const rel = path.relative(root, abs).split(path.sep).join("/");
    if (entry.isDirectory()) {
      if (exclude.some((x) => samePath(x, abs))) continue;
      await walk(root, abs, out, exclude);
    } else if (entry.isFile()) {
      out.push(rel);
    }
  }
}

async function getSearchablePaths(root: string, exclude: readonly string[]): Promise<string[]> {
  const now = Date.now();
  const excludeKey = exclude.join("\0");
  if (
    fileSearchCache?.root === root &&
    fileSearchCache.excludeKey === excludeKey &&
    now - fileSearchCache.loadedAt < FILE_SEARCH_CACHE_TTL_MS
  ) {
    return fileSearchCache.paths;
  }

  const paths: string[] = [];
  await walk(root, root, paths, exclude);
  fileSearchCache = { root, excludeKey, loadedAt: now, paths };
  return paths;
}

// `exclude` lists absolute directories to leave out, e.g. the tasks folder
// when it lives outside .taskdir/ (task files are offered per task instead).
export async function searchFiles(
  root: string,
  query: string,
  exclude: readonly string[] = [],
): Promise<string[]> {
  const q = query.toLowerCase().trim();
  const paths = await getSearchablePaths(root, exclude);
  const out = q
    ? paths.filter((rel) => rel.toLowerCase().includes(q))
    : [...paths];
  out.sort((a, b) => {
    if (q) {
      const ai = a.toLowerCase().indexOf(q);
      const bi = b.toLowerCase().indexOf(q);
      if (ai !== bi) return ai - bi;
    }
    return a.length - b.length || a.localeCompare(b);
  });
  return out.slice(0, MAX_FILE_SEARCH_RESULTS);
}

export interface TaskFileMatch {
  // Bare filename inside the task folder (what a link to it uses).
  name: string;
  image: boolean;
}

// Files in one task's own folder (markdown and attachments, not folders)
// whose name contains the query; listed above project files in the # picker.
export async function searchTaskFiles(taskId: string, query: string): Promise<TaskFileMatch[]> {
  let entries;
  try {
    entries = await listTaskFiles(taskId);
  } catch {
    return [];
  }
  const q = query.toLowerCase().trim();
  return entries
    .filter((e) => e.kind !== "folder")
    .filter((e) => !q || e.name.toLowerCase().includes(q))
    .sort((a, b) => {
      if (q) {
        const ai = a.name.toLowerCase().indexOf(q);
        const bi = b.name.toLowerCase().indexOf(q);
        if (ai !== bi) return ai - bi;
      }
      return a.name.localeCompare(b.name);
    })
    .slice(0, MAX_FILE_SEARCH_RESULTS)
    .map((e) => ({ name: e.name, image: e.kind === "image" }));
}
