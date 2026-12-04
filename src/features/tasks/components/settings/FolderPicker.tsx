"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowUp, Folder, HardDrive, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

interface Listing {
  path: string;
  parent: string | null;
  dirs: { name: string; path: string }[];
  roots: string[];
  configPath: string;
}

interface Props {
  title: string;
  // Where to start: absolute, or relative to the project root.
  start: string;
  onCancel: () => void;
  // Receives the folder as it should be stored (project-relative if inside).
  onSelect: (configPath: string) => void;
}

// Folder browser served by the local taskdir server: click into folders,
// go up, switch drives, then "select this folder".
export function FolderPicker({ title, start, onCancel, onSelect }: Props) {
  const [listing, setListing] = useState<Listing | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (target: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/dirs?path=${encodeURIComponent(target)}`, { cache: "no-store" });
      const body = (await res.json()) as Listing & { error?: string };
      if (!res.ok) throw new Error(body.error ?? `failed (${res.status})`);
      setListing(body);
    } catch (e) {
      setError(e instanceof Error ? e.message : "failed to list folders");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Fetch the starting folder once, when the picker opens.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(start);
  }, [load, start]);

  return (
    <Dialog open onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="break-all font-mono text-xs">
            {listing?.path ?? "…"}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-2">
          {listing && listing.roots.length > 1 && (
            <div className="flex flex-wrap gap-1">
              {listing.roots.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => void load(r)}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-xs",
                    listing.path.toLowerCase().startsWith(r.toLowerCase())
                      ? "border-ring bg-muted text-foreground"
                      : "border-border text-muted-foreground hover:text-foreground",
                  )}
                >
                  <HardDrive className="size-3" aria-hidden />
                  {r.replace(/\\$/, "")}
                </button>
              ))}
            </div>
          )}

          <div className="h-72 overflow-y-auto rounded-lg border border-border">
            {error ? (
              <p className="p-3 text-xs text-destructive">{error}</p>
            ) : !listing ? (
              <p className="flex items-center gap-1.5 p-3 text-xs text-muted-foreground">
                <Loader2 className="size-3 animate-spin" aria-hidden />
                loading…
              </p>
            ) : (
              <ul className={cn("py-1 text-sm", loading && "opacity-60")}>
                {listing.parent && (
                  <li>
                    <button
                      type="button"
                      onClick={() => void load(listing.parent!)}
                      className="flex w-full items-center gap-2 px-3 py-1 text-left text-muted-foreground hover:bg-muted/40 hover:text-foreground"
                    >
                      <ArrowUp className="size-3.5" aria-hidden />
                      ..
                    </button>
                  </li>
                )}
                {listing.dirs.length === 0 && (
                  <li className="px-3 py-1 text-xs text-muted-foreground/70">no sub-folders</li>
                )}
                {listing.dirs.map((d) => (
                  <li key={d.path}>
                    <button
                      type="button"
                      onClick={() => void load(d.path)}
                      className="flex w-full items-center gap-2 px-3 py-1 text-left text-foreground hover:bg-muted/40"
                    >
                      <Folder className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="truncate">{d.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {listing && (
            <p className="text-xs text-muted-foreground">
              will be saved as <code className="font-mono">{listing.configPath}</code>
            </p>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" size="sm" onClick={onCancel}>
            cancel
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!listing || loading}
            onClick={() => listing && onSelect(listing.configPath)}
          >
            select this folder
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
