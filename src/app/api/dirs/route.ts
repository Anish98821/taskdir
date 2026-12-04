import { isCrossOrigin } from "../../../lib/same-origin.ts";
import { listDirs, toConfigPath } from "../../../lib/dir-browser.ts";
import { projectRoot } from "../../../lib/project-root.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

// GET /api/dirs?path=<abs or project-relative> → folders in that directory,
// for the folder picker. Each listing also says how the folder would be
// stored in config (`configPath`). Only for the taskdir page on this machine.
export async function GET(request: Request): Promise<Response> {
  const host = (request.headers.get("host") ?? "").replace(/:\d+$/, "").toLowerCase();
  if (isCrossOrigin(request) || !LOOPBACK.has(host)) {
    return Response.json({ error: "folder browsing only works on this machine" }, { status: 403 });
  }
  const root = projectRoot();
  const listing = await listDirs(new URL(request.url).searchParams.get("path") ?? "", root);
  return Response.json({ ...listing, configPath: toConfigPath(listing.path, root) });
}
