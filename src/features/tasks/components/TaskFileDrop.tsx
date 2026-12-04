"use client";

import { useRouter, useSearchParams } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Loader2, Upload } from "lucide-react";
import {
  isFileDrag,
  uploadTaskFiles,
} from "@/features/tasks/services/taskFileClient";
import { cn } from "@/lib/utils";

interface UploadOptions {
  // Open the file afterwards (only when a single file was uploaded).
  open?: boolean;
}

interface UploadApi {
  // Uploads into the task folder and refreshes the view. Returns stored names.
  upload: (files: File[], opts?: UploadOptions) => Promise<string[]>;
  uploading: boolean;
}

const UploadContext = createContext<UploadApi | null>(null);

export function useTaskUpload(): UploadApi | null {
  return useContext(UploadContext);
}

interface Props {
  taskId: string;
  children: ReactNode;
  className?: string;
}

// Drop target covering a task's file area. Files dropped anywhere on it are
// copied into the task folder; a single dropped file is opened right away.
// Drops inside the markdown editor are handled there (upload + insert link)
// and skipped here.
export function TaskFileDrop({ taskId, children, className }: Props) {
  const router = useRouter();
  const params = useSearchParams();
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const depth = useRef(0);

  const upload = useCallback(
    async (files: File[], opts?: UploadOptions) => {
      if (files.length === 0) return [];
      setUploading(true);
      setError(null);
      try {
        const stored = await uploadTaskFiles(taskId, files);
        const names = stored.map((f) => f.name);
        if (opts?.open && names.length === 1) {
          const sp = new URLSearchParams(params.toString());
          sp.set("task", taskId);
          sp.set("file", names[0]);
          router.replace(`/?${sp.toString()}`, { scroll: false });
        }
        router.refresh();
        return names;
      } catch (e) {
        setError(e instanceof Error ? e.message : "upload failed");
        return [];
      } finally {
        setUploading(false);
      }
    },
    [taskId, params, router],
  );

  const api = useMemo(() => ({ upload, uploading }), [upload, uploading]);

  return (
    <UploadContext.Provider value={api}>
      <div
        className={cn("relative", className)}
        onDragEnter={(e) => {
          if (!isFileDrag(e.dataTransfer)) return;
          depth.current++;
          setDragging(true);
        }}
        onDragOver={(e) => {
          if (!isFileDrag(e.dataTransfer)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
        }}
        onDragLeave={(e) => {
          if (!isFileDrag(e.dataTransfer)) return;
          depth.current = Math.max(0, depth.current - 1);
          if (depth.current === 0) setDragging(false);
        }}
        onDrop={(e) => {
          depth.current = 0;
          setDragging(false);
          if (e.nativeEvent.defaultPrevented || !isFileDrag(e.dataTransfer)) return;
          e.preventDefault();
          void upload(Array.from(e.dataTransfer.files), { open: true });
        }}
      >
        {children}

        {dragging && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center border-2 border-dashed border-foreground/40 bg-background/80">
            <div className="flex flex-col items-center gap-2 text-xs text-muted-foreground">
              <Upload className="size-5" aria-hidden />
              <span>drop to add to task {taskId}</span>
              <span className="opacity-60">drop on the editor to also insert a link</span>
            </div>
          </div>
        )}

        {(uploading || error) && (
          <div
            className={cn(
              "absolute inset-x-0 bottom-0 z-10 flex items-center justify-between gap-2 border-t px-3 py-1 text-xs",
              error
                ? "border-destructive bg-destructive/10 text-destructive"
                : "border-border bg-muted/40 text-muted-foreground",
            )}
          >
            {error ? (
              <>
                <span>{error}</span>
                <button
                  type="button"
                  className="hover:text-foreground"
                  onClick={() => setError(null)}
                >
                  dismiss
                </button>
              </>
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <Loader2 className="size-3 animate-spin" aria-hidden />
                uploading
              </span>
            )}
          </div>
        )}
      </div>
    </UploadContext.Provider>
  );
}
