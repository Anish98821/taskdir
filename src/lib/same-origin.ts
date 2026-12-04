// Guards state-changing local endpoints against cross-site requests. Browsers
// attach an Origin header to cross-origin POSTs (including "simple" ones that
// skip CORS preflight), so a page on another site can't drive the local
// server. Non-browser clients (MCP clients, curl) send no Origin and pass.
export function isCrossOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin || origin === "null") return origin === "null";
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return true;
  }
  const host =
    request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  return !host || originHost.toLowerCase() !== host.toLowerCase();
}

export function crossOriginResponse(): Response {
  return Response.json({ error: "cross-origin request refused" }, { status: 403 });
}
