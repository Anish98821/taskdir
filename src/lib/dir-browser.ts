// Folder listing for the in-page folder picker (Settings → project → tasks
// directory). Browsers can't reveal real folder paths and a native dialog
// from the background server opens behind the browser on Windows, so the
// page browses folders through the local server instead.
import { promises as fs, existsSync } from "node:fs";
import path from "node:path";

export interface DirListing {
  // Absolute path being shown.
  path: string;
  // Absolute parent, or null at a filesystem root.
  parent: string | null;
  // Sub-folders (hidden ones excluded), sorted by name.
  dirs: { name: string; path: string }[];
  // Drive roots on Windows ("C:\\", "D:\\"); a single "/" elsewhere.
  roots: string[];
}

function driveRoots(): string[] {
  if (process.platform !== "win32") return ["/"];
  const out: string[] = [];
  for (let c = 65; c <= 90; c++) {
    const root = `${String.fromCharCode(c)}:\\`;
    if (existsSync(root)) out.push(root);
  }
  return out;
}

// Lists the folders in `target` (absolute, or relative to `base`). Falls back
// to the nearest existing ancestor when `target` doesn't exist yet, so a
// not-yet-created tasks folder still opens somewhere sensible.
export async function listDirs(target: string, base: string): Promise<DirListing> {
  let dir = path.resolve(base, target || ".");
  for (;;) {
    const stat = await fs.stat(dir).catch(() => null);
    if (stat?.isDirectory()) break;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  const dirs = entries
    // Hidden folders are skipped, except .taskdir (the default home of tasks).
    .filter(
      (e) =>
        e.isDirectory() &&
        (e.name === ".taskdir" || (!e.name.startsWith(".") && !e.name.startsWith("$"))),
    )
    .map((e) => ({ name: e.name, path: path.join(dir, e.name) }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  const parent = path.dirname(dir);
  return { path: dir, parent: parent === dir ? null : parent, dirs, roots: driveRoots() };
}

// How a chosen folder is stored: relative to the project root when it's
// inside it (portable across checkouts), absolute otherwise.
export function toConfigPath(abs: string, root: string): string {
  const rel = path.relative(root, abs);
  if (!rel) return ".";
  if (rel.startsWith("..") || path.isAbsolute(rel)) return abs;
  return rel.split(path.sep).join("/");
}
