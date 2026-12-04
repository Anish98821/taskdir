import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { GET } from "./route.ts";
import { createTask } from "../../../lib/tasks-core.ts";

let root: string;
let previousCwd: string;

beforeEach(async () => {
  previousCwd = process.cwd();
  root = await mkdtemp(join(tmpdir(), "taskdir-files-route-test-"));
  process.chdir(root);
});

afterEach(async () => {
  process.chdir(previousCwd);
  await rm(root, { recursive: true, force: true });
});

describe("files route", () => {
  it("returns matching files in the response shape used by clients", async () => {
    await writeFile(join(root, "alpha.md"), "alpha", "utf8");
    await writeFile(join(root, "beta.txt"), "beta", "utf8");

    const response = await GET(new Request("http://taskdir.test/api/files?q=alpha"));
    const body = await response.json() as { files?: string[] };

    assert.equal(response.status, 200);
    assert.deepEqual(body, { files: ["alpha.md"] });
  });

  it("lists the current task's own files first when given ?task", async () => {
    const tasksDir = join(root, "tasks");
    await mkdir(tasksDir);
    process.env.TASKDIR_TASKS_DIR = tasksDir;
    try {
      const task = await createTask({ title: "Shots", context: "ctx" });
      const folder = join(tasksDir, task.folder);
      await writeFile(join(folder, "login shot.png"), "png");
      await writeFile(join(folder, "crash.log"), "log");
      await mkdir(join(folder, "assets"));
      await writeFile(join(root, "shot-notes.md"), "project file", "utf8");

      const res = await GET(new Request(`http://taskdir.test/api/files?q=shot&task=${task.id}`));
      const body = await res.json() as { files: string[]; taskFiles: { name: string; image: boolean }[] };
      assert.deepEqual(body.taskFiles, [{ name: "login shot.png", image: true }]);
      assert.deepEqual(body.files, ["shot-notes.md"]);

      const all = await GET(new Request(`http://taskdir.test/api/files?q=&task=${task.id}`));
      const allBody = await all.json() as { taskFiles: { name: string }[] };
      // Folders and taskdir's own bookkeeping files are never offered.
      assert.deepEqual(allBody.taskFiles.map((f) => f.name), ["context.md", "crash.log", "login shot.png"]);

      const missing = await GET(new Request("http://taskdir.test/api/files?q=x&task=9999"));
      assert.deepEqual((await missing.json() as { taskFiles: unknown[] }).taskFiles, []);
    } finally {
      delete process.env.TASKDIR_TASKS_DIR;
    }
  });
});
