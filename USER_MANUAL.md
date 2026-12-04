# User Manual

This manual explains how to run Taskdir locally and how to initialize it for another project.

## Requirements

- Node.js with support for `--experimental-strip-types`
- npm
- Git, if you want task changes tracked or ignored through `.gitignore`

Install dependencies in the Taskdir repo:

```bash
npm install
```

## Run Taskdir For This Repo

From the Taskdir repo:

```bash
npm run dev
```

Open:

```text
http://localhost:3000
```

By default in this repo, tasks are read from `./tasks/` unless `TASKDIR_TASKS_DIR` or `.taskdir/config.toml` points elsewhere.

## Initialize Taskdir In A New Project

From the project you want to track:

```bash
node --experimental-strip-types --no-warnings C:\Projects\taskdir\bin\taskdir.ts init --yes
```

By default this creates:

```text
.taskdir/
  config.toml
  README.md
  tasks/
```

The generated `.taskdir/config.toml` contains:

```toml
tasks_dir = ".taskdir/tasks"
```

To choose a different task location:

```bash
node --experimental-strip-types --no-warnings C:\Projects\taskdir\bin\taskdir.ts init --tasks-dir tasks
```

If the target project is a Git repo, `taskdir init` adds `.taskdir/` to `.gitignore`. This keeps the whole local taskdir folder — config, statuses, and task state — out of the project repo by default. If `--tasks-dir` points somewhere outside `.taskdir/` but still inside the project, that directory is ignored too; a tasks directory outside the project root is left alone.

Entries already covered by an existing `.gitignore` pattern are not duplicated. To share taskdir config with your team instead, remove the `.taskdir/` line and commit the files you want tracked.

## Point Taskdir At Another Project

Run the Taskdir web app with `TASKDIR_TASKS_DIR` set:

```powershell
$env:TASKDIR_TASKS_DIR = "C:\Path\To\Project\.taskdir\tasks"
npm run dev
```

Or launch Taskdir from a directory that has `.taskdir/config.toml`; the task service resolves that config automatically.

## Use Taskdir From The Shell

The CLI is the default way agents talk to taskdir. Every tool is a plain
`taskdir` subcommand — no MCP client required. The command surface is derived
from the same schema the MCP server uses, so the two never drift.

```bash
taskdir tools                                    # list every tool
taskdir create_task --title "Fix login" --mode bugfix
taskdir list_tasks --status in_progress
taskdir update_status 0001 done                  # required fields can be positional
taskdir register_agent --name "Codex" --provider openai
taskdir list_agents
taskdir <tool> --help                            # options for any one tool
```

Option names match the tool fields. This covers the full surface: tasks, files,
modes, and agent registration.

## Configure An Agent Through MCP

Prefer MCP tool calls? Use the stdio MCP server:

```bash
node --experimental-strip-types --no-warnings C:\Projects\taskdir\bin\taskdir.ts mcp
```

Set `TASKDIR_TASKS_DIR` in the agent's MCP environment if the agent should operate on a specific project:

```text
TASKDIR_TASKS_DIR=C:\Path\To\Project\.taskdir\tasks
```

The MCP server exposes the same tools as the CLI: task listing, creation, status updates, metadata updates, and markdown file operations.

## Create A Task

In the web UI:

1. Click the new task control.
2. Enter a title.
3. Pick priority and workflow mode.
4. Add optional context in `context.md`.
5. Save.

Quick-add in the task list creates a task with defaults.

From an agent (CLI `taskdir create_task` or the MCP tool), call `create_task` with:

```json
{
  "title": "Fix login redirect",
  "context": "Steps and expectations here",
  "priority": "med",
  "mode": "bugfix",
  "tags": ["frontend"]
}
```

## Task Statuses

- `pending`: ready for an agent to pick up
- `in_progress`: currently being worked
- `blocked`: agent needs human input
- `done`: finished

## Human-In-The-Loop Flow

When a task is blocked, open it in the UI, read the question in `clarification.md`, append your answer in the file editor, and set the status back to `in_progress` from the status dropdown.

## Task Files

Common files:

- `context.md`: initial task context
- `clarification.md`: questions and answers when blocked

You can create additional markdown files (notes, a `report.md`, …) from the file tab menu.

The file editor supports edit and preview modes. Saves use mtime conflict detection; if a file changed on disk, Taskdir asks whether to reload or overwrite.

## Hooks

Run a shell command or POST a webhook when things happen. Configure in the web
UI (Settings → hooks) or edit `.taskdir/hooks.toml` directly:

```toml
[[hook]]
name = "notify on status change"
event = "task.status_changed"
type = "command"
command = "notify-send \"$TASKDIR_EVENT\""

[[hook]]
name = "post new tasks"
event = "task.created"
type = "webhook"
url = "https://example.com/taskdir"
```

Every hook has a `name` and exactly one `event`: `task.created`,
`task.status_changed`, `task.updated`, `task.deleted`, `agent.registered` or
`agent.unregistered`. To react to several events, add a hook for each. A hook
written without a name gets one from its event and command (e.g.
`task.created: notify.sh`), and an old `event = "*"` hook is loaded as one hook
per event; both are saved that way the next time hooks are edited.

- **command** hooks get the event JSON on stdin, plus `TASKDIR_EVENT` and
  `TASKDIR_*` env vars for each scalar payload field (e.g. `TASKDIR_ID`).
- **webhook** hooks receive a JSON body `{ event, timestamp, data }`.

A command hook either runs **inline** code or a **file** from your project. Both
run from the project root.

- **inline**: type a shell command, or a whole script. On disk a one-liner is a
  `command`; anything longer is a `script` block, which the engine writes to a
  temp file and runs, honoring a shebang (`#!/usr/bin/env node`, `#!/bin/bash`,
  …) cross-platform, or falling back to the platform shell.
- **file**: pick a script from the project (Settings → hooks has a search box);
  on disk it's `file = "scripts/notify.js"`. It runs with the interpreter its
  extension implies: `node` for `.js`/`.mjs`/`.cjs`/`.ts`, `python` for `.py`,
  `sh`/`bash` for `.sh`/`.bash`, `powershell` for `.ps1`, `ruby` for `.rb`;
  anything else (e.g. `.cmd`, or an executable with a shebang) runs directly.

```toml
[[hook]]
name = "log new tasks"
event = "task.created"
type = "command"
script = '''
#!/usr/bin/env node
console.log(`new task: ${process.env.TASKDIR_ID}`)
'''
```

Toggle a hook off without deleting it via the power button in Settings → hooks,
or add `enabled = false` to its table. Hooks fire unless explicitly disabled:

```toml
[[hook]]
name = "post new tasks"
event = "task.created"
type = "webhook"
url = "https://example.com/taskdir"
enabled = false                  # keeps the config, stops it firing
```

Firing is best-effort and non-blocking — a slow or failing hook never blocks the
operation that triggered it (10s timeout).

## Sorting And Filtering

The task list supports:

- search by id, title, or tag
- status filter
- sort by latest, priority, or status

## Maintenance

Before calling code work done:

```bash
npm test
npm run lint
```

For production-readiness checks:

```bash
npm run build
```

For MCP changes:

```bash
'{"jsonrpc":"2.0","id":1,"method":"initialize"}' | node --experimental-strip-types --no-warnings bin/taskdir.ts mcp
'{"jsonrpc":"2.0","id":2,"method":"tools/list"}' | node --experimental-strip-types --no-warnings bin/taskdir.ts mcp
```
