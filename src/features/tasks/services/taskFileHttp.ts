// HTTP boundary for a task's files: serving them to the web UI and accepting
// drag-and-drop uploads. Kept free of Next-specific imports so it's testable
// with plain Request objects (see taskFileHttp.test.ts).
import { addFile, readTaskFile } from "../../../lib/tasks-core.ts";
import { crossOriginResponse, isCrossOrigin } from "../../../lib/same-origin.ts";

// Uploads are local, but a stray multi-GB drop shouldn't wedge the server.
export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;

function errorResponse(e: unknown, fallbackStatus = 400): Response {
  const message = e instanceof Error ? e.message : String(e);
  const status = /not found/.test(message) ? 404 : fallbackStatus;
  return Response.json({ error: message }, { status });
}

export async function handleUpload(request: Request, id: string): Promise<Response> {
  if (isCrossOrigin(request)) return crossOriginResponse();
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_UPLOAD_BYTES) {
    return Response.json({ error: "upload too large" }, { status: 413 });
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return Response.json({ error: "expected multipart/form-data" }, { status: 400 });
  }
  const files = form.getAll("file").filter((f): f is File => typeof f !== "string");
  if (files.length === 0) {
    return Response.json({ error: "no files in upload" }, { status: 400 });
  }
  const added: { name: string; size: number }[] = [];
  try {
    for (const file of files) {
      if (file.size > MAX_UPLOAD_BYTES) {
        return Response.json({ error: `${file.name} is too large` }, { status: 413 });
      }
      const data = new Uint8Array(await file.arrayBuffer());
      const result = await addFile(id, file.name, data);
      added.push({ name: result.name, size: result.size });
    }
  } catch (e) {
    return errorResponse(e);
  }
  return Response.json({ files: added });
}

// Content types a browser may render inline from this origin. Everything else
// downloads, and all responses are sandboxed so an uploaded .html/.svg can't
// run script against the local app.
function isInlineSafe(mime: string): boolean {
  return mime.startsWith("image/") || mime === "application/pdf" || mime.startsWith("text/") ||
    mime === "application/json";
}

export async function handleServe(request: Request, id: string, name: string): Promise<Response> {
  let file;
  try {
    file = await readTaskFile(id, name);
  } catch (e) {
    return errorResponse(e);
  }
  const download = new URL(request.url).searchParams.has("download");
  // Text that isn't one of the image/PDF types is shown as plain text, so
  // HTML, JS, SVG-as-text etc. never execute.
  const renderAsText = file.kind === "text";
  const contentType = renderAsText ? "text/plain; charset=utf-8" : file.mime;
  const inline = !download && isInlineSafe(file.mime);
  const headers = new Headers({
    "content-type": contentType,
    "content-length": String(file.size),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
  });
  // Chrome's PDF viewer refuses to load under a sandbox CSP; PDFs get their
  // own isolated viewer anyway.
  if (file.mime !== "application/pdf") {
    headers.set("content-security-policy", "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
  }
  return new Response(new Uint8Array(file.data), { status: 200, headers });
}
