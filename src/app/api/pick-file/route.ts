import { isCrossOrigin } from "../../../lib/same-origin.ts";
import { BUSY_MESSAGE, isDialogOpen, pickFile } from "../../../lib/native-file-dialog.ts";
import { projectRoot } from "../../../lib/project-root.ts";
import path from "node:path";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

// "browse…" for a file hook: shows the OS file dialog on this machine and
// returns the chosen path (relative to the project root when it's inside it).
// Only the taskdir page itself, opened on this machine, may trigger it.
export async function POST(request: Request): Promise<Response> {
  const origin = request.headers.get("origin");
  if (!origin || isCrossOrigin(request)) {
    return Response.json({ error: "cross-origin request refused" }, { status: 403 });
  }
  const hostname = new URL(origin).hostname.toLowerCase();
  if (!LOOPBACK.has(hostname)) {
    return Response.json(
      { error: "the file dialog only opens when taskdir is used on this machine" },
      { status: 403 },
    );
  }
  if (isDialogOpen()) {
    return Response.json({ error: BUSY_MESSAGE }, { status: 409 });
  }

  const root = projectRoot();
  const result = await pickFile(root);
  if (result.status === "unavailable") {
    return Response.json({ error: result.reason }, { status: 501 });
  }
  if (result.status === "cancelled") return Response.json({ cancelled: true });

  const rel = path.relative(root, result.path);
  const inside = rel && !rel.startsWith("..") && !path.isAbsolute(rel);
  return Response.json({
    path: inside ? rel.split(path.sep).join("/") : result.path,
  });
}
