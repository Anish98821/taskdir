"use client";

import { useEffect, useState } from "react";
import { EyeOff } from "lucide-react";
import { taskFileUrl } from "@/features/tasks/services/taskFileClient";
import type { TaskAttachment } from "@/lib/task-types";
import { cn } from "@/lib/utils";

interface Props {
  taskId: string;
  attachment: TaskAttachment;
}

const MAX_TEXT_PREVIEW = 1024 * 1024;

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function PreviewNotSupported() {
  return (
    <div className="flex h-full min-h-40 flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
      <EyeOff className="size-5 opacity-60" aria-hidden />
      preview not supported
    </div>
  );
}

// Read-only view of a non-markdown file in a task folder: images (incl. SVG),
// PDFs, text, video and audio. Everything else gets a placeholder.
export function AttachmentViewer({ taskId, attachment }: Props) {
  const { name, kind, mime, size, mtimeMs } = attachment;
  // mtime in the URL so a file replaced on disk isn't served from cache.
  const src = `${taskFileUrl(taskId, name)}?v=${Math.round(mtimeMs)}`;
  // An image the browser can't decode (e.g. HEIC, a corrupt file).
  const [failed, setFailed] = useState(false);

  const isVideo = mime.startsWith("video/");
  const isAudio = mime.startsWith("audio/");
  const supported =
    !failed && (kind === "image" || kind === "pdf" || kind === "text" || isVideo || isAudio);

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 overflow-auto">
        {!supported ? (
          <PreviewNotSupported />
        ) : kind === "image" ? (
          <div className="flex min-h-full items-start justify-center p-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={src}
              alt={name}
              onError={() => setFailed(true)}
              className="max-w-full rounded border border-border bg-[repeating-conic-gradient(#8881_0%_25%,transparent_0%_50%)] bg-[length:16px_16px]"
            />
          </div>
        ) : kind === "pdf" ? (
          <iframe src={src} title={name} className="h-full w-full border-0" />
        ) : kind === "text" ? (
          <TextPreview src={src} size={size} />
        ) : isVideo ? (
          <div className="p-4">
            <video
              src={src}
              controls
              onError={() => setFailed(true)}
              className="max-w-full rounded border border-border"
            />
          </div>
        ) : (
          <div className="p-4">
            <audio src={src} controls onError={() => setFailed(true)} className="w-full" />
          </div>
        )}
      </div>
    </div>
  );
}

function TextPreview({ src, size }: { src: string; size: number }) {
  const [state, setState] = useState<{ src: string; text: string | null; error: string | null }>({
    src: "",
    text: null,
    error: null,
  });

  useEffect(() => {
    let cancelled = false;
    fetch(src)
      .then(async (res) => {
        if (!res.ok) throw new Error(`failed to load (${res.status})`);
        const buf = await res.arrayBuffer();
        const text = new TextDecoder().decode(buf.slice(0, MAX_TEXT_PREVIEW));
        if (!cancelled) setState({ src, text, error: null });
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setState({ src, text: null, error: e instanceof Error ? e.message : "failed to load" });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [src]);

  if (state.src !== src) {
    return <div className="p-4 text-xs text-muted-foreground">loading…</div>;
  }
  if (state.error) {
    return <div className="p-4 text-xs text-destructive">{state.error}</div>;
  }
  return (
    <>
      <pre className={cn("whitespace-pre-wrap break-words p-4 font-mono text-xs leading-5 text-foreground")}>
        {state.text}
      </pre>
      {size > MAX_TEXT_PREVIEW && (
        <div className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
          showing the first {formatSize(MAX_TEXT_PREVIEW)} of {formatSize(size)}
        </div>
      )}
    </>
  );
}
