import { handleServe } from "@/features/tasks/services/taskFileHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Serves one file from a task folder to the web UI (image previews, text
// views, downloads with ?download).
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string; name: string }> },
): Promise<Response> {
  const { id, name } = await params;
  return handleServe(request, id, name);
}
