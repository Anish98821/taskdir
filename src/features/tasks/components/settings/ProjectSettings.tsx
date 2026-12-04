"use client";

import { useOptimistic, useState, useTransition } from "react";
import { FolderOpen, FolderTree, Pencil, Tag } from "lucide-react";
import { saveProjectConfig } from "@/app/actions";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { InProgressDots } from "@/features/tasks/components/InProgressDots";
import type { ProjectConfig } from "@/lib/project-config";
import { FolderPicker } from "./FolderPicker";
import { FormField, SettingsItem, SettingsList, SettingsSection } from "./shared";

interface Props {
  project: ProjectConfig;
}

type Field = "name" | "tasks_dir";

export function ProjectSettings({ project }: Props) {
  const [pending, startTransition] = useTransition();
  const [optimistic, applyOptimistic] = useOptimistic(
    project,
    (_current, next: ProjectConfig) => next,
  );
  const [editing, setEditing] = useState<Field | null>(null);

  const save = (field: Field, value: string) => {
    setEditing(null);
    if (value === optimistic[field]) return;
    startTransition(async () => {
      applyOptimistic({ ...optimistic, [field]: value });
      await saveProjectConfig({ [field]: value });
    });
  };

  return (
    <SettingsSection
      title="project"
      description={
        <>
          settings for this project.
        </>
      }
    >
      <SettingsList>
        <ProjectRow
          icon={Tag}
          label="project name"
          value={optimistic.name}
          emptyValue="folder name"
          pending={pending}
          onEdit={() => setEditing("name")}
        />
        <ProjectRow
          icon={FolderTree}
          label="tasks directory"
          value={optimistic.tasks_dir}
          emptyValue="tasks"
          mono
          pending={pending}
          onEdit={() => setEditing("tasks_dir")}
        />
      </SettingsList>

      {editing === "name" && (
        <NameDialog
          initial={optimistic.name}
          pending={pending}
          onCancel={() => setEditing(null)}
          onSubmit={(v) => save("name", v)}
        />
      )}
      {editing === "tasks_dir" && (
        <TasksDirDialog
          initial={optimistic.tasks_dir}
          pending={pending}
          onCancel={() => setEditing(null)}
          onSubmit={(v) => save("tasks_dir", v)}
        />
      )}
    </SettingsSection>
  );
}

function ProjectRow({
  icon: Icon,
  label,
  value,
  emptyValue,
  mono,
  pending,
  onEdit,
}: {
  icon: typeof Tag;
  label: string;
  value: string;
  emptyValue: string;
  mono?: boolean;
  pending: boolean;
  onEdit: () => void;
}) {
  return (
    <SettingsItem>
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border text-muted-foreground">
        <Icon className="size-4" aria-hidden />
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-xs text-muted-foreground">{label}</span>
        {value ? (
          <span className={mono ? "truncate font-mono text-sm" : "truncate text-sm"}>
            {value}
          </span>
        ) : (
          <span className="truncate text-sm text-muted-foreground/70">{emptyValue}</span>
        )}
      </div>
      <Button
        variant="ghost"
        size="icon-sm"
        disabled={pending}
        onClick={onEdit}
        aria-label={`edit ${label}`}
        className="text-muted-foreground hover:text-foreground"
      >
        <Pencil />
      </Button>
    </SettingsItem>
  );
}

function DialogButtons({
  pending,
  canSave,
  onCancel,
}: {
  pending: boolean;
  canSave: boolean;
  onCancel: () => void;
}) {
  return (
    <DialogFooter>
      <Button type="button" variant="outline" size="sm" disabled={pending} onClick={onCancel}>
        cancel
      </Button>
      <Button type="submit" size="sm" disabled={!canSave}>
        {pending ? (
          <span className="inline-flex items-center gap-1.5">
            saving
            <InProgressDots />
          </span>
        ) : (
          "save changes"
        )}
      </Button>
    </DialogFooter>
  );
}

function NameDialog({
  initial,
  pending,
  onCancel,
  onSubmit,
}: {
  initial: string;
  pending: boolean;
  onCancel: () => void;
  onSubmit: (value: string) => void;
}) {
  const [draft, setDraft] = useState(initial);
  const canSave = !pending && draft.trim() !== initial;

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>edit project name</DialogTitle>
          <DialogDescription>
            shown in the sidebar header. defaults to the folder name if empty.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (canSave) onSubmit(draft.trim());
          }}
        >
          <FormField label="project name">
            <Input
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.currentTarget.value)}
              disabled={pending}
              placeholder="my project"
            />
          </FormField>
          <DialogButtons pending={pending} canSave={canSave} onCancel={onCancel} />
        </form>
      </DialogContent>
    </Dialog>
  );
}

function TasksDirDialog({
  initial,
  pending,
  onCancel,
  onSubmit,
}: {
  initial: string;
  pending: boolean;
  onCancel: () => void;
  onSubmit: (value: string) => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [browsing, setBrowsing] = useState(false);
  const trimmed = draft.trim();
  const canSave = !pending && trimmed.length > 0 && trimmed !== initial;

  return (
    <>
      <Dialog open={!browsing} onOpenChange={(open) => !open && onCancel()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>edit tasks directory</DialogTitle>
            <DialogDescription>
              relative to the project root, or absolute. defaults to{" "}
              <code>tasks</code>. changes take effect on next server restart.
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (canSave) onSubmit(trimmed);
            }}
          >
            <FormField label="tasks directory">
              <div className="flex items-center gap-2">
                <Input
                  autoFocus
                  value={draft}
                  onChange={(e) => setDraft(e.currentTarget.value)}
                  disabled={pending}
                  placeholder="tasks"
                  className="font-mono"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={pending}
                  onClick={() => setBrowsing(true)}
                  className="shrink-0"
                >
                  <FolderOpen data-icon="inline-start" />
                  browse…
                </Button>
              </div>
            </FormField>
            <DialogButtons pending={pending} canSave={canSave} onCancel={onCancel} />
          </form>
        </DialogContent>
      </Dialog>
      {browsing && (
        <FolderPicker
          title="choose the tasks directory"
          start={trimmed || initial}
          onCancel={() => setBrowsing(false)}
          onSelect={(picked) => {
            setDraft(picked);
            setBrowsing(false);
          }}
        />
      )}
    </>
  );
}
