import {
  searchFiles,
  searchTaskFiles,
} from "../../../features/tasks/services/taskFileSearch.ts";
import { projectRoot } from "../../../lib/project-root.ts";
import { tasksDir } from "../../../lib/tasks/paths.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Backs the # file picker in the editor. `files` are project paths; with
// ?task=<id>, `taskFiles` are that task's own files, shown first.
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const q = url.searchParams.get("q") ?? "";
  const task = url.searchParams.get("task");
  const [files, taskFiles] = await Promise.all([
    // Task folders never show up as project files, wherever they live.
    searchFiles(projectRoot(), q, [tasksDir()]),
    task ? searchTaskFiles(task, q) : Promise.resolve(undefined),
  ]);
  return Response.json(taskFiles ? { files, taskFiles } : { files });
}
