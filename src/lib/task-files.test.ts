import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { handleRpc, type JsonRpcResponse } from "./mcp-handler.ts";
import {
  addFile,
  createTask,
  deleteFile,
  getTask,
  listTaskFiles,
  renameFile,
} from "./tasks-core.ts";
import {
  assertSafeAttachmentName,
  sanitizeAttachmentName,
} from "./tasks/validation.ts";
import {
  registerTempTasksDirCleanup,
  useTempTasksDir,
} from "./test-support/temp-tasks-dir.ts";
import { handleServe, handleUpload } from "../features/tasks/services/taskFileHttp.ts";
import { handleMcpPost } from "../app/mcp/http.ts";

registerTempTasksDirCleanup();

// 1x1 transparent PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

async function call(name: string, args: Record<string, unknown>) {
  const res = (await handleRpc({
    jsonrpc: "2.0",
    id: name,
    method: "tools/call",
    params: { name, arguments: args },
  })) as JsonRpcResponse;
  return res;
}

async function callOk(name: string, args: Record<string, unknown>) {
  const res = await call(name, args);
  assert.ok(res && "result" in res, JSON.stringify(res));
  return (res as { result: { content: Array<{ type: string; text?: string; data?: string; mimeType?: string }> } }).result.content;
}

async function textOf(name: string, args: Record<string, unknown>): Promise<string> {
  const content = await callOk(name, args);
  return content.map((c) => c.text ?? "").join("\n");
}

async function setupTaskWithFiles() {
  // useTempTasksDir is a test helper, not a React hook, despite its name.
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const dir = await useTempTasksDir("taskdir-files-test-");
  const task = await createTask({ title: "Files", context: "the context" });
  const folder = join(dir, task.folder);
  await writeFile(join(folder, "plan.md"), "the plan");
  await writeFile(join(folder, "report.md"), "a long report");
  await writeFile(join(folder, "clarification.md"), "a question");
  await writeFile(join(folder, "shot.png"), PNG);
  await writeFile(join(folder, "build.log"), "line 1\nline 2\n");
  await mkdir(join(folder, "assets"));
  return { dir, folder, id: task.id };
}

describe("attachment filenames", () => {
  it("accepts ordinary names and rejects unsafe ones", () => {
    for (const ok of ["shot.png", "My Screenshot (2).jpeg", "build.log", "a_b-c.tar.gz", "report.md"]) {
      assert.doesNotThrow(() => assertSafeAttachmentName(ok), ok);
    }
    for (const bad of ["../x.png", "a/b.png", "a\\b.png", ".hidden", "status", "META.toml", "nul.txt", "trailing.", "", "x".repeat(201)]) {
      assert.throws(() => assertSafeAttachmentName(bad), /invalid filename/, bad);
    }
  });

  it("sanitizes uploaded names into safe ones", () => {
    assert.equal(sanitizeAttachmentName("C:\\Users\\me\\Screen Shot 1.png"), "Screen Shot 1.png");
    assert.equal(sanitizeAttachmentName("../../etc/passwd"), "passwd");
    assert.equal(sanitizeAttachmentName(".env"), "env");
    assert.equal(sanitizeAttachmentName("résumé?.pdf"), "resume-.pdf");
    assert.equal(sanitizeAttachmentName("status"), "status-file");
    assert.equal(sanitizeAttachmentName("..."), "file");
    for (const raw of ["a/b", "x:y*z", "  lead.txt", "CON", "end. "]) {
      assert.doesNotThrow(() => assertSafeAttachmentName(sanitizeAttachmentName(raw)), raw);
    }
  });
});

describe("task attachments in core", () => {
  it("separates markdown tabs from attachments and hides bookkeeping files", async () => {
    const { id, folder } = await setupTaskWithFiles();
    const task = await getTask(id);
    assert.ok(task);
    assert.equal(task.path, folder);
    assert.deepEqual(
      task.files.map((f) => f.name).sort(),
      ["clarification.md", "context.md", "plan.md", "report.md"],
    );
    assert.deepEqual(
      task.attachments.map((a) => [a.name, a.kind]),
      [["build.log", "text"], ["shot.png", "image"], ["assets", "folder"]],
    );
  });

  it("adds files without clobbering, renames and deletes them", async () => {
    const { id, folder } = await setupTaskWithFiles();
    const first = await addFile(id, "shot.png", PNG);
    assert.equal(first.name, "shot (1).png");
    const again = await addFile(id, "shot.png", PNG);
    assert.equal(again.name, "shot (2).png");
    await assert.rejects(addFile(id, "shot.png", PNG, { failIfExists: true }), /already exists/);
    const replaced = await addFile(id, "shot.png", Buffer.from("new"), { overwrite: true });
    assert.equal(replaced.name, "shot.png");
    assert.equal(await readFile(join(folder, "shot.png"), "utf8"), "new");

    await assert.rejects(renameFile(id, "shot (1).png", "shot (2).png"), /already exists/);
    await renameFile(id, "shot (1).png", "diagram.png");
    await deleteFile(id, "diagram.png");
    await assert.rejects(deleteFile(id, "status"), /invalid filename/);
    await assert.rejects(deleteFile(id, "assets"), /not a file/);

    const names = (await listTaskFiles(id)).map((f) => f.name);
    assert.ok(names.includes("assets/"));
    assert.ok(!names.includes("status") && !names.includes("meta.toml"));
    assert.ok(!names.includes("diagram.png"));
  });
});

describe("file tools", () => {
  it("get_task inlines only context.md and plan.md and lists the rest", async () => {
    const { id, folder } = await setupTaskWithFiles();
    const out = await textOf("get_task", { id });
    assert.match(out, new RegExp(`folder: ${folder.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}`));
    assert.match(out, /## context\.md\n\nthe context/);
    assert.match(out, /## plan\.md\n\nthe plan/);
    assert.ok(out.indexOf("## context.md") < out.indexOf("## plan.md"));
    assert.doesNotMatch(out, /a long report/);
    assert.doesNotMatch(out, /a question/);
    assert.match(out, /## other files/);
    for (const listed of ["- clarification.md (markdown", "- report.md (markdown", "- shot.png (image", "- build.log (text", "- assets/ (folder)"]) {
      assert.ok(out.includes(listed), `missing ${listed}`);
    }
  });

  it("get_task omits the other-files section when there is nothing else", async () => {
    await useTempTasksDir("taskdir-files-test-");
    const task = await createTask({ title: "Bare", context: "just context" });
    const out = await textOf("get_task", { id: task.id });
    assert.match(out, /## context\.md\n\njust context/);
    assert.doesNotMatch(out, /other files/);
  });

  it("read_file returns text, images as image blocks, and refuses escapes", async () => {
    const { id } = await setupTaskWithFiles();
    assert.equal(await textOf("read_file", { id, filename: "build.log" }), "line 1\nline 2\n");
    assert.equal(await textOf("read_file", { id, filename: "report.md" }), "a long report");

    const img = await callOk("read_file", { id, filename: "shot.png" });
    assert.equal(img[0].type, "text");
    assert.match(img[0].text ?? "", /shot\.png \(image, image\/png/);
    assert.equal(img[1].type, "image");
    assert.equal(img[1].mimeType, "image/png");
    assert.equal(img[1].data, PNG.toString("base64"));

    for (const filename of ["../meta.toml", "meta.toml", "status", "missing.txt", "assets"]) {
      const res = await call("read_file", { id, filename });
      assert.ok(res && "error" in res, filename);
    }
  });

  it("add_file copies from disk, resolving relative paths from the project root", async () => {
    const { dir, folder, id } = await setupTaskWithFiles();
    await writeFile(join(dir, "trace.txt"), "trace");
    const out = await textOf("add_file", { id, source_path: "trace.txt" });
    assert.match(out, /added trace\.txt/);
    assert.equal(await readFile(join(folder, "trace.txt"), "utf8"), "trace");

    const clash = await call("add_file", { id, source_path: "trace.txt" });
    assert.ok(clash && "error" in clash);
    await textOf("add_file", { id, source_path: join(dir, "trace.txt"), filename: "renamed.txt" });
    await textOf("add_file", { id, source_path: "trace.txt", overwrite: true });

    const files = JSON.parse(await textOf("list_files", { id })) as Array<{ name: string; kind: string; path: string }>;
    const renamed = files.find((f) => f.name === "renamed.txt");
    assert.ok(renamed);
    assert.equal(renamed.kind, "text");
    assert.equal(renamed.path, join(folder, "renamed.txt"));
  });
});

describe("task file HTTP boundary", () => {
  it("uploads multipart files and serves them back safely", async () => {
    const { id, folder } = await setupTaskWithFiles();
    const form = new FormData();
    form.append("file", new Blob([PNG], { type: "image/png" }), "shot.png");
    form.append("file", new Blob(["<script>alert(1)</script>"]), "page.html");
    const res = await handleUpload(
      new Request(`http://localhost:3000/api/tasks/${id}/files`, {
        method: "POST",
        body: form,
        headers: { origin: "http://localhost:3000", host: "localhost:3000" },
      }),
      id,
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as { files: { name: string }[] };
    assert.deepEqual(body.files.map((f) => f.name), ["shot (1).png", "page.html"]);
    assert.ok((await readFile(join(folder, "shot (1).png"))).equals(PNG));

    const img = await handleServe(new Request("http://localhost:3000/x"), id, "shot (1).png");
    assert.equal(img.status, 200);
    assert.equal(img.headers.get("content-type"), "image/png");
    assert.match(img.headers.get("content-security-policy") ?? "", /sandbox/);
    assert.ok(Buffer.from(await img.arrayBuffer()).equals(PNG));

    const html = await handleServe(new Request("http://localhost:3000/x"), id, "page.html");
    assert.equal(html.headers.get("content-type"), "text/plain; charset=utf-8");
    assert.equal(html.headers.get("x-content-type-options"), "nosniff");

    const dl = await handleServe(new Request("http://localhost:3000/x?download"), id, "build.log");
    assert.match(dl.headers.get("content-disposition") ?? "", /^attachment/);

    assert.equal((await handleServe(new Request("http://localhost:3000/x"), id, "nope.png")).status, 404);
    assert.equal((await handleServe(new Request("http://localhost:3000/x"), id, "meta.toml")).status, 400);
  });

  it("refuses cross-origin uploads and MCP calls", async () => {
    const { id } = await setupTaskWithFiles();
    const form = new FormData();
    form.append("file", new Blob(["x"]), "x.txt");
    const upload = await handleUpload(
      new Request(`http://localhost:3000/api/tasks/${id}/files`, {
        method: "POST",
        body: form,
        headers: { origin: "https://evil.example", host: "localhost:3000" },
      }),
      id,
    );
    assert.equal(upload.status, 403);

    const mcp = await handleMcpPost(
      new Request("http://localhost:3000/mcp", {
        method: "POST",
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
        headers: { origin: "https://evil.example", host: "localhost:3000", "content-type": "text/plain" },
      }),
    );
    assert.equal(mcp.status, 403);

    // Same-origin and Origin-less (non-browser) clients still work.
    const local = await handleMcpPost(
      new Request("http://localhost:3000/mcp", {
        method: "POST",
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
        headers: { host: "localhost:3000" },
      }),
    );
    assert.equal(local.status, 200);
  });
});
