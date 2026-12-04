import type { AttachmentKind } from "../task-types.ts";

const MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  svg: "image/svg+xml",
  pdf: "application/pdf",
  md: "text/markdown",
  txt: "text/plain",
  log: "text/plain",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  json: "application/json",
  jsonl: "application/x-ndjson",
  yaml: "application/yaml",
  yml: "application/yaml",
  toml: "application/toml",
  xml: "application/xml",
  html: "text/html",
  htm: "text/html",
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  ts: "text/x-typescript",
  tsx: "text/x-typescript",
  jsx: "text/javascript",
  py: "text/x-python",
  go: "text/x-go",
  rs: "text/x-rust",
  java: "text/x-java",
  c: "text/x-c",
  h: "text/x-c",
  cpp: "text/x-c++",
  cs: "text/x-csharp",
  rb: "text/x-ruby",
  sh: "text/x-shellscript",
  ps1: "text/plain",
  sql: "application/sql",
  diff: "text/x-diff",
  patch: "text/x-diff",
  ini: "text/plain",
  env: "text/plain",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  zip: "application/zip",
};

function ext(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function mimeFor(name: string): string {
  return MIME_BY_EXT[ext(name)] ?? "application/octet-stream";
}

export function kindFor(name: string): AttachmentKind {
  const mime = mimeFor(name);
  if (mime.startsWith("image/")) return "image";
  if (mime === "application/pdf") return "pdf";
  if (
    mime.startsWith("text/") ||
    ["application/json", "application/x-ndjson", "application/yaml",
      "application/toml", "application/xml", "application/sql"].includes(mime)
  ) {
    return "text";
  }
  return "other";
}

// Images an MCP client can render inline (SVG is text, and not universally
// supported as an image content block).
export function isInlineableImage(name: string): boolean {
  return ["image/png", "image/jpeg", "image/gif", "image/webp"].includes(mimeFor(name));
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
