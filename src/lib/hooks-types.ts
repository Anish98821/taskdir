// Pure types + constants for the hooks feature, safe to import from client
// components (no node runtime). The engine lives in ./hooks.ts.

export const HOOK_EVENTS = [
  "task.created",
  "task.status_changed",
  "task.updated",
  "task.deleted",
  "agent.registered",
  "agent.unregistered",
] as const;

export type HookEvent = (typeof HOOK_EVENTS)[number];

// Every hook targets one specific event. (Old configs may still say
// `event = "*"`; the loader expands those into one hook per event.)
export const HOOK_EVENT_CHOICES = HOOK_EVENTS;

export type HookType = "command" | "webhook";
export const HOOK_TYPES: readonly HookType[] = ["command", "webhook"];

export interface Hook {
  event: HookEvent;
  type: HookType;
  // For command hooks, exactly one of `file`, `script` or `command` is set:
  //   file    — a script in the project (path relative to the project root),
  //             run with the interpreter its extension implies (see the engine)
  //   script  — inline code; the engine writes it to a temp file and runs it,
  //             honoring a shebang (e.g. `#!/usr/bin/env node`) or defaulting
  //             to the platform shell.
  //   command — a one-line shell command, run as-is in the platform shell
  file?: string;
  command?: string;
  script?: string;
  url?: string;
  // Required. Hooks written by hand without one get defaultHookName() when
  // loaded, which is saved back the next time the hooks are edited.
  name: string;
  // Whether the hook fires. Omitted (undefined) means enabled — only an
  // explicit `false` disables it, so existing configs keep firing.
  enabled?: boolean;
}

// A hook fires unless it has been explicitly disabled.
export function isHookEnabled(hook: Hook): boolean {
  return hook.enabled !== false;
}

// A command hook's effective action: inline script wins over a command string.
export function hookCommandSummary(hook: Hook): string {
  if (hook.type === "webhook") return hook.url ?? "";
  if (hook.file?.trim()) return hook.file.trim();
  if (hook.script?.trim()) return hook.script.trim().split(/\r?\n/)[0] ?? "";
  return hook.command ?? "";
}

// A readable stand-in name for a hook that has none: its event plus what it
// runs, e.g. "task.created: notify.sh" or "task.deleted: hooks.example.com".
export function defaultHookName(
  hook: Pick<Hook, "event" | "type" | "command" | "script" | "url" | "file">,
): string {
  const event = hook.event;
  let target = "";
  if (hook.type === "webhook") {
    try {
      target = new URL(hook.url ?? "").host;
    } catch {
      target = (hook.url ?? "").trim();
    }
  } else if (hook.file?.trim()) {
    target = hook.file.trim().split(/[\\/]/).pop() ?? hook.file.trim();
  } else if (hook.script?.trim()) {
    target = "inline script";
  } else {
    const first = (hook.command ?? "").trim().split(/\s+/)[0] ?? "";
    target = first.split(/[\\/]/).pop() ?? first;
  }
  const name = target ? `${event}: ${target}` : event;
  return name.length > 60 ? `${name.slice(0, 59)}…` : name;
}

export interface HooksConfig {
  hooks: Hook[];
}

export function isHookEvent(v: string): v is HookEvent {
  return (HOOK_EVENTS as readonly string[]).includes(v);
}
