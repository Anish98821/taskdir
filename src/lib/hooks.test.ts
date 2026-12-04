import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fireHooks, HOOK_EVENTS, parseHooksToml, stringifyHooksToml } from "./hooks.ts";

const prevRoot = process.env.TASKDIR_PROJECT_ROOT;
const roots: string[] = [];

async function useTempProjectRoot(hooksToml?: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "taskdir-hooks-test-"));
  roots.push(dir);
  process.env.TASKDIR_PROJECT_ROOT = dir;
  if (hooksToml !== undefined) {
    await mkdir(join(dir, ".taskdir"), { recursive: true });
    await writeFile(join(dir, ".taskdir", "hooks.toml"), hooksToml, "utf8");
  }
  return dir;
}

interface Received {
  event: string;
  data: Record<string, unknown>;
}

async function withServer(
  fn: (url: string, received: Received[]) => Promise<void>,
): Promise<void> {
  const received: Received[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      try {
        received.push(JSON.parse(Buffer.concat(chunks).toString()));
      } catch {
        /* ignore malformed */
      }
      res.writeHead(200);
      res.end("ok");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  try {
    await fn(`http://127.0.0.1:${port}/`, received);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

afterEach(async () => {
  if (prevRoot === undefined) delete process.env.TASKDIR_PROJECT_ROOT;
  else process.env.TASKDIR_PROJECT_ROOT = prevRoot;
  await Promise.all(roots.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe("parseHooksToml", () => {
  it("parses valid hook tables and drops invalid ones", () => {
    const config = parseHooksToml(`
[[hook]]
event = "task.created"
type = "command"
command = "echo hi"

[[hook]]
event = "task.deleted"
type = "webhook"
url = "https://example.com/hook"
name = "cleanup"

# invalid: unknown event
[[hook]]
event = "task.exploded"
type = "command"
command = "echo no"

# invalid: bad type
[[hook]]
event = "task.created"
type = "smoke-signal"
`);
    assert.deepEqual(config.hooks, [
      // No name in the file: one is derived from the event and command.
      { event: "task.created", type: "command", command: "echo hi", name: "task.created: echo" },
      { event: "task.deleted", type: "webhook", url: "https://example.com/hook", name: "cleanup" },
    ]);
  });

  it("expands a legacy every-event hook into one hook per event", () => {
    const config = parseHooksToml(`
[[hook]]
event = "*"
type = "webhook"
url = "https://example.com"
name = "all"
`);
    assert.deepEqual(
      config.hooks.map((h) => [h.event, h.name, h.url]),
      HOOK_EVENTS.map((ev) => [ev, "all", "https://example.com"]),
    );
    // Saved back as individual hooks; "*" never reappears.
    assert.doesNotMatch(stringifyHooksToml(config), /"\*"/);
  });

  it("always writes a name, deriving one if a hook lacks it", () => {
    const toml = stringifyHooksToml({
      hooks: [
        { event: "task.created", type: "command", command: "./scripts/notify.sh --loud", name: "" },
        { event: "agent.registered", type: "webhook", url: "https://hooks.example.com/x", name: "ping" },
      ],
    });
    assert.match(toml, /name = "task.created: notify.sh"/);
    assert.match(toml, /name = "ping"/);
  });

  it("parses the enabled flag and defaults to enabled when absent", () => {
    const config = parseHooksToml(`
[[hook]]
event = "task.created"
type = "command"
command = "echo off"
enabled = false

[[hook]]
event = "task.created"
type = "command"
command = "echo on"
enabled = true

[[hook]]
event = "task.created"
type = "command"
command = "echo default"
`);
    assert.deepEqual(
      config.hooks.map((h) => [h.command, h.enabled]),
      [
        ["echo off", false],
        ["echo on", undefined],
        ["echo default", undefined],
      ],
    );
  });

  it("round-trips a disabled hook through stringify", () => {
    const toml = stringifyHooksToml({
      hooks: [
        { event: "task.created", type: "command", command: "echo hi", name: "off", enabled: false },
      ],
    });
    assert.match(toml, /enabled = false/);
    assert.deepEqual(parseHooksToml(toml).hooks, [
      { event: "task.created", type: "command", command: "echo hi", name: "off", enabled: false },
    ]);
  });

  it("omits enabled from stringify when the hook is enabled", () => {
    const toml = stringifyHooksToml({
      hooks: [{ event: "task.created", type: "command", command: "echo hi", name: "on" }],
    });
    assert.doesNotMatch(toml, /enabled/);
  });

  it("round-trips a multi-line inline script verbatim", () => {
    const script = "#!/usr/bin/env node\nconsole.log('hi')\n// don't 'mangle' \"quotes\"";
    const toml = stringifyHooksToml({
      hooks: [{ event: "task.created", type: "command", script, name: "node script" }],
    });
    assert.match(toml, /script = '''/);
    assert.deepEqual(parseHooksToml(toml).hooks, [
      { event: "task.created", type: "command", script, name: "node script" },
    ]);
  });

  it("parses a single-line quoted script", () => {
    const config = parseHooksToml(`
[[hook]]
event = "task.created"
type = "command"
script = "echo inline"
`);
    assert.deepEqual(config.hooks, [
      { event: "task.created", type: "command", script: "echo inline", name: "task.created: inline script" },
    ]);
  });
});

describe("fireHooks", () => {
  it("posts the payload to a matching webhook", async () => {
    await withServer(async (url, received) => {
      await useTempProjectRoot(
        `[[hook]]\nevent = "task.created"\ntype = "webhook"\nurl = "${url}"\n`,
      );
      await fireHooks("task.created", { id: "0001", title: "Hi" });
      assert.equal(received.length, 1);
      assert.equal(received[0].event, "task.created");
      assert.deepEqual(received[0].data, { id: "0001", title: "Hi" });
    });
  });

  it("still fires a legacy '*' hook for every event", async () => {
    await withServer(async (url, received) => {
      await useTempProjectRoot(
        `[[hook]]\nevent = "*"\ntype = "webhook"\nurl = "${url}"\n`,
      );
      await fireHooks("agent.registered", { id: "codex" });
      assert.equal(received.length, 1);
      assert.equal(received[0].event, "agent.registered");
    });
  });

  it("does not fire for non-matching events", async () => {
    await withServer(async (url, received) => {
      await useTempProjectRoot(
        `[[hook]]\nevent = "task.deleted"\ntype = "webhook"\nurl = "${url}"\n`,
      );
      await fireHooks("task.created", { id: "0001" });
      assert.equal(received.length, 0);
    });
  });

  it("does not fire a disabled hook", async () => {
    await withServer(async (url, received) => {
      await useTempProjectRoot(
        `[[hook]]\nevent = "task.created"\ntype = "webhook"\nurl = "${url}"\nenabled = false\n`,
      );
      await fireHooks("task.created", { id: "0001" });
      assert.equal(received.length, 0);
    });
  });

  it("is a no-op when there is no hooks config", async () => {
    await useTempProjectRoot();
    await fireHooks("task.created", { id: "0001" }); // must not throw
  });

  it("runs a project file hook with node, from the project root", async () => {
    const dir = await useTempProjectRoot();
    await mkdir(join(dir, "scripts"), { recursive: true });
    // Relative output path: only lands in the project if cwd is the root.
    await writeFile(
      join(dir, "scripts", "on-create.js"),
      `require("fs").writeFileSync("file-hook.txt", process.env.TASKDIR_EVENT + ":" + process.env.TASKDIR_ID)`,
      "utf8",
    );
    await mkdir(join(dir, ".taskdir"), { recursive: true });
    const toml = stringifyHooksToml({
      hooks: [{ event: "task.created", type: "command", file: "scripts/on-create.js", name: "" }],
    });
    assert.match(toml, /file = "scripts\/on-create.js"/);
    assert.match(toml, /name = "task.created: on-create.js"/);
    assert.equal(parseHooksToml(toml).hooks[0].file, "scripts/on-create.js");
    await writeFile(join(dir, ".taskdir", "hooks.toml"), toml, "utf8");

    await fireHooks("task.created", { id: "0007" });
    assert.equal(await readFile(join(dir, "file-hook.txt"), "utf8"), "task.created:0007");
  });

  it("runs an inline script, honoring its shebang", async () => {
    const dir = await useTempProjectRoot();
    const outfile = join(dir, "out.txt").replace(/\\/g, "\\\\");
    // A node shebang picks the interpreter cross-platform; the script writes
    // the event name (surfaced as TASKDIR_EVENT) to a file we can assert on.
    const script = [
      "#!/usr/bin/env node",
      `require("fs").writeFileSync("${outfile}", process.env.TASKDIR_EVENT)`,
    ].join("\n");
    await mkdir(join(dir, ".taskdir"), { recursive: true });
    await writeFile(
      join(dir, ".taskdir", "hooks.toml"),
      stringifyHooksToml({
        hooks: [{ event: "task.created", type: "command", script, name: "write event" }],
      }),
      "utf8",
    );
    await fireHooks("task.created", { id: "0001" });
    const written = await readFile(join(dir, "out.txt"), "utf8");
    assert.equal(written, "task.created");
  });
});
