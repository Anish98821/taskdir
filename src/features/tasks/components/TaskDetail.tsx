import Link from "next/link";
import { X } from "lucide-react";
import { DeleteTaskButton } from "@/features/tasks/components/DeleteTaskButton";
import { FileEditor } from "@/features/tasks/components/FileEditor";
import { AttachmentViewer } from "@/features/tasks/components/AttachmentViewer";
import { MetaEditor } from "@/features/tasks/components/MetaEditor";
import { StatusDropdown } from "@/features/tasks/components/StatusDropdown";
import { TaskFileDrop } from "@/features/tasks/components/TaskFileDrop";
import { TaskFileList } from "@/features/tasks/components/TaskFileList";
import type { AgentsConfig } from "@/lib/agents";
import type { ModeDef } from "@/lib/modes-types";
import type { StatusDef } from "@/lib/statuses-types";
import { readTaskFile, type Task, type TaskAttachment } from "@/lib/tasks";

// Text attachments up to this size open in the editor; bigger ones (huge logs)
// get the read-only viewer instead.
const MAX_EDITABLE_TEXT = 1024 * 1024;

async function loadEditableText(
  taskId: string,
  a: TaskAttachment | undefined,
): Promise<{ content: string; mtimeMs: number } | null> {
  if (!a || a.kind !== "text" || a.size > MAX_EDITABLE_TEXT) return null;
  try {
    const file = await readTaskFile(taskId, a.name);
    const content = file.data.toString("utf8");
    // Not valid UTF-8: editing would corrupt it, so view only.
    if (content.includes("�")) return null;
    return { content, mtimeMs: file.mtimeMs };
  } catch {
    return null;
  }
}

interface Props {
  task: Task;
  baseParams: URLSearchParams;
  selectedFile: string;
  agentsConfig: AgentsConfig;
  modes: ModeDef[];
  statuses: StatusDef[];
}

export async function TaskDetail({
  task,
  baseParams,
  selectedFile,
  agentsConfig,
  modes,
  statuses,
}: Props) {
  const closeHref = (() => {
    const sp = new URLSearchParams(baseParams.toString());
    sp.delete("task");
    sp.delete("file");
    const qs = sp.toString();
    return qs ? `/?${qs}` : "/";
  })();

  const activeAttachment = task.attachments.find((a) => a.name === selectedFile);
  const activeFile = activeAttachment
    ? undefined
    : (task.files.find((f) => f.name === selectedFile) ?? task.files[0]);
  const activeName = activeAttachment?.name ?? activeFile?.name ?? "";
  const editableText = await loadEditableText(task.id, activeAttachment);

  return (
    <aside className="flex h-full w-full flex-col border-l border-border bg-background">
      {/* The whole pane is the drop target, header included. */}
      <TaskFileDrop taskId={task.id} className="flex min-h-0 flex-1 flex-col">
      <header className="border-b border-border px-4 py-3">
        <div className="mb-2 flex items-start justify-between gap-3">
          <div className="flex flex-1 flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>{task.id}</span>
            <StatusDropdown
              taskId={task.id}
              status={task.status}
              statuses={statuses}
            />
          </div>
          <div className="flex items-center gap-2">
            <DeleteTaskButton taskId={task.id} taskTitle={task.meta.title} />
            <Link
              href={closeHref}
              className="text-muted-foreground hover:text-foreground"
              aria-label="close"
            >
              <X className="size-4" />
            </Link>
          </div>
        </div>
        <MetaEditor
          taskId={task.id}
          meta={task.meta}
          agentsConfig={agentsConfig}
          modes={modes}
        />
      </header>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <TaskFileList
          taskId={task.id}
          files={task.files}
          attachments={task.attachments}
          activeName={activeName}
        />
        <div className="min-h-0 flex-1 overflow-hidden">
          {activeAttachment && editableText ? (
            <FileEditor
              key={`${task.id}/${activeAttachment.name}`}
              taskId={task.id}
              filename={activeAttachment.name}
              initialContent={editableText.content}
              initialMtimeMs={editableText.mtimeMs}
              variant="text"
            />
          ) : activeAttachment ? (
            <AttachmentViewer
              key={`${task.id}/${activeAttachment.name}`}
              taskId={task.id}
              attachment={activeAttachment}
            />
          ) : activeFile ? (
            <FileEditor
              key={`${task.id}/${activeFile.name}`}
              taskId={task.id}
              filename={activeFile.name}
              initialContent={activeFile.content}
              initialMtimeMs={activeFile.mtimeMs}
            />
          ) : (
            <div className="p-4 text-muted-foreground">
              no files in this task. drop files here to attach them.
            </div>
          )}
        </div>
      </div>
      </TaskFileDrop>
    </aside>
  );
}
