"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import {
  ChevronDown,
  ChevronRight,
  ClipboardList,
  File as FileIcon,
  FileCheck2,
  FileCode2,
  FileImage,
  FilePlus,
  FileText,
  Folder,
  HelpCircle,
  Loader2,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Plus,
  ScrollText,
  Trash2,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  createFileAction,
  deleteFileAction,
  renameAttachmentAction,
  renameFileAction,
} from "@/app/actions";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { InProgressDots } from "@/features/tasks/components/InProgressDots";
import { useTaskUpload } from "@/features/tasks/components/TaskFileDrop";
import { usePersistentState } from "@/hooks/use-persistent-state";
import {
  ADDABLE_FILES,
  type AttachmentKind,
  type TaskAttachment,
  type TaskFile,
} from "@/lib/task-types";
import { cn } from "@/lib/utils";

const MARKDOWN_ICON: Record<string, LucideIcon> = {
  "context.md": ClipboardList,
  "instructions.md": ScrollText,
  "plan.md": ClipboardList,
  "clarification.md": HelpCircle,
  "report.md": FileCheck2,
};

const KIND_ICON: Record<AttachmentKind, LucideIcon> = {
  image: FileImage,
  text: FileCode2,
  pdf: FileText,
  folder: Folder,
  other: FileIcon,
};

const DEFAULT_LIST_HEIGHT = 180;
const MIN_LIST_HEIGHT = 48;

function markdownIcon(name: string): LucideIcon {
  return MARKDOWN_ICON[name] ?? FileText;
}

interface Row {
  name: string;
  icon: LucideIcon;
  // Markdown files rename with ".md" kept; attachments keep any extension.
  markdown: boolean;
  folder: boolean;
  empty: boolean;
}

interface Props {
  taskId: string;
  files: TaskFile[];
  attachments: TaskAttachment[];
  activeName: string;
}

// Every file in the task, markdown first, then attachments (screenshots,
// logs, PDFs, …), as one collapsible list. Clicking a row opens it below; the
// row menu renames or deletes it.
export function TaskFileList({ taskId, files, attachments, activeName }: Props) {
  const router = useRouter();
  const params = useSearchParams();
  const uploadApi = useTaskUpload();
  const [open, setOpen] = usePersistentState("taskFiles.open", true);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<Row | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const addInput = useRef<HTMLInputElement>(null);

  const rows: Row[] = [
    ...files.map((f) => ({
      name: f.name,
      icon: markdownIcon(f.name),
      markdown: true,
      folder: false,
      empty: f.content.trim().length === 0,
    })),
    ...attachments.map((a) => ({
      name: a.name,
      icon: KIND_ICON[a.kind],
      markdown: false,
      folder: a.kind === "folder",
      empty: false,
    })),
  ];

  const existing = new Set(files.map((f) => f.name));
  const missingAddable = ADDABLE_FILES.filter((n) => !existing.has(n));

  const hrefFor = (name: string) => {
    const sp = new URLSearchParams(params.toString());
    sp.set("task", taskId);
    sp.set("file", name);
    return `/?${sp.toString()}`;
  };

  const openFile = (name: string | null) => {
    const sp = new URLSearchParams(params.toString());
    sp.set("task", taskId);
    if (name) sp.set("file", name);
    else sp.delete("file");
    router.replace(`/?${sp.toString()}`, { scroll: false });
  };

  const createNamed = (raw: string) => {
    const name = raw.trim();
    if (!name || pending) return;
    startTransition(async () => {
      try {
        await createFileAction(taskId, name);
        openFile(name.toLowerCase().endsWith(".md") ? name : `${name}.md`);
        setAdding(false);
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : "failed");
      }
    });
  };

  const submitRename = (row: Row, raw: string) => {
    const next = raw.trim();
    if (!next || pending) return;
    startTransition(async () => {
      try {
        let finalName = next;
        if (row.markdown) {
          await renameFileAction(taskId, row.name, next);
          finalName = next.toLowerCase().endsWith(".md") ? next : `${next}.md`;
        } else {
          await renameAttachmentAction(taskId, row.name, next);
        }
        if (activeName === row.name) openFile(finalName);
        setRenaming(null);
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : "rename failed");
      }
    });
  };

  const confirmDelete = (name: string) => {
    startTransition(async () => {
      try {
        await deleteFileAction(taskId, name);
        if (activeName === name) openFile(null);
        setPendingDelete(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : "delete failed");
        setPendingDelete(null);
      }
    });
  };

  const busy = pending || !!uploadApi?.uploading;

  // Height of the list, dragged via the handle under it (the file view below
  // takes the rest of the pane).
  const [listHeight, setListHeight] = usePersistentState("taskFiles.height", DEFAULT_LIST_HEIGHT);
  const sectionRef = useRef<HTMLElement>(null);
  const drag = useRef<{ startY: number; startHeight: number } | null>(null);

  const clampHeight = (h: number) => {
    // Leave room for the file view: at most ~75% of the pane.
    const pane = sectionRef.current?.parentElement?.getBoundingClientRect().height ?? 800;
    return Math.round(Math.min(Math.max(h, MIN_LIST_HEIGHT), Math.max(MIN_LIST_HEIGHT, pane * 0.75)));
  };

  const onHandleDown = (e: React.PointerEvent<HTMLDivElement>) => {
    drag.current = { startY: e.clientY, startHeight: listHeight };
    e.currentTarget.setPointerCapture(e.pointerId);
    document.body.style.userSelect = "none";
    document.body.style.cursor = "row-resize";
  };
  const onHandleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    setListHeight(clampHeight(drag.current.startHeight + e.clientY - drag.current.startY));
  };
  const onHandleUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    drag.current = null;
    e.currentTarget.releasePointerCapture(e.pointerId);
    document.body.style.userSelect = "";
    document.body.style.cursor = "";
  };
  const onHandleKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      setListHeight((h) => clampHeight(h + (e.key === "ArrowDown" ? 24 : -24)));
    }
  };

  return (
    <section ref={sectionRef} className="relative border-b border-border">
      <div className="flex items-center justify-between px-2 py-1 text-xs text-muted-foreground">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="flex items-center gap-1 rounded px-1 py-0.5 hover:text-foreground"
          aria-expanded={open}
        >
          {open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
          <Paperclip className="size-3" />
          attachments
          {rows.length > 0 && (
            <span className="ml-0.5 rounded-full bg-muted px-1.5 py-px text-[10px] leading-none tabular-nums text-muted-foreground">
              {rows.length}
            </span>
          )}
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger
            className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-muted/30 hover:text-foreground disabled:opacity-50"
            aria-label="add file"
            disabled={busy}
          >
            {busy ? (
              <Loader2 className="size-3 animate-spin" aria-hidden />
            ) : (
              <Plus className="size-3" aria-hidden />
            )}
            add
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-52 whitespace-nowrap font-mono">
            {missingAddable.map((n) => {
              const Icon = markdownIcon(n);
              return (
                <DropdownMenuItem key={n} onClick={() => createNamed(n)} className="text-xs">
                  <Icon className="size-3" />
                  {n}
                </DropdownMenuItem>
              );
            })}
            <DropdownMenuItem
              onClick={() => setAdding(true)}
              className="text-xs text-muted-foreground"
            >
              <FilePlus className="size-3" />
              new markdown file…
            </DropdownMenuItem>
            {uploadApi && (
              <DropdownMenuItem
                onClick={() => addInput.current?.click()}
                className="text-xs text-muted-foreground"
              >
                <Paperclip className="size-3" />
                attach file…
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {open && (
        <div className="overflow-y-auto pb-1" style={{ height: listHeight }}>
          {rows.length === 0 ? (
            <div className="px-3 pb-1.5 text-xs text-muted-foreground/70">
              no files yet. add one, or drop screenshots, logs or other files here.
            </div>
          ) : (
            <ul>
              {rows.map((row, i) => {
                const Icon = row.icon;
                const isActive = row.name === activeName;
                const isLast = i === rows.length - 1;
                return (
                  <li
                    key={row.name}
                    className={cn(
                      "group relative ml-[13px] flex items-center pl-3 text-xs",
                      isActive
                        ? "text-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {/* tree guides: the trunk (stops at the last row) and a branch */}
                    <span
                      aria-hidden
                      className={cn(
                        "pointer-events-none absolute left-0 top-0 w-px bg-border",
                        isLast ? "h-1/2" : "h-full",
                      )}
                    />
                    <span
                      aria-hidden
                      className="pointer-events-none absolute left-0 top-1/2 h-px w-2.5 bg-border"
                    />
                    {/* The highlight spans the whole row; the ⋯ menu floats over
                        its right end on hover instead of reserving space. */}
                    <div
                      className={cn(
                        "relative mr-2 flex min-w-0 flex-1 items-center rounded-sm",
                        isActive ? "bg-muted/60" : "group-hover:bg-muted/25",
                      )}
                    >
                    <Link
                      href={hrefFor(row.name)}
                      scroll={false}
                      className={cn(
                        "flex min-w-0 flex-1 items-center gap-2 py-1 pl-1.5 pr-1.5",
                        !row.folder && "group-hover:pr-7 group-focus-within:pr-7",
                      )}
                      title={row.empty ? `${row.name} (empty)` : row.name}
                    >
                      <Icon
                        className={cn("size-3.5 shrink-0", row.empty ? "opacity-30" : "opacity-70")}
                        aria-hidden
                      />
                      <span className={cn("truncate", row.empty && "italic opacity-60")}>
                        {row.folder ? `${row.name}/` : row.name}
                      </span>
                    </Link>
                    {!row.folder && (
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          className="absolute right-0.5 top-1/2 -translate-y-1/2 rounded px-1 py-1 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-foreground disabled:opacity-30"
                          aria-label={`actions for ${row.name}`}
                          disabled={busy}
                        >
                          <MoreHorizontal className="size-3.5" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="font-mono">
                          <DropdownMenuItem onClick={() => setRenaming(row)}>
                            <Pencil className="size-3" />
                            rename
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            variant="destructive"
                            onClick={() => setPendingDelete(row.name)}
                          >
                            <Trash2 className="size-3" />
                            delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {open && (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="resize attachments"
          tabIndex={0}
          onPointerDown={onHandleDown}
          onPointerMove={onHandleMove}
          onPointerUp={onHandleUp}
          onPointerCancel={onHandleUp}
          onDoubleClick={() => setListHeight(DEFAULT_LIST_HEIGHT)}
          onKeyDown={onHandleKey}
          title="drag to resize · double-click to reset"
          className="absolute inset-x-0 -bottom-1 z-10 h-2 cursor-row-resize touch-none outline-none transition-colors hover:bg-ring/30 focus-visible:bg-ring/40 active:bg-ring/40"
        />
      )}

      {error && !adding && renaming === null && (
        <div className="flex items-center justify-between border-t border-destructive bg-destructive/10 px-3 py-1 text-xs text-destructive">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="hover:text-foreground">
            dismiss
          </button>
        </div>
      )}

      {uploadApi && (
        <>
          <input
            ref={addInput}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              const picked = Array.from(e.currentTarget.files ?? []);
              e.currentTarget.value = "";
              void uploadApi.upload(picked, { open: true });
            }}
          />
        </>
      )}

      {adding && (
        <FileNameDialog
          title="new markdown file"
          description=".md is appended if there is no extension."
          confirmLabel="add file"
          initialValue=""
          pending={pending}
          error={error}
          onCancel={() => {
            setAdding(false);
            setError(null);
          }}
          onSubmit={createNamed}
        />
      )}

      {renaming !== null && (
        <FileNameDialog
          key={renaming.name}
          title={`rename ${renaming.name}`}
          description="links in other files are not updated automatically."
          confirmLabel="rename"
          initialValue={renaming.markdown ? renaming.name.replace(/\.md$/, "") : renaming.name}
          pending={pending}
          error={error}
          onCancel={() => {
            setRenaming(null);
            setError(null);
          }}
          onSubmit={(value) => submitRename(renaming, value)}
        />
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(next) => {
          if (!next && !pending) setPendingDelete(null);
        }}
        title={`delete ${pendingDelete ?? ""}?`}
        description="this action cannot be undone."
        confirmLabel="delete"
        destructive
        pending={pending}
        onConfirm={() => pendingDelete && confirmDelete(pendingDelete)}
      />
    </section>
  );
}

function FileNameDialog({
  title,
  description,
  confirmLabel,
  initialValue,
  pending,
  error,
  onCancel,
  onSubmit,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  initialValue: string;
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onSubmit: (value: string) => void;
}) {
  const [value, setValue] = useState(initialValue);
  const canSave = value.trim().length > 0 && !pending;

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (canSave) onSubmit(value);
          }}
        >
          <div className="flex flex-col gap-1.5">
            <span className="text-xs text-muted-foreground">filename</span>
            <Input
              autoFocus
              value={value}
              onChange={(e) => setValue(e.currentTarget.value)}
              disabled={pending}
              placeholder="notes.md"
              className="font-mono"
            />
            {error && <span className="text-xs text-destructive">{error}</span>}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" disabled={pending} onClick={onCancel}>
              cancel
            </Button>
            <Button type="submit" size="sm" disabled={!canSave}>
              {pending ? (
                <span className="inline-flex items-center gap-1.5">
                  {confirmLabel}
                  <InProgressDots />
                </span>
              ) : (
                confirmLabel
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
