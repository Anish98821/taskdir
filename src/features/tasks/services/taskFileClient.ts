// Browser-side helpers for a task's files (served and uploaded through
// /api/tasks/[id]/files).

export function taskFileUrl(taskId: string, name: string, opts?: { download?: boolean }): string {
  const base = `/api/tasks/${encodeURIComponent(taskId)}/files/${encodeURIComponent(name)}`;
  return opts?.download ? `${base}?download` : base;
}

export interface UploadedFile {
  name: string;
  size: number;
}

// Uploads files into the task folder; returns the names they were stored
// under ("shot.png" may come back as "shot (1).png").
export async function uploadTaskFiles(taskId: string, files: File[]): Promise<UploadedFile[]> {
  if (files.length === 0) return [];
  const form = new FormData();
  for (const f of files) form.append("file", f, f.name);
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/files`, {
    method: "POST",
    body: form,
  });
  const body = (await res.json().catch(() => ({}))) as {
    files?: UploadedFile[];
    error?: string;
  };
  if (!res.ok) throw new Error(body.error ?? `upload failed (${res.status})`);
  return body.files ?? [];
}

// True for a drag carrying real files from the OS (not text or a tab).
export function isFileDrag(dt: DataTransfer | null): boolean {
  return !!dt && Array.from(dt.types).includes("Files");
}

// A markdown link/image target that names a file in the task folder itself:
// a bare filename, no scheme, no path, no anchor.
export function resolveTaskRelativeUrl(taskId: string, url: string): string | null {
  if (!url || /^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith("#") || url.startsWith("/")) {
    return null;
  }
  let name = url.startsWith("./") ? url.slice(2) : url;
  try {
    name = decodeURIComponent(name);
  } catch {
    /* keep as written */
  }
  if (name.includes("/") || name.includes("\\") || name.includes("?")) return null;
  return taskFileUrl(taskId, name);
}
