"use client";

import { useEffect, useId, useRef, useState } from "react";
import { FileCode, FolderOpen, Loader2, Search } from "lucide-react";
import { cn } from "@/lib/utils";

interface Props {
  value: string;
  onChange: (path: string) => void;
  disabled?: boolean;
  placeholder?: string;
}

// Search-as-you-type picker over the project's files (same index as the #
// picker in the editor). The value is a path relative to the project root.
export function ProjectFilePicker({ value, onChange, disabled, placeholder }: Props) {
  const [query, setQuery] = useState(value);
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    const ctrl = new AbortController();
    const id = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/files?q=${encodeURIComponent(query)}`, {
          signal: ctrl.signal,
          cache: "no-store",
        });
        const body = (await res.json()) as { files?: string[] };
        setResults(body.files ?? []);
        setActive(0);
      } catch {
        // aborted or offline
      } finally {
        setLoading(false);
      }
    }, 80);
    return () => {
      clearTimeout(id);
      ctrl.abort();
    };
  }, [query, open]);

  // Close when focus or a click leaves the picker.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const choose = (path: string) => {
    onChange(path);
    setQuery(path);
    setOpen(false);
  };

  // "browse…": the taskdir server opens the OS file dialog on this machine
  // and returns the real path (the browser's own picker never reveals it).
  const [browsing, setBrowsing] = useState(false);
  const [browseError, setBrowseError] = useState<string | null>(null);
  const browse = async () => {
    setBrowsing(true);
    setBrowseError(null);
    setOpen(false);
    try {
      const res = await fetch("/api/pick-file", { method: "POST" });
      const body = (await res.json().catch(() => ({}))) as {
        path?: string;
        cancelled?: boolean;
        error?: string;
      };
      if (!res.ok) setBrowseError(body.error ?? `file dialog failed (${res.status})`);
      else if (body.path) choose(body.path);
    } catch {
      setBrowseError("could not reach taskdir");
    } finally {
      setBrowsing(false);
    }
  };

  return (
    <div ref={boxRef} className="relative">
      <div className="flex gap-1.5">
      <div className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg border border-input px-2.5 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30">
        <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <input
          value={query}
          disabled={disabled}
          placeholder={placeholder ?? "search project files…"}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.currentTarget.value);
            onChange(e.currentTarget.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (!open) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((i) => Math.min(results.length - 1, i + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((i) => Math.max(0, i - 1));
            } else if (e.key === "Enter" && results[active]) {
              e.preventDefault();
              choose(results[active]);
            } else if (e.key === "Escape") {
              e.preventDefault();
              setOpen(false);
            }
          }}
          className="min-w-0 flex-1 bg-transparent font-mono text-sm text-foreground placeholder:text-muted-foreground/60 focus:outline-none"
          aria-label="script file"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
        />
        {loading && <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" aria-hidden />}
      </div>
      <button
        type="button"
        onClick={() => void browse()}
        disabled={disabled || browsing}
        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-border px-2.5 text-sm text-muted-foreground transition-colors hover:border-muted-foreground/60 hover:text-foreground disabled:opacity-60"
        title="open your system's file dialog"
      >
        {browsing ? (
          <Loader2 className="size-3.5 animate-spin" aria-hidden />
        ) : (
          <FolderOpen className="size-3.5" aria-hidden />
        )}
        browse…
      </button>
      </div>
      {browsing && (
        <p className="mt-1 text-xs text-muted-foreground">
          waiting for the file dialog. it may have opened behind this window.
        </p>
      )}
      {browseError && <p className="mt-1 text-xs text-destructive">{browseError}</p>}
      {open && (
        <div className="absolute inset-x-0 top-full z-50 mt-1 max-h-56 overflow-y-auto rounded-lg border border-border bg-popover py-1 shadow-lg">
          {results.length === 0 ? (
            <p className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-muted-foreground/70">
              {loading ? (
                <>
                  <Loader2 className="size-3 animate-spin" aria-hidden />
                  searching…
                </>
              ) : (
                "no matching files"
              )}
            </p>
          ) : (
            <ul id={listId} role="listbox">
              {results.map((path, i) => (
                <li key={path} role="option" aria-selected={i === active}>
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      choose(path);
                    }}
                    onMouseEnter={() => setActive(i)}
                    className={cn(
                      "flex w-full items-center gap-2 px-3 py-1 text-left text-xs",
                      i === active ? "bg-accent/60 text-foreground" : "text-muted-foreground",
                    )}
                  >
                    <FileCode className="size-3 shrink-0 opacity-70" aria-hidden />
                    <span className="truncate font-mono">{path}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
