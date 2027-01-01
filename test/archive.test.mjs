import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { gitCommitAndPush, gitPull, withArchive } from "../src/archive.mjs";

let tmpDir;
let origXdg;

beforeEach(async () => {
  tmpDir = await mkdtemp(join(tmpdir(), "debrief-archive-test-"));
  // Isolate from real config so getArchiveType returns "local"
  origXdg = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = join(tmpDir, "xdg");
});

afterEach(async () => {
  if (origXdg === undefined) delete process.env.XDG_CONFIG_HOME;
  else process.env.XDG_CONFIG_HOME = origXdg;
  await rm(tmpDir, { recursive: true, force: true });
});

describe("withArchive", () => {
  it("calls callback with localPath and archiveType for local archives", async () => {
    let received;
    await withArchive(tmpDir, ["machines"], (ctx) => {
      received = ctx;
    });

    assert.equal(received.localPath, tmpDir);
    assert.equal(received.archiveType, "local");
    assert.equal(typeof received.syncBack, "function");
    assert.equal(typeof received.commitAndPush, "function");
  });

  it("returns the callback's return value", async () => {
    const result = await withArchive(tmpDir, [], () => 42);
    assert.equal(result, 42);
  });

  it("returns async callback's resolved value", async () => {
    const result = await withArchive(tmpDir, [], async () => "hello");
    assert.equal(result, "hello");
  });

  it("propagates callback errors after cleanup", async () => {
    await assert.rejects(
      () => withArchive(tmpDir, [], () => { throw new Error("boom"); }),
      { message: "boom" },
    );
  });

  it("commitAndPush is a no-op for local archives", async () => {
    let result;
    await withArchive(tmpDir, [], async (ctx) => {
      result = await ctx.commitAndPush("test message");
    });

    assert.equal(result, false);
  });
});

describe("git archive while the system shuts down", () => {
  let archive, remote, origPath;
  const git = (...args) => execFileSync("git", args, { encoding: "utf-8", stdio: "pipe" }).trim();

  // Puts a systemctl on PATH that reports the given system state.
  async function fakeSystemState(state) {
    const bin = join(tmpDir, "bin");
    await mkdir(bin, { recursive: true });
    await writeFile(join(bin, "systemctl"), `#!/bin/sh\necho ${state}\n[ ${state} = running ]\n`, { mode: 0o755 });
    process.env.PATH = `${bin}:${origPath}`;
  }

  beforeEach(async () => {
    origPath = process.env.PATH;
    remote = join(tmpDir, "remote.git");
    archive = join(tmpDir, "archive");
    git("init", "-q", "--bare", "-b", "main", remote);
    git("init", "-q", "-b", "main", archive);
    git("-C", archive, "config", "user.name", "Test");
    git("-C", archive, "config", "user.email", "test@example.com");
    git("-C", archive, "remote", "add", "origin", remote);
    await writeFile(join(archive, "first"), "1");
  });

  afterEach(() => { process.env.PATH = origPath; });

  it("commits without pushing, and the next collect pushes both commits", async () => {
    await fakeSystemState("stopping");
    await gitPull(archive);
    assert.equal(await gitCommitAndPush(archive, "first"), true);
    assert.equal(git("-C", archive, "log", "--format=%s"), "first");
    assert.equal(git("-C", remote, "for-each-ref"), "");

    await fakeSystemState("running");
    await writeFile(join(archive, "second"), "2");
    assert.equal(await gitCommitAndPush(archive, "second"), true);
    assert.equal(git("-C", remote, "log", "--format=%s", "main"), "second\nfirst");
  });

  it("pushes where there is no systemctl", async () => {
    const gitBin = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf-8" }).trim();
    const bin = join(tmpDir, "only-git");
    await mkdir(bin);
    await symlink(gitBin, join(bin, "git"));
    process.env.PATH = bin;
    assert.equal(await gitCommitAndPush(archive, "first"), true);
    process.env.PATH = origPath;
    assert.equal(git("-C", remote, "log", "--format=%s", "main"), "first");
  });
});
