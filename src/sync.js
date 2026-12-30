// Pure sync envelope helpers shared by the browser client and Netlify Function.

export const SYNC_SCHEMA_VERSION = 1;
export const SYNCED_SETTING_KEYS = [
  "theme",
  "amoled",
  "showFavorites",
  "keyboardDriven",
  "launchMode",
];
export const SYNC_THEMES = ["moss", "pond", "belly", "spawn", "mist"];
const THEME_ALIASES = {
  coral: "spawn",
  marigold: "belly",
  mint: "moss",
  sky: "pond",
  lavender: "belly",
  rose: "mist",
};
export function normalizeTheme(value) {
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase();
  if (SYNC_THEMES.includes(key)) return key;
  return THEME_ALIASES[key] ?? null;
}
export const MAX_SYNC_PAYLOAD_BYTES = 256 * 1024;

const MAX_CATEGORIES = 200;
const MAX_LINKS = 2000;
const MAX_TOMBSTONES = 5000;
const MAX_ORDER_ENTRIES = 5000;
const MAX_ID_LENGTH = 128;
const MAX_NAME_LENGTH = 200;
const MAX_URL_LENGTH = 4096;

export class SyncValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "SyncValidationError";
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function compareIds(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function requirePlainObject(value, label) {
  if (!isPlainObject(value)) {
    throw new SyncValidationError(`${label} must be an object.`);
  }
  return value;
}

function normalizeTimestamp(value, label) {
  if (value === undefined || value === null) return 0;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new SyncValidationError(`${label} must be a non-negative number.`);
  }
  if (value > Number.MAX_SAFE_INTEGER) {
    throw new SyncValidationError(`${label} is too large.`);
  }
  return value;
}

function normalizeId(value, label) {
  if (typeof value !== "string") {
    throw new SyncValidationError(`${label} must be a string.`);
  }
  const id = value.trim();
  if (!id || id.length > MAX_ID_LENGTH || id.startsWith("/")) {
    throw new SyncValidationError(`${label} is invalid.`);
  }
  return id;
}

function normalizeText(value, label, maxLength) {
  if (typeof value !== "string") {
    throw new SyncValidationError(`${label} must be a string.`);
  }
  const text = value.trim();
  if (!text || text.length > maxLength) {
    throw new SyncValidationError(`${label} is invalid.`);
  }
  return text;
}

function normalizeKey(value, label) {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") {
    throw new SyncValidationError(`${label} must be a string.`);
  }
  return value.toUpperCase().replace(/[^A-Z]/g, "").charAt(0) || "";
}

function normalizeUrl(value) {
  if (typeof value !== "string" || value.length > MAX_URL_LENGTH) {
    throw new SyncValidationError("Bookmark URL is invalid.");
  }
  let parsed;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new SyncValidationError("Bookmark URL is invalid.");
  }
  if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname) {
    throw new SyncValidationError("Bookmark URL must use http or https.");
  }
  return parsed.href;
}

function normalizeSettingValue(key, value) {
  if (key === "theme") {
    const theme = normalizeTheme(value);
    if (theme) return theme;
  }
  if (["amoled", "showFavorites", "keyboardDriven"].includes(key) && typeof value === "boolean") {
    return value;
  }
  if (key === "launchMode" && (value === "same" || value === "new")) return value;
  throw new SyncValidationError(`Setting ${key} is invalid.`);
}

function normalizeCategory(raw) {
  const item = requirePlainObject(raw, "Category");
  return {
    id: normalizeId(item.id, "Category id"),
    name: normalizeText(item.name, "Category name", MAX_NAME_LENGTH),
    key: normalizeKey(item.key, "Category key"),
    updatedAt: normalizeTimestamp(item.updatedAt, "Category updatedAt"),
  };
}

function normalizeLink(raw) {
  const item = requirePlainObject(raw, "Link");
  let favorite;
  if (item.favorite !== undefined && item.favorite !== null) {
    favorite = Number(item.favorite);
    if (!Number.isInteger(favorite) || favorite < 0 || favorite > 9) {
      throw new SyncValidationError("Link favorite must be an integer from 0 to 9.");
    }
  }
  return {
    id: normalizeId(item.id, "Link id"),
    name: normalizeText(item.name, "Link name", MAX_NAME_LENGTH),
    url: normalizeUrl(item.url),
    categoryId: normalizeId(item.categoryId, "Link categoryId"),
    key: normalizeKey(item.key, "Link key"),
    ...(favorite !== undefined ? { favorite } : {}),
    updatedAt: normalizeTimestamp(item.updatedAt, "Link updatedAt"),
  };
}

function normalizeTombstones(raw, label) {
  const source = raw === undefined || raw === null ? {} : requirePlainObject(raw, label);
  const entries = Object.entries(source);
  if (entries.length > MAX_TOMBSTONES) {
    throw new SyncValidationError(`${label} has too many entries.`);
  }
  const normalized = entries
    .map(([id, timestamp]) => [
      normalizeId(id, `${label} id`),
      normalizeTimestamp(timestamp, `${label} timestamp`),
    ])
    .sort(([a], [b]) => compareIds(a, b));
  return Object.fromEntries(normalized);
}

function normalizeIdArray(raw, label, maxLength) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new SyncValidationError(`${label} must be an array.`);
  if (raw.length > maxLength) throw new SyncValidationError(`${label} has too many entries.`);
  const seen = new Set();
  const result = [];
  for (const value of raw) {
    const id = normalizeId(value, `${label} id`);
    if (seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

function normalizeMapObject(raw, label) {
  if (raw === undefined || raw === null) return {};
  const source = requirePlainObject(raw, label);
  const entries = Object.entries(source);
  if (entries.length > MAX_ORDER_ENTRIES) {
    throw new SyncValidationError(`${label} has too many entries.`);
  }
  return Object.fromEntries(entries);
}

export function emptySyncEnvelope() {
  return {
    schema: SYNC_SCHEMA_VERSION,
    settings: {},
    settingTimes: {},
    categories: [],
    links: [],
    tombstones: { categories: {}, links: {} },
    categoryOrder: [],
    categoryOrderUpdatedAt: 0,
    linkOrders: {},
    linkOrderUpdatedAt: {},
  };
}

export function sanitizeSyncEnvelope(raw) {
  const source = requirePlainObject(raw, "Sync envelope");
  if (source.schema !== SYNC_SCHEMA_VERSION) {
    throw new SyncValidationError("Unsupported sync schema.");
  }

  const rawCategories = source.categories ?? [];
  const rawLinks = source.links ?? [];
  if (!Array.isArray(rawCategories) || !Array.isArray(rawLinks)) {
    throw new SyncValidationError("Categories and links must be arrays.");
  }
  if (rawCategories.length > MAX_CATEGORIES) {
    throw new SyncValidationError("Too many categories.");
  }
  if (rawLinks.length > MAX_LINKS) {
    throw new SyncValidationError("Too many links.");
  }

  const categories = rawCategories.map(normalizeCategory).sort((a, b) => compareIds(a.id, b.id));
  const links = rawLinks.map(normalizeLink).sort((a, b) => compareIds(a.id, b.id));
  if (new Set(categories.map((item) => item.id)).size !== categories.length) {
    throw new SyncValidationError("Duplicate category id.");
  }
  if (new Set(links.map((item) => item.id)).size !== links.length) {
    throw new SyncValidationError("Duplicate link id.");
  }

  const tombstonesRaw = source.tombstones === undefined ? {} : requirePlainObject(source.tombstones, "Tombstones");
  const tombstones = {
    categories: normalizeTombstones(tombstonesRaw.categories, "Category tombstones"),
    links: normalizeTombstones(tombstonesRaw.links, "Link tombstones"),
  };
  if (
    Object.keys(tombstones.categories).length + Object.keys(tombstones.links).length >
    MAX_TOMBSTONES
  ) {
    throw new SyncValidationError("Too many tombstones.");
  }

  const rawSettings = source.settings === undefined ? {} : requirePlainObject(source.settings, "Settings");
  const rawSettingTimes =
    source.settingTimes === undefined ? {} : requirePlainObject(source.settingTimes, "Setting times");
  const settings = {};
  const settingTimes = {};
  for (const key of SYNCED_SETTING_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(rawSettings, key)) continue;
    settings[key] = normalizeSettingValue(key, rawSettings[key]);
    settingTimes[key] = normalizeTimestamp(rawSettingTimes[key], `Setting time ${key}`);
  }

  const linkOrdersRaw = normalizeMapObject(source.linkOrders, "Link orders");
  const linkOrderTimesRaw = normalizeMapObject(source.linkOrderUpdatedAt, "Link order times");
  const linkOrderKeys = [...new Set([...Object.keys(linkOrdersRaw), ...Object.keys(linkOrderTimesRaw)])]
    .map((id) => normalizeId(id, "Link order category id"))
    .sort();
  const linkOrders = {};
  const linkOrderUpdatedAt = {};
  for (const categoryId of linkOrderKeys) {
    linkOrders[categoryId] = normalizeIdArray(
      linkOrdersRaw[categoryId],
      `Link order ${categoryId}`,
      MAX_LINKS,
    );
    linkOrderUpdatedAt[categoryId] = normalizeTimestamp(
      linkOrderTimesRaw[categoryId],
      `Link order time ${categoryId}`,
    );
  }

  return {
    schema: SYNC_SCHEMA_VERSION,
    settings,
    settingTimes,
    categories,
    links,
    tombstones,
    categoryOrder: normalizeIdArray(source.categoryOrder, "Category order", MAX_CATEGORIES),
    categoryOrderUpdatedAt: normalizeTimestamp(
      source.categoryOrderUpdatedAt,
      "Category order time",
    ),
    linkOrders,
    linkOrderUpdatedAt,
  };
}

function compareRecord(a, b) {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? 1 : -1;
  const aJson = JSON.stringify(a);
  const bJson = JSON.stringify(b);
  if (aJson === bJson) return 0;
  return aJson > bJson ? 1 : -1;
}

function pickNewerRecord(a, b) {
  if (!a) return b;
  if (!b) return a;
  return compareRecord(a, b) >= 0 ? a : b;
}

function pickLatestOrder(orderA, timeA, orderB, timeB) {
  if (timeA !== timeB) {
    return timeA > timeB
      ? { order: orderA, updatedAt: timeA }
      : { order: orderB, updatedAt: timeB };
  }
  const aJson = JSON.stringify(orderA);
  const bJson = JSON.stringify(orderB);
  if (aJson === bJson) return { order: orderA, updatedAt: timeA };
  return aJson > bJson
    ? { order: orderA, updatedAt: timeA }
    : { order: orderB, updatedAt: timeB };
}

function mergeRecords(a, b, collection) {
  const alive = new Map();
  const tombstones = {};
  const aAlive = new Map((a[collection] || []).map((item) => [item.id, item]));
  const bAlive = new Map((b[collection] || []).map((item) => [item.id, item]));
  const aTomb = a.tombstones[collection] || {};
  const bTomb = b.tombstones[collection] || {};
  const ids = new Set([
    ...aAlive.keys(),
    ...bAlive.keys(),
    ...Object.keys(aTomb),
    ...Object.keys(bTomb),
  ]);

  for (const id of [...ids].sort()) {
    const candidate = pickNewerRecord(aAlive.get(id), bAlive.get(id));
    const hasTombstone =
      Object.prototype.hasOwnProperty.call(aTomb, id) || Object.prototype.hasOwnProperty.call(bTomb, id);
    const tombstoneTime = Math.max(aTomb[id] ?? 0, bTomb[id] ?? 0);
    if (candidate && (!hasTombstone || candidate.updatedAt >= tombstoneTime)) {
      alive.set(id, candidate);
    } else if (hasTombstone) {
      tombstones[id] = tombstoneTime;
    }
  }
  return { alive, tombstones };
}

function mergeOrder(preferred, ids, updatedAtFor) {
  const available = new Set(ids);
  const seen = new Set();
  const merged = [];
  for (const id of preferred) {
    if (!available.has(id) || seen.has(id)) continue;
    seen.add(id);
    merged.push(id);
  }
  const missing = ids
    .filter((id) => !seen.has(id))
    .sort((left, right) => {
      const timeDiff = updatedAtFor(left) - updatedAtFor(right);
      return timeDiff || compareIds(left, right);
    });
  merged.push(...missing);
  return merged;
}

function mergeSettings(a, b) {
  const settings = {};
  const settingTimes = {};
  for (const key of SYNCED_SETTING_KEYS) {
    const hasA = Object.prototype.hasOwnProperty.call(a.settings, key);
    const hasB = Object.prototype.hasOwnProperty.call(b.settings, key);
    if (!hasA && !hasB) continue;
    let value;
    let time;
    if (hasA && hasB) {
      const timeA = a.settingTimes[key] ?? 0;
      const timeB = b.settingTimes[key] ?? 0;
      if (timeA !== timeB) {
        const pickA = timeA > timeB;
        value = pickA ? a.settings[key] : b.settings[key];
        time = pickA ? timeA : timeB;
      } else {
        const aJson = JSON.stringify(a.settings[key]);
        const bJson = JSON.stringify(b.settings[key]);
        value = aJson >= bJson ? a.settings[key] : b.settings[key];
        time = timeA;
      }
    } else {
      const pickA = hasA;
      value = pickA ? a.settings[key] : b.settings[key];
      time = pickA ? a.settingTimes[key] ?? 0 : b.settingTimes[key] ?? 0;
    }
    settings[key] = value;
    settingTimes[key] = time;
  }
  return { settings, settingTimes };
}

function enforceUniqueFavorites(links) {
  const byFavorite = new Map();
  for (const link of links) {
    if (link.favorite === undefined) continue;
    if (!byFavorite.has(link.favorite)) byFavorite.set(link.favorite, []);
    byFavorite.get(link.favorite).push(link);
  }
  const replacements = new Map();
  for (const group of byFavorite.values()) {
    if (group.length < 2) continue;
    const ordered = [...group].sort((left, right) => {
      if (left.updatedAt !== right.updatedAt) return right.updatedAt - left.updatedAt;
      return compareIds(left.id, right.id);
    });
    const winner = ordered[0];
    for (const loser of ordered.slice(1)) {
      const copy = { ...loser };
      delete copy.favorite;
      copy.updatedAt = Math.max(loser.updatedAt, winner.updatedAt) + 1;
      replacements.set(loser.id, copy);
    }
  }
  if (replacements.size === 0) return links;
  return links.map((link) => replacements.get(link.id) ?? link);
}

export function mergeSyncEnvelopes(a, b) {
  const left = sanitizeSyncEnvelope(a);
  const right = sanitizeSyncEnvelope(b);
  const mergedSettings = mergeSettings(left, right);
  const categories = mergeRecords(left, right, "categories");
  const links = mergeRecords(left, right, "links");

  const aliveCategoryIds = [...categories.alive.keys()].sort();
  const categoryOrderChoice = pickLatestOrder(
    left.categoryOrder,
    left.categoryOrderUpdatedAt,
    right.categoryOrder,
    right.categoryOrderUpdatedAt,
  );
  const categoryOrder = mergeOrder(
    categoryOrderChoice.order,
    aliveCategoryIds,
    (id) => categories.alive.get(id).updatedAt,
  );

  const aliveLinks = [...links.alive.values()]
    .filter((link) => categories.alive.has(link.categoryId))
    .sort((leftLink, rightLink) => compareIds(leftLink.id, rightLink.id));
  const uniqueLinks = enforceUniqueFavorites(aliveLinks);

  const linkOrders = {};
  const linkOrderUpdatedAt = {};
  for (const categoryId of aliveCategoryIds) {
    const leftOrder = left.linkOrders[categoryId] ?? [];
    const rightOrder = right.linkOrders[categoryId] ?? [];
    const choice = pickLatestOrder(
      leftOrder,
      left.linkOrderUpdatedAt[categoryId] ?? 0,
      rightOrder,
      right.linkOrderUpdatedAt[categoryId] ?? 0,
    );
    const categoryLinks = uniqueLinks
      .filter((link) => link.categoryId === categoryId)
      .map((link) => link.id);
    const byId = new Map(uniqueLinks.map((link) => [link.id, link]));
    linkOrders[categoryId] = mergeOrder(
      choice.order,
      categoryLinks,
      (id) => byId.get(id)?.updatedAt ?? 0,
    );
    linkOrderUpdatedAt[categoryId] = choice.updatedAt;
  }

  return {
    schema: SYNC_SCHEMA_VERSION,
    settings: mergedSettings.settings,
    settingTimes: mergedSettings.settingTimes,
    categories: aliveCategoryIds.map((id) => categories.alive.get(id)),
    links: uniqueLinks,
    tombstones: { categories: categories.tombstones, links: links.tombstones },
    categoryOrder,
    categoryOrderUpdatedAt: categoryOrderChoice.updatedAt,
    linkOrders,
    linkOrderUpdatedAt,
  };
}

export function syncEnvelopesEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

export async function syncEnvelopeToStore(store, key, incoming, maxAttempts = 5) {
  const candidate = sanitizeSyncEnvelope(incoming);
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const existing = await store.getWithMetadata(key, { consistency: "strong", type: "json" });
    const cloud = existing ? sanitizeSyncEnvelope(existing.data) : emptySyncEnvelope();
    const merged = mergeSyncEnvelopes(cloud, candidate);
    const changed = !existing || !syncEnvelopesEqual(merged, cloud);
    if (!changed) {
      return { envelope: merged, etag: existing.etag ?? null, changed: false };
    }
    const result = await store.setJSON(
      key,
      merged,
      existing ? { onlyIfMatch: existing.etag } : { onlyIfNew: true },
    );
    if (result.modified) {
      return { envelope: merged, etag: result.etag ?? null, changed: true };
    }
  }
  throw new Error("Could not save after concurrent updates.");
}
