import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

let tmpDir, origXdg, auth;

before(async () => {
  tmpDir = await mkdtemp(join(tmpdir(), "debrief-auth-test-"));
  origXdg = process.env.XDG_DATA_HOME;
  // AUTH_PATH is resolved at import time
  process.env.XDG_DATA_HOME = tmpDir;
  auth = await import("../src/auth.mjs");
});

after(async () => {
  if (origXdg === undefined) delete process.env.XDG_DATA_HOME;
  else process.env.XDG_DATA_HOME = origXdg;
  await rm(tmpDir, { recursive: true, force: true });
});

const mode = async () => (await stat(auth.AUTH_PATH)).mode & 0o777;

describe("saveAuth", () => {
  it("creates auth.json readable only by the owner", async () => {
    await auth.saveAuth({ cookie: "a" });
    assert.equal(await mode(), 0o600);
  });

  it("tightens an existing world-readable file and keeps other fields", async () => {
    await chmod(auth.AUTH_PATH, 0o644);
    await auth.saveAuth({ orgId: "b" });
    assert.equal(await mode(), 0o600);
    assert.deepEqual(JSON.parse(await readFile(auth.AUTH_PATH, "utf-8")), { cookie: "a", orgId: "b" });
  });
});
