import { handleUpload } from "@/features/tasks/services/taskFileHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Drag-and-drop / "upload…" in the web UI: multipart form, one or more `file`
// entries, written into the task folder (renamed "x (1).png" on clashes).
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  return handleUpload(request, id);
}
