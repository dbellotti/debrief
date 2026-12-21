import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const BIN = fileURLToPath(new URL("../bin/debrief.mjs", import.meta.url));
let home, settings;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "debrief-connect-test-"));
  settings = join(home, ".claude", "settings.json");
  await mkdir(join(home, ".claude"));
});

afterEach(() => rm(home, { recursive: true, force: true }));

const connect = () =>
  spawnSync(process.execPath, [BIN, "connect"], { env: { ...process.env, HOME: home }, encoding: "utf-8" });

describe("connect", () => {
  it("is idempotent and preserves other settings", async () => {
    await writeFile(settings, JSON.stringify({ model: "x", hooks: { Stop: [] } }));
    assert.equal(connect().status, 0);
    const first = await readFile(settings, "utf-8");
    assert.equal(connect().status, 0);
    assert.equal(await readFile(settings, "utf-8"), first);
    assert.deepEqual(JSON.parse(first), {
      model: "x",
      hooks: { Stop: [], SessionEnd: [{ hooks: [{ type: "command", command: "debrief-hook" }] }] },
    });
  });

  it("refuses to overwrite settings it cannot parse", async () => {
    await writeFile(settings, "{ broken");
    assert.equal(connect().status, 1);
    assert.equal(await readFile(settings, "utf-8"), "{ broken");
  });
});
