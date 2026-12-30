import { describe, expect, test } from "bun:test";
import { createSyncHandler } from "../../netlify/functions/sync.mjs";
import {
  emptySyncEnvelope,
  mergeSyncEnvelopes,
  sanitizeSyncEnvelope,
  syncEnvelopesEqual,
  syncEnvelopeToStore,
  SyncValidationError,
} from "../../src/sync.js";

function envelope({
  settings = {},
  settingTimes = {},
  categories = [],
  links = [],
  tombstones = {},
  categoryOrder,
  categoryOrderUpdatedAt = 0,
  linkOrders = {},
  linkOrderUpdatedAt = {},
} = {}) {
  return sanitizeSyncEnvelope({
    schema: 1,
    settings,
    settingTimes,
    categories,
    links,
    tombstones: { categories: {}, links: {}, ...tombstones },
    categoryOrder: categoryOrder ?? categories.map((item) => item.id),
    categoryOrderUpdatedAt,
    linkOrders,
    linkOrderUpdatedAt,
  });
}

function category(id, name = id, updatedAt = 0, key = "") {
  return { id, name, key, updatedAt };
}

function link(id, categoryId, overrides = {}) {
  return {
    id,
    name: overrides.name ?? id,
    url: overrides.url ?? `https://${id}.example`,
    categoryId,
    key: overrides.key ?? "",
    ...(overrides.favorite !== undefined ? { favorite: overrides.favorite } : {}),
    updatedAt: overrides.updatedAt ?? 0,
  };
}

class FakeStore {
  constructor(initial = null) {
    this.data = initial ? JSON.parse(JSON.stringify(initial)) : null;
    this.etag = initial ? '"1"' : null;
    this.writes = [];
    this.conflictOnce = false;
  }

  async getWithMetadata() {
    if (!this.data) return null;
    return { data: JSON.parse(JSON.stringify(this.data)), etag: this.etag };
  }

  async setJSON(key, value, options = {}) {
    this.writes.push({ key, options, value: JSON.parse(JSON.stringify(value)) });
    if (this.conflictOnce && options.onlyIfMatch) {
      this.conflictOnce = false;
      this.data.links.push(link("cloud-side", "c1", { updatedAt: 900 }));
      this.etag = '"2"';
      return { modified: false };
    }
    if (options.onlyIfNew && this.data) return { modified: false };
    if (options.onlyIfMatch && (!this.data || this.etag !== options.onlyIfMatch)) {
      return { modified: false };
    }
    const nextNumber = this.etag ? Number(this.etag.replaceAll('"', "")) + 1 : 1;
    this.data = JSON.parse(JSON.stringify(value));
    this.etag = `"${nextNumber}"`;
    return { modified: true, etag: this.etag };
  }

  async delete() {
    this.data = null;
    this.etag = null;
  }
}

describe("sync envelope validation", () => {
  test("rejects bad schema, unsafe URLs, duplicate ids, and invalid settings", () => {
    expect(() => sanitizeSyncEnvelope({ schema: 2 })).toThrow(SyncValidationError);
    expect(() =>
      envelope({
        categories: [category("c1")],
        links: [link("l1", "c1", { url: "javascript:alert(1)" })],
      }),
    ).toThrow("http or https");
    expect(() =>
      envelope({
        categories: [category("c1"), category("c1")],
      }),
    ).toThrow("Duplicate category id");
    expect(() =>
      envelope({
        settings: { theme: "neon" },
        settingTimes: { theme: 10 },
      }),
    ).toThrow("Setting theme is invalid");
  });

  test("normalizes canonical key order, ids, urls, and optional fields", () => {
    const result = sanitizeSyncEnvelope({
      schema: 1,
      settings: { launchMode: "new", theme: "mint", unknown: true },
      settingTimes: { theme: 12, launchMode: 14, unknown: 99 },
      categories: [
        { id: "b", name: " Second ", key: "s!", updatedAt: 2 },
        { id: "a", name: "First", updatedAt: 1 },
      ],
      links: [
        { id: "2", name: "Two", url: "https://example.com", categoryId: "a", favorite: "3" },
        { id: "1", name: "One", url: "https://example.com/1", categoryId: "b", key: "x!" },
      ],
    });
    expect(result.categories.map((item) => item.id)).toEqual(["a", "b"]);
    expect(result.categories[1]).toEqual({
      id: "b",
      name: "Second",
      key: "S",
      updatedAt: 2,
    });
    expect(result.links.map((item) => item.id)).toEqual(["1", "2"]);
    expect(result.links[1].favorite).toBe(3);
    expect(result.settings).toEqual({ theme: "moss", launchMode: "new" });
    expect(result.settingTimes).toEqual({ theme: 12, launchMode: 14 });
  });
});

describe("sync merge", () => {
  test("merges additions, edits, settings, and tombstones without resurrection", () => {
    const cloud = envelope({
      settings: { theme: "mint", launchMode: "same" },
      settingTimes: { theme: 100, launchMode: 100 },
      categories: [category("c1", "Study", 100, "S"), category("c2", "Old", 100, "O")],
      links: [
        link("l1", "c1", { name: "Old Reddit", updatedAt: 100 }),
        link("deleted", "c1", { updatedAt: 100 }),
      ],
      tombstones: { categories: { c2: 150 } },
      categoryOrder: ["c1", "c2"],
      categoryOrderUpdatedAt: 100,
      linkOrders: { c1: ["l1", "deleted"] },
      linkOrderUpdatedAt: { c1: 100 },
    });
    const local = envelope({
      settings: { theme: "sky", launchMode: "new" },
      settingTimes: { theme: 50, launchMode: 200 },
      categories: [category("c1", "Study", 50, "S"), category("c3", "AI", 300, "A")],
      links: [
        link("l1", "c1", { name: "Reddit", url: "https://reddit.com", updatedAt: 150 }),
        link("l2", "c3", { name: "Gemini", updatedAt: 300 }),
        link("orphan", "missing", { updatedAt: 400 }),
      ],
      tombstones: { links: { deleted: 250 } },
      categoryOrder: ["c3", "c1"],
      categoryOrderUpdatedAt: 300,
      linkOrders: { c1: ["l1"], c3: ["l2"] },
      linkOrderUpdatedAt: { c1: 150, c3: 300 },
    });

    const merged = mergeSyncEnvelopes(cloud, local);
    expect(merged.settings).toEqual({ theme: "moss", launchMode: "new" });
    expect(merged.settingTimes).toEqual({ theme: 100, launchMode: 200 });
    expect(merged.categories.map((item) => item.id)).toEqual(["c1", "c3"]);
    expect(merged.categoryOrder).toEqual(["c3", "c1"]);
    expect(merged.tombstones.categories).toEqual({ c2: 150 });
    expect(merged.links.map((item) => item.id)).toEqual(["l1", "l2"]);
    expect(merged.links[0]).toMatchObject({ name: "Reddit", url: "https://reddit.com/" });
    expect(merged.tombstones.links).toEqual({ deleted: 250 });
    expect(merged.tombstones.links.orphan).toBeUndefined();
    expect(merged.linkOrders.c1).toEqual(["l1"]);
    expect(merged.linkOrders.c3).toEqual(["l2"]);

    const stale = envelope({
      links: [link("deleted", "c1", { updatedAt: 120 })],
    });
    expect(mergeSyncEnvelopes(merged, stale).links.some((item) => item.id === "deleted")).toBe(
      false,
    );

    const recreated = envelope({
      links: [link("deleted", "c1", { name: "Returned", updatedAt: 300 })],
    });
    const recreatedMerge = mergeSyncEnvelopes(merged, recreated);
    expect(recreatedMerge.tombstones.links.deleted).toBeUndefined();
    expect(recreatedMerge.links.find((item) => item.id === "deleted")?.name).toBe("Returned");
  });

  test("resolves duplicate favorites deterministically and stays idempotent", () => {
    const older = envelope({
      categories: [category("c1", "Study", 10)],
      links: [
        link("a", "c1", { favorite: 2, updatedAt: 100 }),
        link("b", "c1", { favorite: 2, updatedAt: 200 }),
      ],
    });
    const merged = mergeSyncEnvelopes(older, emptySyncEnvelope());
    const favoriteLinks = merged.links.filter((item) => item.favorite === 2);
    expect(favoriteLinks.map((item) => item.id)).toEqual(["b"]);
    expect(merged.links.find((item) => item.id === "a").favorite).toBeUndefined();
    expect(merged.links.find((item) => item.id === "a").updatedAt).toBe(201);
    expect(syncEnvelopesEqual(mergeSyncEnvelopes(merged, merged), merged)).toBe(true);
    expect(syncEnvelopesEqual(mergeSyncEnvelopes(merged, older), merged)).toBe(true);
  });

  test("merge is commutative, associative, and leaves empty envelopes alone", () => {
    const a = envelope({
      settings: { theme: "mint" },
      settingTimes: { theme: 30 },
      categories: [category("c1", "One", 10), category("c2", "Two", 20)],
      links: [link("l1", "c1", { updatedAt: 10 })],
      categoryOrder: ["c1", "c2"],
      categoryOrderUpdatedAt: 20,
      linkOrders: { c1: ["l1"], c2: [] },
      linkOrderUpdatedAt: { c1: 10, c2: 20 },
    });
    const b = envelope({
      settings: { theme: "sky", launchMode: "new" },
      settingTimes: { theme: 20, launchMode: 40 },
      categories: [category("c2", "Two B", 50), category("c3", "Three", 30)],
      links: [link("l2", "c2", { updatedAt: 50 }), link("l3", "c3", { updatedAt: 30 })],
      tombstones: { links: { l1: 5 } },
      categoryOrder: ["c3", "c2", "c1"],
      categoryOrderUpdatedAt: 50,
      linkOrders: { c1: ["l1"], c2: ["l2"], c3: ["l3"] },
      linkOrderUpdatedAt: { c1: 10, c2: 50, c3: 30 },
    });
    const c = envelope({
      settings: { amoled: true },
      settingTimes: { amoled: 60 },
      categories: [category("c1", "One C", 70)],
      links: [link("l1", "c1", { name: "One", updatedAt: 70 })],
      tombstones: { categories: { c2: 80 } },
      categoryOrder: ["c1"],
      categoryOrderUpdatedAt: 70,
      linkOrders: { c1: ["l1"] },
      linkOrderUpdatedAt: { c1: 70 },
    });

    expect(syncEnvelopesEqual(mergeSyncEnvelopes(a, b), mergeSyncEnvelopes(b, a))).toBe(true);
    expect(
      syncEnvelopesEqual(
        mergeSyncEnvelopes(mergeSyncEnvelopes(a, b), c),
        mergeSyncEnvelopes(a, mergeSyncEnvelopes(b, c)),
      ),
    ).toBe(true);
    expect(syncEnvelopesEqual(mergeSyncEnvelopes(a, emptySyncEnvelope()), a)).toBe(true);
  });
});

describe("syncEnvelopeToStore", () => {
  test("creates with onlyIfNew, skips unchanged writes, and retries conditional conflicts", async () => {
    const store = new FakeStore();
    const first = envelope({
      categories: [category("c1", "Study", 10)],
      links: [link("l1", "c1", { updatedAt: 10 })],
      linkOrders: { c1: ["l1"] },
    });
    const created = await syncEnvelopeToStore(store, "users/u.json", first);
    expect(created.changed).toBe(true);
    expect(store.writes[0].options).toEqual({ onlyIfNew: true });
    expect(created.envelope.categories).toHaveLength(1);

    const unchanged = await syncEnvelopeToStore(store, "users/u.json", first);
    expect(unchanged.changed).toBe(false);
    expect(store.writes).toHaveLength(1);

    store.conflictOnce = true;
    const localUpdate = envelope({
      categories: [category("c1", "Study", 10)],
      links: [
        link("l1", "c1", { updatedAt: 10 }),
        link("l2", "c1", { updatedAt: 500 }),
      ],
      linkOrders: { c1: ["l1", "l2"] },
      linkOrderUpdatedAt: { c1: 500 },
    });
    const retried = await syncEnvelopeToStore(store, "users/u.json", localUpdate);
    expect(retried.changed).toBe(true);
    expect(retried.envelope.links.map((item) => item.id)).toEqual(["cloud-side", "l1", "l2"]);
    expect(store.writes).toHaveLength(3);
    expect(store.writes[1].options).toEqual({ onlyIfMatch: '"1"' });
    expect(store.writes[2].options).toEqual({ onlyIfMatch: '"2"' });
  });

  test("throws after repeated conditional write failures", async () => {
    const store = new FakeStore(envelope({ categories: [category("c1")] }));
    store.setJSON = async () => ({ modified: false });
    await expect(
      syncEnvelopeToStore(store, "users/u.json", envelope({ categories: [category("c2")] }), 3),
    ).rejects.toThrow("concurrent updates");
  });
});

describe("sync Netlify Function handler", () => {
  function makeHandler(overrides = {}) {
    const store = new FakeStore();
    const handler = createSyncHandler({
      verifyRequestOrigin: () => {},
      getUser: async () => ({ id: "user_123", email: "paul@example.com" }),
      getStore: () => store,
      ...overrides,
    });
    return { handler, store };
  }

  test("rejects cross-origin and unauthenticated requests", async () => {
    const deniedOrigin = createSyncHandler({
      verifyRequestOrigin: () => {
        throw new Error("origin");
      },
      getUser: async () => ({ id: "user_123" }),
      getStore: () => new FakeStore(),
    });
    expect(
      (await deniedOrigin(new Request("https://nuwii.test/api/sync", { method: "POST" }))).status,
    ).toBe(403);

    const { handler } = makeHandler({ getUser: async () => null });
    expect(
      (await handler(new Request("https://nuwii.test/api/sync", { method: "POST" }))).status,
    ).toBe(401);

    const { handler: badId } = makeHandler({ getUser: async () => ({ id: "../escape" }) });
    expect(
      (await badId(new Request("https://nuwii.test/api/sync", { method: "POST" }))).status,
    ).toBe(401);
  });

  test("validates JSON, schema, size, and methods", async () => {
    const { handler } = makeHandler();
    expect(
      (await handler(new Request("https://nuwii.test/api/sync", { method: "POST", body: "{" })))
        .status,
    ).toBe(400);
    expect(
      (
        await handler(
          new Request("https://nuwii.test/api/sync", {
            method: "POST",
            body: JSON.stringify({ envelope: { schema: 1, links: [{ url: "javascript:1" }] } }),
          }),
        )
      ).status,
    ).toBe(400);
    const huge = JSON.stringify({
      envelope: emptySyncEnvelope(),
      padding: "x".repeat(300 * 1024),
    });
    expect(
      (
        await handler(
          new Request("https://nuwii.test/api/sync", { method: "POST", body: huge }),
        )
      ).status,
    ).toBe(413);
    expect(
      (await handler(new Request("https://nuwii.test/api/sync", { method: "GET" }))).status,
    ).toBe(405);
  });

  test("merges under the authenticated user key and deletes only that key", async () => {
    const { handler, store } = makeHandler();
    const payload = envelope({
      categories: [category("c1", "Study", 10)],
      links: [link("l1", "c1", { updatedAt: 10 })],
      linkOrders: { c1: ["l1"] },
    });
    const response = await handler(
      new Request("https://nuwii.test/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ envelope: payload }),
      }),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.changed).toBe(true);
    expect(body.envelope.categories[0].name).toBe("Study");
    expect(store.writes[0].key).toBe("users/user_123.json");

    const deleted = await handler(
      new Request("https://nuwii.test/api/sync", { method: "DELETE" }),
    );
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ deleted: true });
    expect(store.data).toBeNull();
  });
});
