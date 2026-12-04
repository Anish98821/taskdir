import { promises as fs } from "node:fs";
import path from "node:path";
import {
  CANONICAL_FILES,
  INLINE_FILES,
  MODES,
  PRIORITIES,
  STATUSES,
  type Mode,
  type Priority,
  type Status,
  type Task,
  type TaskAttachment,
  type TaskFile,
  type TaskMeta,
  type TaskSummary,
} from "./task-types.ts";
import { kindFor, mimeFor } from "./tasks/file-kind.ts";
import { fireHooks } from "./hooks.ts";
import { DEFAULT_MODE_ID } from "./modes-types.ts";
import { isConfiguredStatus } from "./statuses.ts";
import { parseFolderName, slugify, type ParsedFolder } from "./tasks/identity.ts";
import { parseMetaToml, stringifyMetaToml } from "./tasks/meta-toml.ts";
import { ensureTasksDir, tasksDir } from "./tasks/paths.ts";
import {
  assertSafeAttachmentName,
  assertSafeFilename,
  isMode,
  isPriority,
  isReservedFilename,
  isStatus,
  sanitizeAttachmentName,
} from "./tasks/validation.ts";

export {
  CANONICAL_FILES,
  INLINE_FILES,
  MODES,
  PRIORITIES,
  STATUSES,
  type Mode,
  type Priority,
  type Status,
  type Task,
  type TaskAttachment,
  type TaskFile,
  type TaskMeta,
  type TaskSummary,
};

const FILE_ORDER: readonly string[] = CANONICAL_FILES;

export { tasksDir };

interface TaskIndex {
  dir: string;
  parsed: ParsedFolder[];
  byId: Map<string, ParsedFolder>;
}

export function invalidateTaskIndex(): void {
  // Kept for callers that conceptually invalidate task data. The task index is
  // loaded from disk on demand so external MCP/hook writes are visible.
}

async function readSummary(dir: string, parsed: ParsedFolder): Promise<TaskSummary | null> {
  const taskPath = path.join(dir, parsed.folder);
  try {
    const [statusRaw, metaRaw, entries] = await Promise.all([
      fs.readFile(path.join(taskPath, "status"), "utf8"),
      fs.readFile(path.join(taskPath, "meta.toml"), "utf8"),
      fs.readdir(taskPath, { withFileTypes: true }).catch(() => []),
    ]);
    const status = statusRaw.trim();
    if (!isStatus(status)) return null;
    const meta = parseMetaToml(metaRaw);
    const fileStats = await Promise.all(
      entries
        .filter((e) => e.isFile() && !e.name.startsWith("."))
        .map((e) =>
          fs.stat(path.join(taskPath, e.name)).catch(() => null),
        ),
    );
    const lastActiveMs = fileStats.reduce<number>(
      (max, s) => (s && s.mtimeMs > max ? s.mtimeMs : max),
      0,
    );
    return {
      id: parsed.id,
      slug: parsed.slug,
      folder: parsed.folder,
      status,
      meta,
      lastActiveMs,
    };
  } catch {
    return null;
  }
}

async function loadTaskIndex(): Promise<TaskIndex> {
  const dir = await ensureTasksDir();
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const parsed = entries
    .filter((e) => e.isDirectory())
    .map((e) => parseFolderName(e.name))
    .filter((p): p is ParsedFolder => p !== null);
  return {
    dir,
    parsed,
    byId: new Map(parsed.map((p) => [p.id, p])),
  };
}

export interface ListFilter {
  status?: Status;
  tag?: string;
  priority?: Priority;
}

export async function listTasks(filter: ListFilter = {}): Promise<TaskSummary[]> {
  const { dir, parsed } = await loadTaskIndex();
  const summaries = (await Promise.all(parsed.map((p) => readSummary(dir, p))))
    .filter((t): t is TaskSummary => t !== null);
  return summaries.filter((t) => {
    if (filter.status && t.status !== filter.status) return false;
    if (filter.priority && t.meta.priority !== filter.priority) return false;
    if (filter.tag && !t.meta.tags.includes(filter.tag)) return false;
    return true;
  });
}

async function findFolderById(id: string): Promise<ParsedFolder | null> {
  const { byId } = await loadTaskIndex();
  return byId.get(id) ?? null;
}

export async function getTask(id: string): Promise<Task | null> {
  const dir = tasksDir();
  const parsed = await findFolderById(id);
  if (!parsed) return null;
  const summary = await readSummary(dir, parsed);
  if (!summary) return null;
  const taskPath = path.join(dir, parsed.folder);
  const entries = await fs.readdir(taskPath, { withFileTypes: true });
  const mdNames = entries
    .filter((e) => e.isFile() && isMarkdownName(e.name))
    .map((e) => e.name)
    .sort((a, b) => {
      const ai = FILE_ORDER.indexOf(a);
      const bi = FILE_ORDER.indexOf(b);
      if (ai !== -1 || bi !== -1) {
        return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
      }
      return a.localeCompare(b);
    });
  const files = await Promise.all(
    mdNames.map(async (name) => {
      const filePath = path.join(taskPath, name);
      const [content, stat] = await Promise.all([
        fs.readFile(filePath, "utf8"),
        fs.stat(filePath),
      ]);
      return { name, content, mtimeMs: stat.mtimeMs };
    }),
  );
  const attachments = await readAttachments(taskPath, entries);
  return { ...summary, path: taskPath, files, attachments };
}

function isMarkdownName(name: string): boolean {
  return name.endsWith(".md") && !name.startsWith(".");
}

// Everything in a task folder that isn't a markdown tab or taskdir's own
// bookkeeping: dropped images, logs, PDFs, sub-folders.
async function readAttachments(
  taskPath: string,
  entries: import("node:fs").Dirent[],
): Promise<TaskAttachment[]> {
  const candidates = entries.filter(
    (e) =>
      (e.isFile() || e.isDirectory()) &&
      !e.name.startsWith(".") &&
      !isReservedFilename(e.name) &&
      !(e.isFile() && isMarkdownName(e.name)),
  );
  const out = await Promise.all(
    candidates.map(async (e): Promise<TaskAttachment | null> => {
      const stat = await fs.stat(path.join(taskPath, e.name)).catch(() => null);
      if (!stat) return null;
      const isDir = stat.isDirectory();
      return {
        name: e.name,
        kind: isDir ? "folder" : kindFor(e.name),
        mime: isDir ? "inode/directory" : mimeFor(e.name),
        size: isDir ? 0 : stat.size,
        mtimeMs: stat.mtimeMs,
      };
    }),
  );
  return out
    .filter((a): a is TaskAttachment => a !== null)
    .sort((a, b) =>
      a.kind === "folder" && b.kind !== "folder"
        ? 1
        : b.kind === "folder" && a.kind !== "folder"
          ? -1
          : a.name.localeCompare(b.name),
    );
}

async function taskPathById(id: string): Promise<string> {
  const parsed = await findFolderById(id);
  if (!parsed) throw new Error(`task not found: ${id}`);
  return path.join(tasksDir(), parsed.folder);
}

export async function taskFolderPath(id: string): Promise<string> {
  return taskPathById(id);
}

async function exists(p: string): Promise<boolean> {
  return fs.stat(p).then(
    () => true,
    () => false,
  );
}

// "shot.png" -> "shot (1).png", "shot (2).png", … until the name is free.
async function uniqueName(dir: string, name: string): Promise<string> {
  if (!(await exists(path.join(dir, name)))) return name;
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  for (let i = 1; i < 10_000; i++) {
    const candidate = `${stem} (${i})${ext}`;
    if (!(await exists(path.join(dir, candidate)))) return candidate;
  }
  throw new Error(`could not find a free filename for ${name}`);
}

export interface AddedFile {
  name: string;
  path: string;
  size: number;
}

export interface AddFileOptions {
  // Replace a file of the same name instead of picking "name (1).ext".
  overwrite?: boolean;
  // Fail if the name is taken (instead of picking a free one).
  failIfExists?: boolean;
}

// Writes bytes into a task folder under a sanitized version of `rawName`.
// Used by web uploads (drag and drop) and the add_file tool.
export async function addFile(
  id: string,
  rawName: string,
  data: Uint8Array,
  opts: AddFileOptions = {},
): Promise<AddedFile> {
  const dir = await taskPathById(id);
  const safe = sanitizeAttachmentName(rawName);
  assertSafeAttachmentName(safe);
  const target = path.join(dir, safe);
  if ((await exists(target)) && (await fs.stat(target)).isDirectory()) {
    throw new Error(`a folder named ${safe} already exists in task ${id}`);
  }
  let name = safe;
  if (!opts.overwrite) {
    if (opts.failIfExists && (await exists(target))) {
      throw new Error(`file already exists: ${safe} (pass overwrite to replace it)`);
    }
    name = await uniqueName(dir, safe);
  }
  const filePath = path.join(dir, name);
  await fs.writeFile(filePath, data);
  return { name, path: filePath, size: data.byteLength };
}

// Copies a file from anywhere on disk into a task folder.
export async function copyFileIntoTask(
  id: string,
  sourcePath: string,
  name?: string,
  opts: AddFileOptions = {},
): Promise<AddedFile> {
  const stat = await fs.stat(sourcePath).catch(() => null);
  if (!stat) throw new Error(`source file not found: ${sourcePath}`);
  if (!stat.isFile()) throw new Error(`source is not a file: ${sourcePath}`);
  const data = await fs.readFile(sourcePath);
  return addFile(id, name?.trim() || path.basename(sourcePath), data, opts);
}

export interface TaskFileEntry extends TaskAttachment {
  path: string;
}

// Every file and folder in a task (markdown included), for list_files.
export async function listTaskFiles(id: string): Promise<TaskFileEntry[]> {
  const dir = await taskPathById(id);
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const all = await Promise.all(
    entries
      .filter(
        (e) =>
          (e.isFile() || e.isDirectory()) &&
          !e.name.startsWith(".") &&
          !isReservedFilename(e.name),
      )
      .map(async (e): Promise<TaskFileEntry | null> => {
        const p = path.join(dir, e.name);
        const stat = await fs.stat(p).catch(() => null);
        if (!stat) return null;
        const isDir = stat.isDirectory();
        return {
          name: isDir ? `${e.name}/` : e.name,
          kind: isDir ? "folder" : kindFor(e.name),
          mime: isDir ? "inode/directory" : mimeFor(e.name),
          size: isDir ? 0 : stat.size,
          mtimeMs: stat.mtimeMs,
          path: p,
        };
      }),
  );
  return all
    .filter((f): f is TaskFileEntry => f !== null)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export interface TaskFileData {
  name: string;
  path: string;
  kind: TaskAttachment["kind"];
  mime: string;
  size: number;
  mtimeMs: number;
  data: Buffer;
}

// Reads one file from a task folder. Rejects names that could escape it.
export async function readTaskFile(id: string, filename: string): Promise<TaskFileData> {
  assertSafeAttachmentName(filename);
  const dir = await taskPathById(id);
  const filePath = path.join(dir, filename);
  const stat = await fs.stat(filePath).catch(() => null);
  if (!stat) throw new Error(`file not found: ${filename}`);
  if (!stat.isFile()) throw new Error(`not a file: ${filename}`);
  const data = await fs.readFile(filePath);
  return {
    name: filename,
    path: filePath,
    kind: kindFor(filename),
    mime: mimeFor(filename),
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    data,
  };
}

async function nextId(dir: string): Promise<string> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  let max = 0;
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const p = parseFolderName(e.name);
    if (!p) continue;
    const n = parseInt(p.id, 10);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return String(max + 1).padStart(4, "0");
}

export interface CreateTaskInput {
  title: string;
  context?: string;
  priority?: Priority;
  mode?: Mode;
  tags?: string[];
  agent?: string;
}

export async function createTask(input: CreateTaskInput): Promise<TaskSummary> {
  const dir = await ensureTasksDir();
  const id = await nextId(dir);
  const slug = slugify(input.title);
  const folder = `${id}-${slug}`;
  const taskPath = path.join(dir, folder);
  await fs.mkdir(taskPath);
  const meta: TaskMeta = {
    title: input.title,
    created_at: new Date().toISOString(),
    priority: input.priority ?? "med",
    mode: input.mode ?? DEFAULT_MODE_ID,
    tags: input.tags ?? [],
    ...(input.agent?.trim() ? { agent: input.agent.trim() } : {}),
  };
  const status: Status = "pending";
  const writes: Promise<unknown>[] = [
    fs.writeFile(path.join(taskPath, "status"), status + "\n", "utf8"),
    fs.writeFile(path.join(taskPath, "meta.toml"), stringifyMetaToml(meta), "utf8"),
  ];
  if (input.context && input.context.trim().length > 0) {
    writes.push(fs.writeFile(path.join(taskPath, "context.md"), input.context, "utf8"));
  }
  await Promise.all(writes);
  invalidateTaskIndex();
  void fireHooks("task.created", { id, title: meta.title, status, mode: meta.mode });
  return {
    id,
    slug,
    folder,
    status,
    meta,
    lastActiveMs: Date.now(),
  };
}

export async function updateStatus(id: string, status: Status): Promise<void> {
  if (!isStatus(status) || !(await isConfiguredStatus(status))) {
    throw new Error(`invalid status: ${status}`);
  }
  const parsed = await findFolderById(id);
  if (!parsed) throw new Error(`task not found: ${id}`);
  const taskPath = path.join(tasksDir(), parsed.folder);
  const previous = await fs
    .readFile(path.join(taskPath, "status"), "utf8")
    .then((s) => s.trim())
    .catch(() => null);
  await fs.writeFile(path.join(taskPath, "status"), status + "\n", "utf8");
  invalidateTaskIndex();
  if (previous !== status) {
    void fireHooks("task.status_changed", { id, status, previous });
  }
}

export async function deleteTask(id: string): Promise<void> {
  const parsed = await findFolderById(id);
  if (!parsed) throw new Error(`task not found: ${id}`);
  const taskPath = path.join(tasksDir(), parsed.folder);
  await fs.rm(taskPath, { recursive: true, force: true });
  invalidateTaskIndex();
  void fireHooks("task.deleted", { id });
}

export interface MetaPatch {
  title?: string;
  priority?: Priority;
  mode?: Mode;
  tags?: string[];
  agent?: string | null;
}

export async function updateMeta(id: string, patch: MetaPatch): Promise<TaskMeta> {
  const parsed = await findFolderById(id);
  if (!parsed) throw new Error(`task not found: ${id}`);
  const taskPath = path.join(tasksDir(), parsed.folder);
  const current = parseMetaToml(await fs.readFile(path.join(taskPath, "meta.toml"), "utf8"));
  if (patch.priority !== undefined && !isPriority(patch.priority)) {
    throw new Error(`invalid priority: ${patch.priority}`);
  }
  if (patch.mode !== undefined && !isMode(patch.mode)) {
    throw new Error(`invalid mode: ${patch.mode}`);
  }
  const next: TaskMeta = {
    ...current,
    ...(patch.title !== undefined ? { title: patch.title.trim() || current.title } : {}),
    ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
    ...(patch.mode !== undefined ? { mode: patch.mode } : {}),
    ...(patch.agent !== undefined
      ? patch.agent?.trim()
        ? { agent: patch.agent.trim() }
        : { agent: undefined }
      : {}),
    ...(patch.tags !== undefined
      ? { tags: patch.tags.map((t) => t.trim()).filter(Boolean) }
      : {}),
  };
  if (next.agent === undefined) delete next.agent;
  await fs.writeFile(path.join(taskPath, "meta.toml"), stringifyMetaToml(next), "utf8");
  invalidateTaskIndex();
  void fireHooks("task.updated", { id, title: next.title, priority: next.priority, mode: next.mode });
  return next;
}

export async function appendToFile(id: string, filename: string, content: string): Promise<void> {
  assertSafeFilename(filename);
  const parsed = await findFolderById(id);
  if (!parsed) throw new Error(`task not found: ${id}`);
  const filePath = path.join(tasksDir(), parsed.folder, filename);
  await fs.appendFile(filePath, content, "utf8");
}

export async function writeFile(id: string, filename: string, content: string): Promise<number> {
  assertSafeFilename(filename);
  const parsed = await findFolderById(id);
  if (!parsed) throw new Error(`task not found: ${id}`);
  const filePath = path.join(tasksDir(), parsed.folder, filename);
  await fs.writeFile(filePath, content, "utf8");
  const stat = await fs.stat(filePath);
  return stat.mtimeMs;
}

export interface FileConflict {
  conflict: true;
  currentMtimeMs: number;
  currentContent: string;
}
export type WriteResult = { ok: true; mtimeMs: number } | FileConflict;

export async function writeFileChecked(
  id: string,
  filename: string,
  content: string,
  baselineMtimeMs: number | null,
): Promise<WriteResult> {
  // Used by the web editor for markdown and text attachments alike.
  assertSafeAttachmentName(filename);
  const parsed = await findFolderById(id);
  if (!parsed) throw new Error(`task not found: ${id}`);
  const filePath = path.join(tasksDir(), parsed.folder, filename);
  if (baselineMtimeMs !== null) {
    let currentStat;
    try {
      currentStat = await fs.stat(filePath);
    } catch {
      currentStat = null;
    }
    if (currentStat && Math.abs(currentStat.mtimeMs - baselineMtimeMs) > 1) {
      const currentContent = await fs.readFile(filePath, "utf8");
      return { conflict: true, currentMtimeMs: currentStat.mtimeMs, currentContent };
    }
  }
  await fs.writeFile(filePath, content, "utf8");
  const stat = await fs.stat(filePath);
  return { ok: true, mtimeMs: stat.mtimeMs };
}

export async function createFile(id: string, filename: string): Promise<void> {
  assertSafeFilename(filename);
  const parsed = await findFolderById(id);
  if (!parsed) throw new Error(`task not found: ${id}`);
  const filePath = path.join(tasksDir(), parsed.folder, filename);
  await fs.writeFile(filePath, "", { flag: "wx" });
}

// Works on any file in the task folder (markdown or attachment), never on
// taskdir's own `status` / `meta.toml`.
export async function renameFile(id: string, oldName: string, newName: string): Promise<void> {
  assertSafeAttachmentName(oldName);
  assertSafeAttachmentName(newName);
  if (oldName === newName) return;
  const dir = await taskPathById(id);
  const target = path.join(dir, newName);
  // A case-only rename is the same file on Windows/macOS; let it through.
  if (oldName.toLowerCase() !== newName.toLowerCase() && (await exists(target))) {
    throw new Error(`file already exists: ${newName}`);
  }
  await fs.rename(path.join(dir, oldName), target);
}

export async function deleteFile(id: string, filename: string): Promise<void> {
  assertSafeAttachmentName(filename);
  const dir = await taskPathById(id);
  const filePath = path.join(dir, filename);
  const stat = await fs.stat(filePath).catch(() => null);
  if (!stat) throw new Error(`file not found: ${filename}`);
  if (stat.isDirectory()) throw new Error(`not a file: ${filename}`);
  await fs.unlink(filePath);
}
