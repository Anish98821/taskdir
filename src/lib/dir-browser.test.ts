import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { listDirs, toConfigPath } from "./dir-browser.ts";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

async function project(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "taskdir-dirs-test-"));
  roots.push(dir);
  await mkdir(path.join(dir, "tasks"));
  await mkdir(path.join(dir, "Docs"));
  await mkdir(path.join(dir, ".git"));
  await mkdir(path.join(dir, ".taskdir"));
  await writeFile(path.join(dir, "readme.md"), "x");
  return dir;
}

describe("listDirs", () => {
  it("lists visible sub-folders only, sorted, with the parent", async () => {
    const root = await project();
    const l = await listDirs("", root);
    assert.equal(l.path, root);
    assert.deepEqual(l.dirs.map((d) => d.name), [".taskdir", "Docs", "tasks"]);
    assert.equal(l.parent, path.dirname(root));
    assert.ok(l.roots.length >= 1);
  });

  it("resolves relative targets and falls back to the nearest existing folder", async () => {
    const root = await project();
    assert.equal((await listDirs("tasks", root)).path, path.join(root, "tasks"));
    assert.equal((await listDirs("tasks/not/made/yet", root)).path, path.join(root, "tasks"));
  });
});

describe("toConfigPath", () => {
  it("stores folders inside the project relatively, others absolutely", () => {
    const root = path.resolve("/proj");
    assert.equal(toConfigPath(path.join(root, "work", "tasks"), root), "work/tasks");
    assert.equal(toConfigPath(root, root), ".");
    const outside = path.resolve("/elsewhere/tasks");
    assert.equal(toConfigPath(outside, root), outside);
  });
});
