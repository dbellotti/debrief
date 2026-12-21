import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { isOpenAiUpToDate, syncConversations } from "../src/collect.mjs";

let dir, origXdg;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "debrief-collect-test-"));
  origXdg = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = join(dir, "xdg");
});

afterEach(async () => {
  if (origXdg === undefined) delete process.env.XDG_CONFIG_HOME;
  else process.env.XDG_CONFIG_HOME = origXdg;
  await rm(dir, { recursive: true, force: true });
});

const httpError = (status) => Object.assign(new Error(`API error: ${status}`), { status });

const sync = (overrides) => syncConversations(dir, false, {
  label: "Test", dir: "test", credential: "token",
  list: async () => [{ id: "a" }, { id: "b" }, { id: "c" }],
  get: async (id) => ({ id }),
  id: (c) => c.id, title: (c) => c.id, isUpToDate: () => true,
  ...overrides,
});

const saved = async () => (await readdir(join(dir, "cloud", "test"))).sort();

describe("syncConversations", () => {
  it("stops at a rate limit, and the next run fetches the rest", async () => {
    const asked = [];
    const result = await sync({ get: async (id) => {
      asked.push(id);
      if (id !== "a") throw httpError(429);
      return { id };
    } });
    assert.equal(result, "partial");
    assert.deepEqual(asked, ["a", "b"]);
    assert.deepEqual(await saved(), ["a.json"]);

    assert.equal(await sync(), "synced");
    assert.deepEqual(await saved(), ["a.json", "b.json", "c.json"]);
  });

  it("skips past other failures but reports them", async () => {
    const result = await sync({ get: async (id) => {
      if (id === "a") throw httpError(500);
      return { id };
    } });
    assert.equal(result, "partial");
    assert.deepEqual(await saved(), ["b.json", "c.json"]);
  });

  it("returns an error instead of throwing when listing fails", async () => {
    assert.equal(await sync({ list: async () => { throw httpError(429); } }), "error");
  });
});

describe("isOpenAiUpToDate", () => {
  const listed = { update_time: "2025-06-01T10:00:00.500Z" };
  const at = Date.parse("2025-06-01T10:00:00Z") / 1000;

  it("accepts a saved copy as new as, or newer than, the listing", () => {
    assert.equal(isOpenAiUpToDate({ update_time: at + 0.9 }, listed), true);
    assert.equal(isOpenAiUpToDate({ update_time: at + 15 }, listed), true);
  });

  it("refetches when the listing is newer or a time is missing", () => {
    assert.equal(isOpenAiUpToDate({ update_time: at - 60 }, listed), false);
    assert.equal(isOpenAiUpToDate({}, listed), false);
    assert.equal(isOpenAiUpToDate({ update_time: at }, {}), false);
  });
});
