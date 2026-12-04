import {
  PRIORITIES,
  RESERVED_FILES,
  type Mode,
  type Priority,
  type Status,
} from "../task-types.ts";
import { isModeId } from "../modes-types.ts";
import { isStatusId } from "../statuses-types.ts";

// Statuses are user-defined; accept any well-formed status id (lowercase
// slug). Whether an id is actually configured is checked at write time.
export function isStatus(s: string): s is Status {
  return isStatusId(s);
}

export function isPriority(s: string): s is Priority {
  return (PRIORITIES as string[]).includes(s);
}

// Modes are user-defined; accept any well-formed mode id (lowercase slug).
export function isMode(s: string): s is Mode {
  return isModeId(s);
}

export function assertSafeFilename(name: string): void {
  if (!/^[a-z0-9_-]+\.md$/i.test(name)) {
    throw new Error(`invalid filename: ${name}`);
  }
}

// Any file in a task folder (markdown or not). A single path segment: no
// separators, no leading dot, no trailing dot/space (Windows strips those),
// and never one of taskdir's own bookkeeping files.
const ATTACHMENT_NAME = /^[A-Za-z0-9_-][A-Za-z0-9 ._()+,@=-]{0,199}$/;

// Windows device names can't be used as filenames, with or without extension.
const WINDOWS_DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

export function isReservedFilename(name: string): boolean {
  return (
    (RESERVED_FILES as readonly string[]).includes(name.toLowerCase()) ||
    WINDOWS_DEVICE.test(name)
  );
}

export function assertSafeAttachmentName(name: string): void {
  if (
    !ATTACHMENT_NAME.test(name) ||
    /[. ]$/.test(name) ||
    isReservedFilename(name)
  ) {
    throw new Error(`invalid filename: ${name}`);
  }
}

// Turns an arbitrary uploaded filename (from a browser drop, or a path's
// basename) into one assertSafeAttachmentName accepts.
export function sanitizeAttachmentName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? "";
  let name = base
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9 ._()+,@=-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[^A-Za-z0-9_-]+/, "")
    .replace(/[. ]+$/, "");
  if (name.length > 200) {
    const dot = name.lastIndexOf(".");
    const ext = dot > 0 && name.length - dot <= 16 ? name.slice(dot) : "";
    name = name.slice(0, 200 - ext.length) + ext;
  }
  if (!name) name = "file";
  if (isReservedFilename(name)) name = `${name}-file`;
  return name;
}
