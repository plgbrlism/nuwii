import "@fontsource-variable/bricolage-grotesque";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource/ibm-plex-mono/600.css";

import { KeyboardEngine } from "./keyboard.js";
import {
  bentoBands,
  bentoBandsExpanded,
  expandedSpan,
  flattenBands,
  GRID_GAP,
  gridColumnsFor,
  MIN_TILE_WIDTH,
  phoneBands,
  phoneBandsExpanded,
} from "./bento.js";
import { clear, h, icon, qs } from "./ui.js";
import { SyncController } from "./sync-client.js";
import {
  sanitizeSyncEnvelope,
  SYNC_THEMES,
  SYNCED_SETTING_KEYS,
} from "./sync.js";

const THEMES = SYNC_THEMES;
const SPOT_INKS = ["coral", "marigold", "mint", "sky", "lavender"];
const SEARCH_ENGINES = {
  g: { name: "Google", bang: ":g", url: "https://www.google.com/search?q=" },
  d: { name: "DuckDuckGo", bang: ":d", url: "https://duckduckgo.com/?q=" },
  ddg: { name: "DuckDuckGo", bang: ":ddg", url: "https://duckduckgo.com/?q=" },
  y: { name: "YouTube", bang: ":y", url: "https://www.youtube.com/results?search_query=" },
  yt: { name: "YouTube", bang: ":yt", url: "https://www.youtube.com/results?search_query=" },
  r: { name: "Reddit", bang: ":r", url: "https://www.reddit.com/search/?q=" },
  gh: { name: "GitHub", bang: ":gh", url: "https://github.com/search?q=" },
  w: { name: "Wikipedia", bang: ":w", url: "https://en.wikipedia.org/w/index.php?search=" },
};
const DEFAULT_ENGINE = "https://www.google.com/search?q=";
const EMPTY_GHOST_COUNT = 7;
const SYNC_STORAGE_KEY = "nuwii_sync";

const DEFAULT_SETTINGS = {
  theme: "coral",
  amoled: false,
  showFavorites: true,
  keyboardDriven: true,
  launchMode: "same",
  onboardingComplete: null,
  lastActiveCategoryId: null,
  lastEngine: DEFAULT_ENGINE,
};

let categories = [];
let links = [];
let settings = { ...DEFAULT_SETTINGS };
let currentCategoryId = null;
let isEditMode = false;
let expandedLinkId = null;
let pendingDelete = null;
let reopenCatalogOnDelete = false;
let keyboardEngine = null;
let lastBoardLayoutKey = "";
let resizeFrame = 0;
let toastTimer = 0;
let onboarding = { active: false, replay: false, step: 0 };
let syncController = null;
let syncState = {
  user: null,
  status: "local",
  error: "",
  pending: false,
  lastSyncedAt: null,
};
let syncMeta = null;
let lastDataSnapshot = null;
let lastSettingsSnapshot = null;

const root = document.documentElement;
const onboardingEl = qs("#onboarding");
const appShell = qs("#app-shell");
const boardEl = qs("#board");
const categoryDialog = qs("#category-dialog");
const settingsDialog = qs("#settings-dialog");
const configDialog = qs("#config-dialog");
const syncDialog = qs("#sync-dialog");
const helpDialog = qs("#help-dialog");
const linkDialog = qs("#link-dialog");
const deleteDialog = qs("#delete-dialog");

// === DATA ===
function generateId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function normalizeKey(value, takenKeys = new Set()) {
  const clean = String(value || "").toUpperCase().replace(/[^A-Z]/g, "");
  for (const char of clean) {
    if (!takenKeys.has(char)) return char;
  }
  for (let code = 65; code <= 90; code += 1) {
    const char = String.fromCharCode(code);
    if (!takenKeys.has(char)) return char;
  }
  return "X";
}

function ensureKeys() {
  const categoryKeys = new Set();
  for (const category of categories) {
    const key = String(category.key || "").toUpperCase();
    if (key && !categoryKeys.has(key)) {
      category.key = key;
      categoryKeys.add(key);
    } else {
      category.key = normalizeKey(category.name, categoryKeys);
      categoryKeys.add(category.key);
    }
  }
  for (const category of categories) {
    const linkKeys = new Set();
    for (const link of links.filter((item) => item.categoryId === category.id)) {
      const key = String(link.key || "").toUpperCase();
      if (key && !linkKeys.has(key)) {
        link.key = key;
        linkKeys.add(key);
      } else {
        link.key = normalizeKey(link.name, linkKeys);
        linkKeys.add(link.key);
      }
    }
  }
}

function readMigratedKey(primary, legacy) {
  const value = localStorage.getItem(primary);
  if (value !== null) return value;
  const old = localStorage.getItem(legacy);
  if (old !== null) {
    localStorage.setItem(primary, old);
    localStorage.removeItem(legacy);
  }
  return old;
}

function sanitizeSettings(raw = {}) {
  const merged = { ...DEFAULT_SETTINGS };
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (raw[key] !== undefined) merged[key] = raw[key];
  }
  merged.theme = THEMES.includes(merged.theme) ? merged.theme : DEFAULT_SETTINGS.theme;
  merged.amoled = merged.amoled === true;
  merged.showFavorites = merged.showFavorites !== false;
  merged.keyboardDriven = merged.keyboardDriven !== false;
  merged.launchMode = merged.launchMode === "new" ? "new" : "same";
  if (![true, false, null].includes(merged.onboardingComplete)) {
    merged.onboardingComplete = null;
  }
  merged.lastActiveCategoryId =
    typeof merged.lastActiveCategoryId === "string" ? merged.lastActiveCategoryId : null;
  merged.lastEngine = typeof merged.lastEngine === "string" ? merged.lastEngine : DEFAULT_ENGINE;
  return merged;
}

function saveSettings() {
  settings.lastActiveCategoryId = currentCategoryId;
  const current = captureSyncedSettings();
  let changed = false;
  let timestamp = null;
  for (const key of SYNCED_SETTING_KEYS) {
    if (!lastSettingsSnapshot || lastSettingsSnapshot[key] !== current[key]) {
      if (timestamp === null) timestamp = nextSyncTimestamp();
      if (syncMeta) syncMeta.settingTimes[key] = timestamp;
      changed = true;
    }
  }
  localStorage.setItem("nuwii_settings", JSON.stringify(settings));
  lastSettingsSnapshot = current;
  if (changed && syncMeta) {
    persistSyncMeta();
    markSyncDirty();
  }
}

function loadSettings() {
  const saved = readMigratedKey("nuwii_settings", "nodezero_settings");
  let parsed = null;
  if (saved) {
    try {
      parsed = JSON.parse(saved);
    } catch (error) {
      console.error("Error loading settings:", error);
    }
  }
  if (parsed && typeof parsed === "object") {
    const migrated = { ...parsed };
    if (migrated.showFavorites === undefined && migrated.visibleWidgets) {
      migrated.showFavorites = migrated.visibleWidgets.favorites === true;
    }
    settings = sanitizeSettings({ ...settings, ...migrated });
  } else {
    settings = sanitizeSettings(settings);
  }
  return saved !== null;
}

function applySettings() {
  root.dataset.theme = settings.theme;
  root.dataset.amoled = settings.amoled ? "true" : "false";
  root.dataset.kb = settings.keyboardDriven ? "on" : "off";
  const meta = qs('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", settings.amoled ? "#0b0b0c" : "#fff9ec");
}

function patchSettings(patch, options = {}) {
  settings = sanitizeSettings({ ...settings, ...patch });
  saveSettings();
  applySettings();
  if (options.favorites) renderFavorites();
  if (options.launch) {
    renderFavorites();
    renderBoard();
  }
}

function saveData() {
  const previous = lastDataSnapshot;
  const current = captureDataSnapshot();
  let changed = false;
  let timestamp = null;
  const stamp = () => {
    if (timestamp === null) timestamp = nextSyncTimestamp();
    return timestamp;
  };

  for (const [id, signature] of current.categorySigs) {
    if (!previous || previous.categorySigs.get(id) !== signature) {
      syncMeta.categoryTimes[id] = stamp();
      delete syncMeta.tombstones.categories[id];
      changed = true;
    }
  }
  if (previous) {
    for (const id of previous.categorySigs.keys()) {
      if (current.categorySigs.has(id)) continue;
      syncMeta.tombstones.categories[id] = stamp();
      delete syncMeta.categoryTimes[id];
      delete syncMeta.linkOrderUpdatedAt[id];
      changed = true;
    }
  }

  for (const [id, signature] of current.linkSigs) {
    if (!previous || previous.linkSigs.get(id) !== signature) {
      syncMeta.linkTimes[id] = stamp();
      delete syncMeta.tombstones.links[id];
      changed = true;
    }
  }
  if (previous) {
    for (const id of previous.linkSigs.keys()) {
      if (current.linkSigs.has(id)) continue;
      syncMeta.tombstones.links[id] = stamp();
      delete syncMeta.linkTimes[id];
      changed = true;
    }
  }

  if (!previous || !sameIdOrder(previous.categoryOrder, current.categoryOrder)) {
    syncMeta.categoryOrderUpdatedAt = stamp();
    changed = true;
  }
  if (previous) {
    const categoryIds = new Set([
      ...Object.keys(previous.linkOrder),
      ...Object.keys(current.linkOrder),
    ]);
    for (const categoryId of categoryIds) {
      if (!current.categorySigs.has(categoryId)) continue;
      if (
        !sameIdOrder(previous.linkOrder[categoryId] ?? [], current.linkOrder[categoryId] ?? [])
      ) {
        syncMeta.linkOrderUpdatedAt[categoryId] = stamp();
        changed = true;
      }
    }
  }

  localStorage.setItem("nuwii_categories", JSON.stringify(categories));
  localStorage.setItem("nuwii_links", JSON.stringify(links));
  lastDataSnapshot = current;
  if (changed && syncMeta) {
    persistSyncMeta();
    markSyncDirty();
  }
}

function loadData() {
  const savedCategories =
    readMigratedKey("nuwii_categories", "nodezero_categories") ??
    localStorage.getItem("categories");
  const savedLinks =
    readMigratedKey("nuwii_links", "nodezero_links") ?? localStorage.getItem("links");
  const hadData = savedCategories !== null || savedLinks !== null;

  if (savedCategories) {
    try {
      const parsed = JSON.parse(savedCategories);
      if (Array.isArray(parsed)) categories = parsed;
    } catch (error) {
      console.error("Error loading categories:", error);
    }
  }
  if (savedLinks) {
    try {
      const parsed = JSON.parse(savedLinks);
      if (Array.isArray(parsed)) links = parsed;
    } catch (error) {
      console.error("Error loading links:", error);
    }
  }

  categories = categories.filter(
    (category) => category && typeof category.id === "string" && typeof category.name === "string",
  );
  links = links.filter((link) => {
    if (
      !link ||
      typeof link.id !== "string" ||
      typeof link.name !== "string" ||
      typeof link.url !== "string" ||
      !categories.some((category) => category.id === link.categoryId)
    ) {
      return false;
    }
    try {
      normalizeUrl(link.url);
      return true;
    } catch {
      return false;
    }
  });
  ensureKeys();

  const savedActive = settings.lastActiveCategoryId;
  currentCategoryId =
    categories.find((category) => category.id === savedActive)?.id ?? categories[0]?.id ?? null;
  return hadData;
}

// === SYNC STATE ===
function createEmptySyncMeta() {
  return {
    version: 1,
    lastTimestamp: 0,
    settingTimes: {},
    categoryTimes: {},
    linkTimes: {},
    tombstones: { categories: {}, links: {} },
    categoryOrderUpdatedAt: 0,
    linkOrderUpdatedAt: {},
    lastSyncedAt: null,
  };
}

function normalizeNumberMap(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result = {};
  for (const [key, value] of Object.entries(raw)) {
    if (
      typeof key === "string" &&
      key.length > 0 &&
      typeof value === "number" &&
      Number.isFinite(value) &&
      value >= 0
    ) {
      result[key] = value;
    }
  }
  return result;
}

function normalizeSyncMeta(raw) {
  const meta = createEmptySyncMeta();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return meta;
  meta.lastTimestamp =
    typeof raw.lastTimestamp === "number" && Number.isFinite(raw.lastTimestamp) && raw.lastTimestamp >= 0
      ? raw.lastTimestamp
      : 0;
  meta.settingTimes = normalizeNumberMap(raw.settingTimes);
  meta.categoryTimes = normalizeNumberMap(raw.categoryTimes);
  meta.linkTimes = normalizeNumberMap(raw.linkTimes);
  const tombstones = raw.tombstones && typeof raw.tombstones === "object" ? raw.tombstones : {};
  meta.tombstones = {
    categories: normalizeNumberMap(tombstones.categories),
    links: normalizeNumberMap(tombstones.links),
  };
  meta.categoryOrderUpdatedAt =
    typeof raw.categoryOrderUpdatedAt === "number" &&
    Number.isFinite(raw.categoryOrderUpdatedAt) &&
    raw.categoryOrderUpdatedAt >= 0
      ? raw.categoryOrderUpdatedAt
      : 0;
  meta.linkOrderUpdatedAt = normalizeNumberMap(raw.linkOrderUpdatedAt);
  meta.lastSyncedAt =
    typeof raw.lastSyncedAt === "number" && Number.isFinite(raw.lastSyncedAt) && raw.lastSyncedAt >= 0
      ? raw.lastSyncedAt
      : null;
  return meta;
}

function persistSyncMeta() {
  if (!syncMeta) return;
  localStorage.setItem(SYNC_STORAGE_KEY, JSON.stringify(syncMeta));
}

function loadSyncMeta({ hadExisting = false } = {}) {
  const rawText = localStorage.getItem(SYNC_STORAGE_KEY);
  let parsed = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }
  }
  syncMeta = normalizeSyncMeta(parsed);
  const fallbackTime = hadExisting ? 1 : 0;
  let changed = rawText === null || !parsed;

  for (const key of SYNCED_SETTING_KEYS) {
    if (!(key in syncMeta.settingTimes)) {
      syncMeta.settingTimes[key] = fallbackTime;
      changed = true;
    }
  }
  for (const category of categories) {
    if (!(category.id in syncMeta.categoryTimes)) {
      syncMeta.categoryTimes[category.id] = fallbackTime;
      changed = true;
    }
    if (!(category.id in syncMeta.linkOrderUpdatedAt)) {
      syncMeta.linkOrderUpdatedAt[category.id] = fallbackTime;
      changed = true;
    }
  }
  for (const link of links) {
    if (!(link.id in syncMeta.linkTimes)) {
      syncMeta.linkTimes[link.id] = fallbackTime;
      changed = true;
    }
  }
  if (categories.length > 0 && syncMeta.categoryOrderUpdatedAt === 0) {
    syncMeta.categoryOrderUpdatedAt = fallbackTime;
    changed = true;
  }

  let maxTimestamp = syncMeta.lastTimestamp;
  const consider = (value) => {
    if (value > maxTimestamp) maxTimestamp = value;
  };
  Object.values(syncMeta.settingTimes).forEach(consider);
  Object.values(syncMeta.categoryTimes).forEach(consider);
  Object.values(syncMeta.linkTimes).forEach(consider);
  Object.values(syncMeta.tombstones.categories).forEach(consider);
  Object.values(syncMeta.tombstones.links).forEach(consider);
  Object.values(syncMeta.linkOrderUpdatedAt).forEach(consider);
  consider(syncMeta.categoryOrderUpdatedAt);
  if (maxTimestamp !== syncMeta.lastTimestamp) {
    syncMeta.lastTimestamp = maxTimestamp;
    changed = true;
  }
  if (changed) persistSyncMeta();
}

function captureSyncedSettings() {
  const snapshot = {};
  for (const key of SYNCED_SETTING_KEYS) snapshot[key] = settings[key];
  return snapshot;
}

function captureDataSnapshot() {
  const categorySigs = new Map(
    categories.map((category) => [
      category.id,
      JSON.stringify({ name: category.name, key: category.key ?? "" }),
    ]),
  );
  const linkSigs = new Map(
    links.map((link) => [
      link.id,
      JSON.stringify({
        name: link.name,
        url: link.url,
        categoryId: link.categoryId,
        key: link.key ?? "",
        favorite: link.favorite ?? null,
      }),
    ]),
  );
  const categoryOrder = categories.map((category) => category.id);
  const linkOrder = {};
  for (const category of categories) {
    linkOrder[category.id] = links
      .filter((link) => link.categoryId === category.id)
      .map((link) => link.id);
  }
  return { categorySigs, linkSigs, categoryOrder, linkOrder };
}

function sameIdOrder(left, right) {
  if (left.length !== right.length) return false;
  return left.every((value, index) => value === right[index]);
}

function nextSyncTimestamp() {
  const now = Date.now();
  syncMeta.lastTimestamp = Math.max(now, (syncMeta.lastTimestamp || 0) + 1);
  return syncMeta.lastTimestamp;
}

function markSyncDirty() {
  syncController?.markDirty();
}

function buildLocalEnvelope() {
  const settingValues = {};
  const settingTimes = {};
  for (const key of SYNCED_SETTING_KEYS) {
    const timestamp = syncMeta.settingTimes[key] ?? 0;
    if (timestamp > 0) {
      settingValues[key] = settings[key];
      settingTimes[key] = timestamp;
    }
  }

  const categoryIds = new Set(categories.map((category) => category.id));
  const linkIds = new Set(links.map((link) => link.id));
  const categoryTombstones = {};
  for (const [id, timestamp] of Object.entries(syncMeta.tombstones.categories)) {
    if (!categoryIds.has(id) || timestamp > (syncMeta.categoryTimes[id] ?? 0)) {
      categoryTombstones[id] = timestamp;
    }
  }
  const linkTombstones = {};
  for (const [id, timestamp] of Object.entries(syncMeta.tombstones.links)) {
    if (!linkIds.has(id) || timestamp > (syncMeta.linkTimes[id] ?? 0)) {
      linkTombstones[id] = timestamp;
    }
  }

  const linkOrders = {};
  const linkOrderUpdatedAt = {};
  for (const category of categories) {
    linkOrders[category.id] = links
      .filter((link) => link.categoryId === category.id)
      .map((link) => link.id);
    linkOrderUpdatedAt[category.id] = syncMeta.linkOrderUpdatedAt[category.id] ?? 0;
  }

  return sanitizeSyncEnvelope({
    schema: 1,
    settings: settingValues,
    settingTimes,
    categories: categories.map((category) => ({
      id: category.id,
      name: category.name,
      key: category.key ?? "",
      updatedAt: syncMeta.categoryTimes[category.id] ?? 0,
    })),
    links: links.map((link) => ({
      id: link.id,
      name: link.name,
      url: link.url,
      categoryId: link.categoryId,
      key: link.key ?? "",
      ...(link.favorite !== undefined && link.favorite !== null
        ? { favorite: Number(link.favorite) }
        : {}),
      updatedAt: syncMeta.linkTimes[link.id] ?? 0,
    })),
    tombstones: { categories: categoryTombstones, links: linkTombstones },
    categoryOrder: categories.map((category) => category.id),
    categoryOrderUpdatedAt: syncMeta.categoryOrderUpdatedAt ?? 0,
    linkOrders,
    linkOrderUpdatedAt,
  });
}

function orderedWithFallback(preferred, ids, updatedAtFor) {
  const available = new Set(ids);
  const seen = new Set();
  const result = [];
  for (const id of preferred || []) {
    if (!available.has(id) || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  const missing = ids
    .filter((id) => !seen.has(id))
    .sort((left, right) => {
      const timeDiff = updatedAtFor(left) - updatedAtFor(right);
      if (timeDiff) return timeDiff;
      return left < right ? -1 : left > right ? 1 : 0;
    });
  result.push(...missing);
  return result;
}

function maxTimestampInEnvelope(envelope) {
  let max = envelope.categoryOrderUpdatedAt;
  const consider = (value) => {
    if (typeof value === "number" && value > max) max = value;
  };
  Object.values(envelope.settingTimes).forEach(consider);
  envelope.categories.forEach((item) => consider(item.updatedAt));
  envelope.links.forEach((item) => consider(item.updatedAt));
  Object.values(envelope.tombstones.categories).forEach(consider);
  Object.values(envelope.tombstones.links).forEach(consider);
  Object.values(envelope.linkOrderUpdatedAt).forEach(consider);
  return max;
}

function applySyncedEnvelope(envelope, info = {}) {
  const normalized = sanitizeSyncEnvelope(envelope);
  const wasOnboarding = onboarding.active && !onboarding.replay;
  const categoryById = new Map(normalized.categories.map((category) => [category.id, category]));
  const orderedCategoryIds = orderedWithFallback(
    normalized.categoryOrder,
    normalized.categories.map((category) => category.id),
    (id) => categoryById.get(id)?.updatedAt ?? 0,
  );
  const nextCategories = orderedCategoryIds.map((id) => {
    const category = categoryById.get(id);
    return {
      id: category.id,
      name: category.name,
      key: category.key || undefined,
    };
  });

  const linkById = new Map(normalized.links.map((link) => [link.id, link]));
  const nextLinks = [];
  for (const category of nextCategories) {
    const categoryLinks = normalized.links.filter((link) => link.categoryId === category.id);
    const linkIdsForCategory = categoryLinks.map((link) => link.id);
    const linkTimes = new Map(categoryLinks.map((link) => [link.id, link.updatedAt]));
    const orderedLinkIds = orderedWithFallback(
      normalized.linkOrders[category.id] ?? [],
      linkIdsForCategory,
      (id) => linkTimes.get(id) ?? 0,
    );
    for (const id of orderedLinkIds) {
      const link = linkById.get(id);
      nextLinks.push({
        id: link.id,
        name: link.name,
        url: link.url,
        categoryId: link.categoryId,
        key: link.key || undefined,
        ...(link.favorite !== undefined ? { favorite: link.favorite } : {}),
      });
    }
  }

  categories = nextCategories;
  links = nextLinks;
  for (const key of SYNCED_SETTING_KEYS) {
    if (Object.prototype.hasOwnProperty.call(normalized.settings, key)) {
      settings[key] = normalized.settings[key];
    }
  }
  settings = sanitizeSettings(settings);
  const restoredOnboarding = wasOnboarding && categories.length > 0;
  if (restoredOnboarding) settings.onboardingComplete = true;

  syncMeta.settingTimes = { ...normalized.settingTimes };
  syncMeta.categoryTimes = Object.fromEntries(
    normalized.categories.map((category) => [category.id, category.updatedAt]),
  );
  syncMeta.linkTimes = Object.fromEntries(
    normalized.links.map((link) => [link.id, link.updatedAt]),
  );
  syncMeta.tombstones = {
    categories: { ...normalized.tombstones.categories },
    links: { ...normalized.tombstones.links },
  };
  syncMeta.categoryOrderUpdatedAt = normalized.categoryOrderUpdatedAt;
  syncMeta.linkOrderUpdatedAt = { ...normalized.linkOrderUpdatedAt };
  syncMeta.lastTimestamp = Math.max(syncMeta.lastTimestamp, maxTimestampInEnvelope(normalized));
  if (info.syncedAt) syncMeta.lastSyncedAt = info.syncedAt;

  const categoryKeysBefore = new Map(categories.map((category) => [category.id, category.key ?? ""]));
  const linkKeysBefore = new Map(links.map((link) => [link.id, link.key ?? ""]));
  ensureKeys();
  let keysChanged = false;
  let keyTimestamp = null;
  const keyStamp = () => {
    if (keyTimestamp === null) keyTimestamp = nextSyncTimestamp();
    return keyTimestamp;
  };
  for (const category of categories) {
    if ((category.key ?? "") !== (categoryKeysBefore.get(category.id) ?? "")) {
      syncMeta.categoryTimes[category.id] = keyStamp();
      keysChanged = true;
    }
  }
  for (const link of links) {
    if ((link.key ?? "") !== (linkKeysBefore.get(link.id) ?? "")) {
      syncMeta.linkTimes[link.id] = keyStamp();
      keysChanged = true;
    }
  }

  if (!categories.some((category) => category.id === currentCategoryId)) {
    currentCategoryId =
      categories.find((category) => category.id === settings.lastActiveCategoryId)?.id ??
      categories[0]?.id ??
      null;
  }
  if (expandedLinkId && !links.some((link) => link.id === expandedLinkId)) {
    expandedLinkId = null;
  }
  settings.lastActiveCategoryId = currentCategoryId;

  localStorage.setItem("nuwii_categories", JSON.stringify(categories));
  localStorage.setItem("nuwii_links", JSON.stringify(links));
  localStorage.setItem("nuwii_settings", JSON.stringify(settings));
  persistSyncMeta();
  lastDataSnapshot = captureDataSnapshot();
  lastSettingsSnapshot = captureSyncedSettings();

  applySettings();
  syncEngineFromSettings();
  syncSettingsControls();

  if (restoredOnboarding) {
    onboarding.active = false;
    onboarding.replay = false;
    onboardingEl.hidden = true;
    appShell.hidden = false;
    document.body.classList.remove("is-onboarding");
    renderAll();
    requestAnimationFrame(() => {
      qs("#category-open").focus({ preventScroll: true });
      showToast(
        `Restored ${formatCount(links.length)} across ${categories.length} ${
          categories.length === 1 ? "shelf" : "shelves"
        }.`,
        2400,
      );
    });
  } else {
    renderAll();
    if (!["local", "auto", "poll", "focus", "local-race"].includes(info.reason)) {
      showToast("Synced changes from another device.", 1700);
    }
  }
  if (keysChanged) markSyncDirty();
  renderSyncUi();
}

function handleSynced(info) {
  if (info?.syncedAt) {
    syncMeta.lastSyncedAt = info.syncedAt;
    persistSyncMeta();
  }
  renderSyncUi();
}

function syncStatusLabel(status = syncState.status) {
  if (!syncState.user) return syncState.error ? "Retry" : "Sync";
  switch (status) {
    case "idle":
      return "Synced";
    case "syncing":
      return "Syncing";
    case "pending":
      return "Pending";
    case "offline":
      return "Offline";
    case "error":
      return "Retry";
    default:
      return "Sync";
  }
}

function formatLastSync(timestamp) {
  if (!timestamp) return "Not yet";
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (seconds < 10) return "Just now";
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return new Date(timestamp).toLocaleDateString();
}

function renderSyncUi() {
  if (!syncMeta) return;
  const user = syncState.user;
  const signedIn = Boolean(user);
  const headerStatus = !signedIn ? (syncState.error ? "error" : "local") : syncState.status;
  const label = syncStatusLabel(syncState.status);

  const syncButton = qs("#sync-btn");
  if (syncButton) {
    syncButton.dataset.status = headerStatus;
    syncButton.setAttribute(
      "aria-label",
      signedIn ? `Sync across devices: ${label}` : "Sync across devices",
    );
    syncButton.title = signedIn
      ? `Sync across devices — ${label}`
      : "Sync across devices";
  }
  const syncButtonLabel = qs("#sync-btn-label");
  if (syncButtonLabel) syncButtonLabel.textContent = label;

  const signedOutSection = qs("#sync-signed-out");
  const signedInSection = qs("#sync-signed-in");
  if (signedOutSection) signedOutSection.hidden = signedIn;
  if (signedInSection) signedInSection.hidden = !signedIn;

  const errorElement = qs("#sync-error");
  if (errorElement) {
    errorElement.textContent = syncState.error || "";
    errorElement.hidden = !syncState.error;
  }

  const settingsCopy = qs("#settings-sync-copy");
  if (settingsCopy) {
    settingsCopy.textContent = signedIn
      ? `Signed in as ${user.email || "Google account"} · ${label}`
      : "Sync shelves, bookmarks, and preferences with Google.";
  }

  const onboardingSyncError = qs("#onboarding-sync-error");
  if (onboardingSyncError) {
    const message = onboarding.active && !signedIn ? syncState.error : "";
    onboardingSyncError.textContent = message;
    onboardingSyncError.hidden = !message;
  }

  if (signedIn) {
    const displayName = user.name || user.email || "Google account";
    const initial = displayName.trim().charAt(0).toUpperCase() || "G";
    const avatar = qs("#sync-avatar");
    if (avatar) avatar.textContent = initial;
    const email = qs("#sync-email");
    if (email) email.textContent = user.email || "Google account";
    const name = qs("#sync-account-name");
    if (name) {
      name.textContent =
        user.name || (syncState.status === "idle" ? "Synced across devices" : "Connected with Google");
    }
    const chip = qs("#sync-status-chip");
    if (chip) {
      chip.dataset.status = syncState.status;
      chip.textContent = label;
    }
    const lastSync = qs("#sync-last");
    if (lastSync) lastSync.textContent = formatLastSync(syncState.lastSyncedAt ?? syncMeta.lastSyncedAt);
    const localCount = qs("#sync-local-count");
    if (localCount) {
      localCount.textContent = `${categories.length} ${
        categories.length === 1 ? "shelf" : "shelves"
      } · ${formatCount(links.length)}`;
    }
    const nowButton = qs("#sync-now-btn");
    if (nowButton) nowButton.disabled = syncState.status === "syncing";
    const deleteButton = qs("#sync-delete-btn");
    if (deleteButton) deleteButton.disabled = syncState.status === "syncing";
    const deleteConfirm = qs("#sync-delete-confirm");
    if (deleteConfirm && syncState.status === "syncing") deleteConfirm.hidden = true;
  } else {
    const deleteConfirm = qs("#sync-delete-confirm");
    if (deleteConfirm) deleteConfirm.hidden = true;
  }
}

function openSyncDialog() {
  renderSyncUi();
  showDialog(syncDialog);
  syncController?.flushPending();
  renderSyncUi();
  requestAnimationFrame(() => {
    const target = syncState.user ? qs("#sync-now-btn") : qs("#sync-google-btn");
    target?.focus();
  });
}

// === HELPERS ===
function getActiveCategory() {
  return categories.find((category) => category.id === currentCategoryId) ?? null;
}

function getActiveLinks() {
  return links.filter((link) => link.categoryId === currentCategoryId);
}

function formatCount(count) {
  return `${count} ${count === 1 ? "link" : "links"}`;
}

function pad2(value) {
  return String(value).padStart(2, "0");
}

function normalizeUrl(input) {
  let raw = String(input || "").trim();
  if (!raw) throw new Error("URL is required.");
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(raw);
  if (scheme) {
    const protocol = scheme[1].toLowerCase();
    if (protocol === "http" || protocol === "https") {
      if (!raw.slice(scheme[0].length).startsWith("//")) {
        throw new Error("Enter a valid URL.");
      }
    } else if (/^\d+([/?#]|$)/.test(raw.slice(scheme[0].length))) {
      raw = `https://${raw}`;
    } else {
      throw new Error("Only http and https links are allowed.");
    }
  } else {
    raw = `https://${raw}`;
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("Enter a valid URL.");
  }
  if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname) {
    throw new Error("Enter a valid http or https URL.");
  }
  return parsed.href;
}

function domainFor(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function faviconUrl(url) {
  try {
    return `https://www.google.com/s2/favicons?domain=${new URL(url).hostname}&sz=64`;
  } catch {
    return null;
  }
}

function serviceIcon(link) {
  const letter = String(link.name || "?").trim().charAt(0).toUpperCase() || "?";
  const imageUrl = faviconUrl(link.url);
  const img = imageUrl
    ? h("img", {
        class: "tile-icon-img",
        src: imageUrl,
        alt: "",
        loading: "lazy",
        referrerpolicy: "no-referrer",
        onerror: (event) => event.currentTarget.remove(),
      })
    : null;
  return h("span", { class: "tile-icon", "aria-hidden": "true" }, h("span", { text: letter }), img);
}

function paletteFor(categoryId) {
  let hash = 0;
  for (const char of String(categoryId)) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  return SPOT_INKS[hash % SPOT_INKS.length];
}

function targetProps(url, forceNew = false) {
  const newTab = forceNew || settings.launchMode === "new";
  return newTab
    ? { href: url, target: "_blank", rel: "noopener noreferrer" }
    : { href: url };
}

function shouldUseNewTab(event, forceNew = false) {
  return forceNew || event.ctrlKey || event.metaKey || event.shiftKey;
}

function launchTarget(url, options = {}) {
  const newTab = Boolean(options.newTab);
  if (newTab) {
    window.open(url, "_blank", "noopener,noreferrer");
  } else {
    window.location.href = url;
  }
}

function launchLink(link, options = {}) {
  const newTab = options.newTab || settings.launchMode === "new";
  launchTarget(link.url, { newTab });
}

function showToast(message, duration = 1800) {
  const toast = qs("#toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("is-visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("is-visible"), duration);
}

// === FAVORITES ===
function renderFavorites() {
  const section = qs("#favorites-section");
  const list = qs("#favorites-list");
  clear(list);
  const favorites = links
    .filter((link) => link.favorite !== undefined && link.favorite !== null)
    .filter((link) => Number.isInteger(Number(link.favorite)) && Number(link.favorite) >= 0 && Number(link.favorite) <= 9)
    .sort((a, b) => Number(a.favorite) - Number(b.favorite));

  if (!settings.showFavorites || favorites.length === 0) {
    section.hidden = true;
    return;
  }

  section.hidden = false;
  for (const link of favorites) {
    const category = categories.find((item) => item.id === link.categoryId);
    const accent = category ? paletteFor(category.id) : "coral";
    list.append(
      h(
        "a",
        {
          class: "fav-chip",
          ...targetProps(link.url),
          style: `--tile-accent:var(--spot-${accent})`,
          title: `Press ${link.favorite} to launch ${link.name}`,
          "data-favorite": String(link.favorite),
        },
        h("kbd", { class: "keycap keycap--fav", text: String(link.favorite) }),
        serviceIcon(link),
        h("span", { class: "fav-name", text: link.name }),
      ),
    );
  }
}

// === BOARD ===
function boardGeometry() {
  const width = boardEl.clientWidth || 0;
  const style = getComputedStyle(boardEl);
  const padding = Number.parseFloat(style.paddingLeft) || 24;
  const gap = Number.parseFloat(style.columnGap) || GRID_GAP;
  const columns = gridColumnsFor(width, MIN_TILE_WIDTH);
  const cell = Math.max(1, (width - 2 * padding - gap * (columns - 1)) / columns);
  return { width, gap, columns, cell };
}

function expandedSpanForBoard(columns, cell, gap) {
  return expandedSpan(columns, window.innerHeight, cell, gap);
}

function layoutKeyFor(geometry, activeLinks, expandedIndex) {
  if (expandedIndex < 0) return `${geometry.columns}:none`;
  const [cols, rows] = expandedSpanForBoard(geometry.columns, geometry.cell, geometry.gap);
  return `${geometry.columns}:${cols}x${rows}:${activeLinks.length}`;
}

function spanKind(cols, rows) {
  if (cols > 1 && rows > 1) return "large";
  if (cols > 1) return "wide";
  if (rows > 1) return "tall";
  return "small";
}

function focusKeyFor(el) {
  if (!el || !boardEl.contains(el)) return null;
  return el.getAttribute("data-focus");
}

function restoreBoardFocus(key, scroll = false) {
  if (!key) return;
  const target = boardEl.querySelector(`[data-focus="${CSS.escape(key)}"]`);
  if (!target) return;
  target.focus({ preventScroll: true });
  if (scroll) target.closest(".tile")?.scrollIntoView({ block: "nearest", behavior: "auto" });
}

function favoriteMarker(link, expanded = false) {
  if (link.favorite === undefined || link.favorite === null) return null;
  return h(
    "span",
    {
      class: expanded ? "fav-badge" : "tile-fav",
      title: `Favorite ${link.favorite}`,
      "aria-label": `Favorite ${link.favorite}`,
    },
    icon("star"),
    h("span", { text: String(link.favorite) }),
  );
}

function compactTileContent(link, category) {
  const categoryAccent = paletteFor(category.id);
  const edit = isEditMode;
  const head = h(
    "div",
    { class: "tile-head" },
    serviceIcon(link),
    h("span", { class: "tile-key keycap", text: link.key, "aria-hidden": "true" }),
    h(
      "button",
      {
        class: "tile-peek",
        type: "button",
        "data-action": "peek",
        "data-link-id": link.id,
        "data-focus": `peek:${link.id}`,
        "aria-label": `Peek at ${link.name}`,
        "aria-expanded": "false",
        title: `Peek at ${link.name}`,
      },
      icon("peek"),
    ),
  );

  const body = h(
    "div",
    { class: "tile-body" },
    h(
      "div",
      { class: "tile-copy" },
      h("span", { class: "tile-name", text: link.name }),
      h(
        "span",
        { class: "tile-domain-row" },
        h("span", { class: "tile-domain", text: domainFor(link.url) }),
        favoriteMarker(link),
      ),
      h("span", { class: "tile-url", text: link.url }),
    ),
    h("span", { class: "tile-shelf-tag", text: category.name }),
  );

  if (edit) {
    return [
      h("button", {
        class: "tile-hit",
        type: "button",
        "data-action": "edit",
        "data-link-id": link.id,
        "data-focus": `cover:${link.id}`,
        "aria-label": `Edit bookmark ${link.name}`,
      }),
      head,
      body,
    ];
  }

  return [
    h("a", {
      class: "tile-hit",
      ...targetProps(link.url),
      "data-link-id": link.id,
      "data-focus": `cover:${link.id}`,
      "aria-label": `Open ${link.name} (${domainFor(link.url)})`,
      title: `Open ${link.name}`,
      style: `--tile-accent:var(--spot-${categoryAccent})`,
    }),
    head,
    body,
  ];
}

function expandedTileContent(link, category, tileIndex) {
  const accent = paletteFor(category.id);
  const closeLabel = `Close preview of ${link.name}`;
  return [
    h(
      "div",
      { class: "expanded-head" },
      serviceIcon(link),
      h(
        "div",
        { class: "expanded-heading" },
        h("p", { class: "expanded-kicker" }, h("span", { class: "stamp", text: `NO. ${pad2(tileIndex + 1)}` }), h("span", { text: category.name })),
        h("h3", { class: "expanded-name", text: link.name }),
      ),
      h(
        "button",
        {
          class: "tile-peek tile-close",
          type: "button",
          "data-action": "peek",
          "data-link-id": link.id,
          "data-focus": `peek:${link.id}`,
          "aria-label": closeLabel,
          "aria-expanded": "true",
          title: closeLabel,
        },
        icon("x"),
      ),
    ),
    h(
      "div",
      { class: "expanded-body" },
      h("a", { class: "expanded-url", ...targetProps(link.url), text: link.url, tabindex: "-1" }),
      h(
        "div",
        { class: "expanded-meta" },
        h("span", { class: "meta-chip", text: domainFor(link.url) }),
        h("span", { class: "meta-chip meta-chip--ink", text: `Key ${link.key}` }),
        favoriteMarker(link, true),
      ),
    ),
    h(
      "div",
      { class: "expanded-actions" },
      h(
        "a",
        {
          class: "btn btn-primary btn-small",
          ...targetProps(link.url),
          "data-focus": `launch:${link.id}`,
        },
        icon("external"),
        h("span", { text: "Open" }),
      ),
      h(
        "a",
        {
          class: "btn btn-secondary btn-small",
          href: link.url,
          target: "_blank",
          rel: "noopener noreferrer",
          "data-focus": `newtab:${link.id}`,
        },
        icon("external"),
        h("span", { text: "New tab" }),
      ),
      h(
        "button",
        {
          class: "btn btn-secondary btn-small",
          type: "button",
          "data-action": "edit",
          "data-link-id": link.id,
          "data-focus": `edit:${link.id}`,
        },
        icon("edit"),
        h("span", { text: "Edit" }),
      ),
    ),
    h("span", {
      class: "expanded-accent-bar",
      "aria-hidden": "true",
      style: `--tile-accent:var(--spot-${accent})`,
    }),
  ];
}

function createLinkTile(link, cell, activeLinks, category) {
  const expanded = expandedLinkId === link.id;
  const kind = spanKind(cell.cols, cell.rows);
  const accent = paletteFor(category.id);
  const style = [
    `grid-column:${cell.gridCol} / span ${cell.cols}`,
    `grid-row:${cell.gridRow} / span ${cell.rows}`,
    `--tile-accent:var(--spot-${accent})`,
  ].join(";");

  const paperClass = [
    "tile-paper",
    expanded ? "tile-paper--expanded" : "",
    isEditMode && !expanded ? "tile-paper--editing" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const paperProps = { class: paperClass };
  if (expanded) {
    paperProps["data-initial"] = link.name.trim().charAt(0).toUpperCase() || "?";
  }

  return h(
    "article",
    {
      class: `tile tile--${kind}${expanded ? " tile--expanded" : ""}`,
      style,
      role: "listitem",
      "data-link-id": link.id,
      "data-focus": `tile:${link.id}`,
    },
    h(
      "div",
      paperProps,
      expanded
        ? expandedTileContent(link, category, activeLinks.indexOf(link))
        : compactTileContent(link, category),
    ),
  );
}

function createEmptyTile(cell, columns, noCategories) {
  const paper = noCategories
    ? {
        kicker: "No shelves yet",
        title: "Start with a shelf.",
        copy: "Shelves group your links. Create the first one, then pin a bookmark.",
        action: "add-category",
        button: "Create category",
        iconName: "folder",
      }
    : {
        kicker: "Empty sheet",
        title: "Nothing pinned here yet.",
        copy: "Pin a bookmark to this sheet. Or press + to add one from anywhere.",
        action: "add-link",
        button: "Add bookmark",
        iconName: "plus",
      };
  return h(
    "article",
    {
      class: "tile tile--large tile--empty",
      style: `grid-column:${cell.gridCol} / span ${cell.cols};grid-row:${cell.gridRow} / span ${cell.rows}`,
      role: "listitem",
      "aria-label": paper.title,
    },
    h(
      "div",
      { class: "tile-paper empty-paper" },
      h("span", { class: "empty-stamp", "aria-hidden": "true" }, icon(paper.iconName)),
      h("p", { class: "kicker", text: paper.kicker }),
      h("h3", { class: "empty-title", text: paper.title }),
      h("p", { class: "empty-copy", text: paper.copy }),
      h(
        "button",
        {
          class: "btn btn-primary empty-btn",
          type: "button",
          "data-action": paper.action,
          "data-focus": "empty-action",
        },
        icon("plus"),
        h("span", { text: paper.button }),
      ),
      h("span", { class: "empty-key-hint", "aria-hidden": "true" }, h("kbd", { class: "keycap", text: "+" }), h("span", { text: "opens Add bookmark" })),
    ),
  );
}

function createGhostTile(cell, index) {
  return h(
    "div",
    {
      class: "tile tile--ghost",
      "aria-hidden": "true",
      style: `grid-column:${cell.gridCol} / span ${cell.cols};grid-row:${cell.gridRow} / span ${cell.rows}`,
    },
    h(
      "div",
      { class: "ghost-paper" },
      h("span", { class: "ghost-label", text: `SLOT ${pad2(index + 1)}` }),
      h("span", { class: "ghost-cross" }),
    ),
  );
}

function renderBoard(options = {}) {
  const geometry = boardGeometry();
  boardEl.style.setProperty("--cols", String(geometry.columns));
  const activeLinks = getActiveLinks();
  const activeCategory = getActiveCategory();

  if (expandedLinkId && !activeLinks.some((link) => link.id === expandedLinkId)) {
    expandedLinkId = null;
  }

  const previousFocus = options.focusKey ?? focusKeyFor(document.activeElement);
  const expandedIndex = activeLinks.findIndex((link) => link.id === expandedLinkId);
  const isEmpty = activeLinks.length === 0;
  let bands;
  let layoutKey;

  if (isEmpty) {
    bands =
      geometry.columns === 2
        ? phoneBandsExpanded(EMPTY_GHOST_COUNT, { itemIndex: 0 })
        : bentoBandsExpanded(EMPTY_GHOST_COUNT, geometry.columns, {
            itemIndex: 0,
            cols: 2,
            rows: 2,
          });
    layoutKey = `empty:${geometry.columns}:${activeCategory ? activeCategory.id : "none"}`;
  } else {
    const [spanCols, spanRows] =
      expandedIndex >= 0
        ? expandedSpanForBoard(geometry.columns, geometry.cell, geometry.gap)
        : [0, 0];
    const expanded =
      expandedIndex >= 0
        ? { itemIndex: expandedIndex, cols: spanCols, rows: spanRows }
        : null;
    if (geometry.columns === 2) {
      bands = expanded
        ? phoneBandsExpanded(activeLinks.length, expanded)
        : phoneBands(activeLinks.length);
    } else {
      bands = expanded
        ? bentoBandsExpanded(activeLinks.length, geometry.columns, expanded)
        : bentoBands(activeLinks.length, geometry.columns);
    }
    layoutKey = layoutKeyFor(geometry, activeLinks, expandedIndex);
  }

  lastBoardLayoutKey = layoutKey;
  const { cells } = flattenBands(bands);
  const fragment = document.createDocumentFragment();

  if (isEmpty) {
    const cta = cells.get(0);
    if (cta) fragment.append(createEmptyTile(cta, geometry.columns, !activeCategory));
    for (let index = 1; index < EMPTY_GHOST_COUNT; index += 1) {
      const cell = cells.get(index);
      if (cell) fragment.append(createGhostTile(cell, index - 1));
    }
  } else {
    for (const [itemIndex, cell] of cells) {
      const link = activeLinks[itemIndex];
      if (link && activeCategory) fragment.append(createLinkTile(link, cell, activeLinks, activeCategory));
    }
  }

  boardEl.replaceChildren(fragment);
  boardEl.classList.toggle("is-editing", isEditMode);
  boardEl.classList.toggle("is-empty", isEmpty);
  if (previousFocus) restoreBoardFocus(previousFocus);
}

function renderCategoryHeader() {
  const category = getActiveCategory();
  const index = categories.findIndex((item) => item.id === currentCategoryId);
  qs("#category-sheet").textContent = category ? `Sheet ${pad2(index + 1)}` : "No sheets";
  qs("#category-name").textContent = category ? category.name : "No categories";
  qs("#category-count").textContent = formatCount(category ? getActiveLinks().length : 0);
  qs("#prev-category").disabled = categories.length < 2;
  qs("#next-category").disabled = categories.length < 2;
  qs("#category-open").style.setProperty(
    "--masthead-accent",
    `var(--spot-${category ? paletteFor(category.id) : "coral"})`,
  );
  qs("#board-heading").textContent = category ? `Bookmarks in ${category.name}` : "Bookmarks";
  boardEl.setAttribute("aria-label", category ? `${category.name} bookmarks` : "Bookmarks");
}

function renderAll() {
  renderCategoryHeader();
  renderFavorites();
  renderBoard();
}

function toggleExpanded(linkId) {
  const expanding = expandedLinkId !== linkId;
  expandedLinkId = expanding ? linkId : null;
  renderBoard({ focusKey: `peek:${linkId}` });
  if (expanding) {
    const tile = boardEl.querySelector(`.tile[data-link-id="${CSS.escape(linkId)}"]`);
    tile?.scrollIntoView({ block: "nearest", behavior: "auto" });
  }
}

function switchCategory(categoryId, options = {}) {
  if (!categories.some((category) => category.id === categoryId)) return false;
  if (currentCategoryId === categoryId && !options.force) return true;
  currentCategoryId = categoryId;
  expandedLinkId = null;
  saveSettings();
  renderCategoryHeader();
  renderBoard();
  if (options.focusMasthead !== false) qs("#category-open").focus({ preventScroll: true });
  return true;
}

function navigateCategory(direction) {
  if (categories.length === 0) return;
  const index = categories.findIndex((category) => category.id === currentCategoryId);
  if (index < 0) return;
  const next = categories[(index + direction + categories.length) % categories.length];
  switchCategory(next.id, { focusMasthead: true });
  showToast(`[ ${next.key} ] ${next.name}`, 900);
}

function moveLink(linkId, direction, options = {}) {
  const link = links.find((item) => item.id === linkId);
  if (!link) return false;
  const siblings = links.filter((item) => item.categoryId === link.categoryId);
  const index = siblings.indexOf(link);
  const targetIndex = index + direction;
  if (index < 0 || targetIndex < 0 || targetIndex >= siblings.length) return false;
  const linkIndex = links.indexOf(link);
  const targetLinkIndex = links.indexOf(siblings[targetIndex]);
  [links[linkIndex], links[targetLinkIndex]] = [links[targetLinkIndex], links[linkIndex]];
  saveData();
  renderBoard();
  if (options.keepFocusInDialog) {
    syncLinkEditActions(link.id);
  } else {
    const focusTarget = boardEl.querySelector(
      `[data-focus="cover:${CSS.escape(linkId)}"]`,
    );
    focusTarget?.focus({ preventScroll: true });
    focusTarget?.closest(".tile")?.scrollIntoView({ block: "nearest" });
  }
  return true;
}

function toggleEditMode() {
  isEditMode = !isEditMode;
  const editButton = qs("#edit-btn");
  editButton.setAttribute("aria-pressed", String(isEditMode));
  editButton.classList.toggle("is-active", isEditMode);
  document.body.classList.toggle("is-edit-mode", isEditMode);
  renderBoard();
  if (categoryDialog.open) renderCategoryList();
  showToast(isEditMode ? "Edit mode on. Click a tile to edit it." : "Edit mode off.", 1600);
}

// === ENGINE ===
function setSearchEngine(name, url, options = {}) {
  qs("#selected-engine-text").textContent = name;
  qs("#search-engine-value").value = url;
  document.querySelectorAll(".engine-option").forEach((option) => {
    const selected = option.dataset.value === url;
    option.classList.toggle("is-selected", selected);
    option.setAttribute("aria-pressed", String(selected));
  });
  if (options.persist !== false) patchSettings({ lastEngine: url });
}

function getCurrentEngineUrl() {
  return qs("#search-engine-value").value || DEFAULT_ENGINE;
}

function syncEngineFromSettings() {
  const option = [...document.querySelectorAll(".engine-option")].find(
    (item) => item.dataset.value === settings.lastEngine,
  );
  if (option) {
    setSearchEngine(option.dataset.name, option.dataset.value, { persist: false });
  } else {
    setSearchEngine("Google", DEFAULT_ENGINE, { persist: false });
  }
}

// === CATEGORY INDEX ===
function renderCategoryList() {
  const list = qs("#category-list");
  const query = qs("#category-filter").value.trim().toLowerCase();
  const filtered = categories.filter((category) => {
    if (!query) return true;
    return (
      category.name.toLowerCase().includes(query) ||
      String(category.key || "").toLowerCase().includes(query) ||
      String(category.key || "").toLowerCase() === query.replace(/^key\s*/, "")
    );
  });

  clear(list);
  qs("#category-dialog-note").textContent = `${categories.length} ${
    categories.length === 1 ? "shelf" : "shelves"
  } · pick one, or open a new shelf below.`;

  if (filtered.length === 0) {
    list.append(
      h(
        "p",
        { class: "category-empty", text: categories.length === 0 ? "No shelves yet. Create one below." : "No shelf matches that filter." },
      ),
    );
    return;
  }

  for (const category of filtered) {
    const originalIndex = categories.findIndex((item) => item.id === category.id);
    const count = links.filter((link) => link.categoryId === category.id).length;
    const row = h(
      "div",
      {
        class: `category-row${category.id === currentCategoryId ? " is-current" : ""}`,
        style: `--row-accent:var(--spot-${paletteFor(category.id)})`,
      },
      h(
        "button",
        {
          class: "category-row-main",
          type: "button",
          "data-action": "select-category",
          "data-id": category.id,
          "aria-current": category.id === currentCategoryId ? "true" : undefined,
        },
        h("span", { class: "category-index", text: pad2(originalIndex + 1) }),
        h("span", { class: "category-swatch", "aria-hidden": "true" }),
        h(
          "span",
          { class: "category-row-copy" },
          h("strong", { text: category.name }),
          h("small", { text: `${formatCount(count)} · ${category.id === currentCategoryId ? "current sheet" : "open sheet"}` }),
        ),
        h("kbd", { class: "keycap", text: category.key }),
      ),
    );
    if (isEditMode) {
      row.append(
        h(
          "button",
          {
            class: "category-row-delete",
            type: "button",
            "data-action": "delete-category",
            "data-id": category.id,
            "aria-label": `Delete category ${category.name}`,
            title: `Delete ${category.name}`,
          },
          icon("trash"),
        ),
      );
    }
    list.append(row);
  }
}

function openCategoryDialog() {
  qs("#category-filter").value = "";
  qs("#new-category-name").value = "";
  qs("#new-category-key").value = "";
  renderCategoryList();
  showDialog(categoryDialog);
  requestAnimationFrame(() => qs("#category-filter").focus());
}

function addCategoryFromForm() {
  const nameInput = qs("#new-category-name");
  const keyInput = qs("#new-category-key");
  const name = nameInput.value.trim();
  if (!name) {
    nameInput.focus();
    showToast("Enter a category name.", 1600);
    return null;
  }
  const taken = new Set(categories.map((category) => category.key));
  let key = keyInput.value.trim().toUpperCase().replace(/[^A-Z]/g, "").charAt(0);
  if (!key || taken.has(key)) key = normalizeKey(name, taken);
  const category = { id: generateId(), name, key };
  categories.push(category);
  return category;
}

// === LINK DIALOG ===
function fillCategorySelect(selectedId) {
  const select = qs("#link-category");
  clear(select);
  for (const category of categories) {
    select.append(
      h("option", {
        value: category.id,
        text: `${category.name} [${category.key}]`,
        selected: category.id === selectedId,
      }),
    );
  }
  select.value = selectedId;
}

function setLinkFormError(message) {
  const error = qs("#link-error");
  error.textContent = message || "";
  error.hidden = !message;
}

function syncLinkEditActions(linkId) {
  const link = links.find((item) => item.id === linkId);
  const actions = qs("#link-edit-actions");
  if (!link) {
    actions.hidden = true;
    return;
  }
  const siblings = links.filter((item) => item.categoryId === link.categoryId);
  const index = siblings.findIndex((item) => item.id === linkId);
  actions.hidden = false;
  qs("#link-move-up").disabled = index <= 0;
  qs("#link-move-down").disabled = index < 0 || index >= siblings.length - 1;
}

function openLinkDialog(link = null) {
  if (categories.length === 0) {
    openCategoryDialog();
    showToast("Create a shelf first, then add a bookmark.", 1900);
    return;
  }
  const editing = Boolean(link);
  qs("#link-dialog-kicker").textContent = editing ? "Edit the pinned card" : "Pin a new link";
  qs("#link-dialog-title").textContent = editing ? "Edit bookmark" : "Add bookmark";
  qs("#link-submit").textContent = editing ? "Update bookmark" : "Save bookmark";
  qs("#link-id").value = link?.id ?? "";
  qs("#link-name").value = link?.name ?? "";
  qs("#link-url").value = link?.url ?? "";
  qs("#link-key").value = link?.key ?? "";
  qs("#link-fav").value =
    link && link.favorite !== undefined && link.favorite !== null ? String(link.favorite) : "";
  fillCategorySelect(link?.categoryId ?? currentCategoryId);
  setLinkFormError("");
  qs("#link-edit-actions").hidden = !editing;
  if (link) syncLinkEditActions(link.id);
  showDialog(linkDialog);
  requestAnimationFrame(() => {
    qs("#link-name").focus();
    qs("#link-name").select();
  });
}

function saveLinkFromForm() {
  const id = qs("#link-id").value;
  const editing = Boolean(id);
  const name = qs("#link-name").value.trim();
  const rawUrl = qs("#link-url").value.trim();
  const categoryId = qs("#link-category").value;
  let url;
  try {
    url = normalizeUrl(rawUrl);
  } catch (error) {
    setLinkFormError(error.message);
    qs("#link-url").focus();
    return;
  }
  if (!name) {
    setLinkFormError("Name is required.");
    qs("#link-name").focus();
    return;
  }
  if (!categories.some((category) => category.id === categoryId)) {
    setLinkFormError("Pick a category for this bookmark.");
    qs("#link-category").focus();
    return;
  }

  const favoriteValue = qs("#link-fav").value.trim();
  let favorite;
  if (favoriteValue !== "") {
    const number = Number(favoriteValue);
    if (!Number.isInteger(number) || number < 0 || number > 9) {
      setLinkFormError("Favorite must be a whole number from 0 to 9.");
      qs("#link-fav").focus();
      return;
    }
    favorite = number;
  }

  const existingLink = editing ? links.find((link) => link.id === id) : null;
  const taken = new Set(
    links
      .filter((link) => link.categoryId === categoryId && link.id !== id)
      .map((link) => link.key),
  );
  let key = qs("#link-key").value.trim().toUpperCase().replace(/[^A-Z]/g, "").charAt(0);
  if (!key || taken.has(key)) key = normalizeKey(name, taken);

  if (favorite !== undefined) {
    for (const link of links) {
      if (link.id !== id && link.favorite === favorite) delete link.favorite;
    }
  }

  let saved;
  if (existingLink) {
    existingLink.name = name;
    existingLink.url = url;
    existingLink.key = key;
    existingLink.categoryId = categoryId;
    if (favorite === undefined) delete existingLink.favorite;
    else existingLink.favorite = favorite;
    saved = existingLink;
  } else {
    saved = {
      id: generateId(),
      name,
      url,
      categoryId,
      key,
      ...(favorite !== undefined ? { favorite } : {}),
    };
    links.push(saved);
  }

  saveData();
  currentCategoryId = categoryId;
  if (editing && existingLink?.id === expandedLinkId) expandedLinkId = existingLink.id;
  saveSettings();
  linkDialog.close();
  renderAll();
  requestAnimationFrame(() => {
    const cover = boardEl.querySelector(`[data-focus="cover:${CSS.escape(saved.id)}"]`);
    if (cover) {
      cover.focus({ preventScroll: true });
      cover.closest(".tile")?.scrollIntoView({ block: "nearest" });
    } else {
      qs("#category-open").focus({ preventScroll: true });
    }
    showToast(`${editing ? "Updated" : "Saved"} ${saved.name} [${saved.key}]`, 1500);
  });
}

// === DELETE ===
function requestDelete(type, id, fromCatalog = false) {
  reopenCatalogOnDelete = fromCatalog;
  if (type === "link") {
    const link = links.find((item) => item.id === id);
    if (!link) return;
    pendingDelete = { type, id };
    qs("#delete-title").textContent = "Remove bookmark?";
    qs("#delete-message").textContent = `“${link.name}” leaves this sheet and its shortcut is retired. Source config stays untouched until you export again.`;
  } else {
    const category = categories.find((item) => item.id === id);
    if (!category) return;
    const count = links.filter((link) => link.categoryId === id).length;
    pendingDelete = { type, id };
    qs("#delete-title").textContent = "Remove shelf?";
    qs("#delete-message").textContent = `“${category.name}” and its ${formatCount(count)} will be removed.`;
  }
  showDialog(deleteDialog);
  requestAnimationFrame(() => qs("#delete-cancel").focus());
}

function confirmDelete() {
  if (!pendingDelete) return;
  const { type, id } = pendingDelete;
  pendingDelete = null;
  if (type === "link") {
    links = links.filter((link) => link.id !== id);
    if (expandedLinkId === id) expandedLinkId = null;
    saveData();
    deleteDialog.close();
    renderAll();
    qs("#category-open").focus({ preventScroll: true });
    showToast("Bookmark removed.", 1400);
    return;
  }
  categories = categories.filter((category) => category.id !== id);
  links = links.filter((link) => link.categoryId !== id);
  if (currentCategoryId === id) {
    currentCategoryId = categories[0]?.id ?? null;
    expandedLinkId = null;
  }
  ensureKeys();
  saveData();
  saveSettings();
  deleteDialog.close();
  renderAll();
  if (reopenCatalogOnDelete && categories.length > 0) openCategoryDialog();
  else qs("#category-open").focus({ preventScroll: true });
  showToast("Shelf removed.", 1400);
}

// === SETTINGS / CONFIG ===
function syncSettingsControls() {
  for (const [key, value] of Object.entries(settings)) {
    const input = settingsDialog.querySelector(`input[data-setting="${key}"]`);
    if (input) input.checked = Boolean(value);
  }
  for (const input of settingsDialog.querySelectorAll('input[name="theme"]')) {
    input.checked = input.value === settings.theme;
  }
  for (const input of settingsDialog.querySelectorAll('input[name="launch-mode"]')) {
    input.checked = input.value === settings.launchMode;
  }
  const onboardingNight = qs("#onboarding-night");
  if (onboardingNight) onboardingNight.checked = settings.amoled;
  for (const input of document.querySelectorAll('input[name="onboarding-theme"]')) {
    input.checked = input.value === settings.theme;
  }
}

function openSettingsDialog() {
  syncSettingsControls();
  showDialog(settingsDialog);
  requestAnimationFrame(() => {
    settingsDialog.querySelector('input[name="theme"]:checked')?.focus();
  });
}

function currentConfig() {
  return {
    version: "2.0",
    exportDate: new Date().toISOString(),
    settings,
    categories,
    links,
  };
}

function renderConfigStats() {
  const stats = [
    [categories.length, "Shelves"],
    [links.length, "Bookmarks"],
    [
      links.filter((link) => link.favorite !== undefined && link.favorite !== null).length,
      "Favorites",
    ],
  ];
  const container = qs("#config-stats");
  clear(container);
  for (const [value, label] of stats) {
    container.append(
      h(
        "div",
        { class: "stat" },
        h("strong", { text: String(value) }),
        h("span", { text: label }),
      ),
    );
  }
}

function openConfigDialog() {
  renderConfigStats();
  qs("#config-text").value = "";
  showDialog(configDialog);
  requestAnimationFrame(() => qs("#config-download").focus());
}

function downloadConfig() {
  const blob = new Blob([JSON.stringify(currentConfig(), null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "nuwii.config.json";
  link.click();
  URL.revokeObjectURL(url);
  showToast("Config downloaded.", 1500);
}

async function copyConfig() {
  try {
    await navigator.clipboard.writeText(JSON.stringify(currentConfig(), null, 2));
    showToast("Config copied.", 1500);
  } catch {
    showToast("Copy blocked by browser.", 1800);
  }
}

function buildImportedConfig(parsed) {
  if (!parsed || typeof parsed !== "object") throw new Error("Config must be a JSON object.");
  if (!Array.isArray(parsed.categories) || !Array.isArray(parsed.links)) {
    throw new Error("categories and links arrays are required.");
  }
  const nextCategories = [];
  const categoryIds = new Set();
  for (const raw of parsed.categories) {
    if (!raw || typeof raw !== "object") continue;
    const name = String(raw.name ?? "").trim();
    if (!name) continue;
    let id = String(raw.id ?? generateId());
    if (categoryIds.has(id)) id = generateId();
    categoryIds.add(id);
    nextCategories.push({
      id,
      name,
      key: String(raw.key ?? "").toUpperCase().replace(/[^A-Z]/g, "").charAt(0) || undefined,
    });
  }
  const nextLinks = [];
  const linkIds = new Set();
  for (const raw of parsed.links) {
    if (!raw || typeof raw !== "object") continue;
    const name = String(raw.name ?? "").trim();
    const categoryId = String(raw.categoryId ?? "");
    if (!name || !categoryIds.has(categoryId)) continue;
    let url;
    try {
      url = normalizeUrl(raw.url);
    } catch {
      continue;
    }
    let id = String(raw.id ?? generateId());
    if (linkIds.has(id)) id = generateId();
    linkIds.add(id);
    const link = {
      id,
      name,
      url,
      categoryId,
      key: String(raw.key ?? "").toUpperCase().replace(/[^A-Z]/g, "").charAt(0) || undefined,
    };
    if (raw.favorite !== undefined && raw.favorite !== null) {
      const favorite = Number(raw.favorite);
      if (Number.isInteger(favorite) && favorite >= 0 && favorite <= 9) link.favorite = favorite;
    }
    nextLinks.push(link);
  }
  if (parsed.categories.length > 0 && nextCategories.length === 0) {
    throw new Error("No valid categories found.");
  }
  const importedSettings =
    parsed.settings && typeof parsed.settings === "object" ? { ...parsed.settings } : {};
  if (importedSettings.showFavorites === undefined && importedSettings.visibleWidgets) {
    importedSettings.showFavorites = importedSettings.visibleWidgets.favorites === true;
  }
  const nextSettings = sanitizeSettings({
    ...DEFAULT_SETTINGS,
    ...importedSettings,
    onboardingComplete: true,
  });
  return { categories: nextCategories, links: nextLinks, settings: nextSettings };
}

function importConfig(text) {
  try {
    const parsed = JSON.parse(String(text || "").trim());
    const imported = buildImportedConfig(parsed);
    categories = imported.categories;
    links = imported.links;
    settings = imported.settings;
    ensureKeys();
    currentCategoryId = categories[0]?.id ?? null;
    expandedLinkId = null;
    saveData();
    saveSettings();
    applySettings();
    onboarding.active = false;
    onboardingEl.hidden = true;
    appShell.hidden = false;
    document.body.classList.remove("is-onboarding");
    closeAllDialogs();
    syncEngineFromSettings();
    syncSettingsControls();
    renderAll();
    qs("#category-open").focus({ preventScroll: true });
    showToast("Configuration restored.", 1800);
  } catch (error) {
    showToast(`Import failed: ${error.message}`, 2600);
  }
}

function importConfigFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => importConfig(reader.result);
  reader.onerror = () => showToast("Could not read that file.", 1800);
  reader.readAsText(file);
}

// === DIALOG PLUMBING ===
function allDialogs() {
  return [...document.querySelectorAll("dialog")];
}

function isAnyDialogOpen() {
  return allDialogs().some((dialog) => dialog.open);
}

function closeAllDialogs() {
  for (const dialog of allDialogs()) {
    if (dialog.open) dialog.close();
  }
}

function updateDialogState() {
  root.classList.toggle("has-dialog", isAnyDialogOpen());
}

function showDialog(dialog) {
  dialog.showModal();
  updateDialogState();
}

function focusableInDialog(dialog) {
  const selector =
    "a[href], button:not([disabled]), input:not([disabled]):not([type='hidden']), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex='-1'])";
  return [...dialog.querySelectorAll(selector)].filter((element) => {
    if (element.closest("[hidden]")) return false;
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden") return false;
    return element.getClientRects().length > 0;
  });
}

function bindDialogPlumbing() {
  for (const dialog of allDialogs()) {
    dialog.addEventListener("close", () => {
      updateDialogState();
      syncController?.flushPending();
      renderSyncUi();
    });
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
    dialog.addEventListener("keydown", (event) => {
      if (event.key !== "Tab") return;
      const focusable = focusableInDialog(dialog);
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !dialog.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !dialog.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    });
    for (const button of dialog.querySelectorAll("[data-close-dialog]")) {
      button.addEventListener("click", () => dialog.close());
    }
  }
}

// === ONBOARDING ===
function onboardingPanels() {
  return [...onboardingEl.querySelectorAll("[data-onboarding-step]")];
}

function setOnboardingError(message) {
  const error = qs("#onboarding-error");
  error.textContent = message || "";
  error.hidden = !message;
}

function focusOnboardingHeading() {
  const panel = onboardingPanels().find((item) => !item.hidden);
  const heading = panel?.querySelector("h1");
  if (!heading) return;
  heading.setAttribute("tabindex", "-1");
  heading.focus({ preventScroll: true });
}

function renderOnboardingStep(options = {}) {
  const total = onboarding.replay ? 2 : 3;
  onboarding.step = Math.max(0, Math.min(onboarding.replay ? 1 : 2, onboarding.step));
  onboardingPanels().forEach((panel) => {
    panel.hidden = Number(panel.dataset.onboardingStep) !== onboarding.step;
  });
  qs("#onboarding-step-current").textContent = pad2(onboarding.step + 1);
  qs("#onboarding-step-total").textContent = pad2(total);
  qs("#onboarding-skip").textContent = onboarding.replay ? "Close" : "Skip setup";
  const onboardingSync = qs("#onboarding-sync");
  if (onboardingSync) onboardingSync.hidden = onboarding.replay;
  syncSettingsControls();
  setOnboardingError("");
  const syncError = qs("#onboarding-sync-error");
  if (syncError) {
    syncError.textContent = "";
    syncError.hidden = true;
  }
  if (options.focus !== false) requestAnimationFrame(focusOnboardingHeading);
}

function showOnboarding(options = {}) {
  onboarding = { active: true, replay: Boolean(options.replay), step: 0 };
  appShell.hidden = true;
  onboardingEl.hidden = false;
  document.body.classList.add("is-onboarding");
  renderOnboardingStep();
}

function finishReplay() {
  onboarding.active = false;
  onboarding.replay = false;
  onboardingEl.hidden = true;
  appShell.hidden = false;
  document.body.classList.remove("is-onboarding");
  renderAll();
  requestAnimationFrame(() => qs("#help-btn").focus({ preventScroll: true }));
}

function ensureDefaultCategory(name = "Bookmarks") {
  if (categories.length > 0) return categories[0];
  const cleanName = String(name || "Bookmarks").trim() || "Bookmarks";
  const category = {
    id: generateId(),
    name: cleanName,
    key: normalizeKey(cleanName, new Set()),
  };
  categories.push(category);
  return category;
}

function finishOnboarding(options = {}) {
  const name = qs("#onboarding-link-name").value.trim();
  const rawUrl = qs("#onboarding-link-url").value.trim();
  const categoryName = qs("#onboarding-category").value.trim() || "Bookmarks";

  if (!options.skip && !options.empty) {
    if ((name && !rawUrl) || (!name && rawUrl)) {
      setOnboardingError("Add both a bookmark name and URL, or leave both blank.");
      (!name ? qs("#onboarding-link-name") : qs("#onboarding-link-url")).focus();
      return;
    }
    if (rawUrl) {
      let validUrl;
      try {
        validUrl = normalizeUrl(rawUrl);
      } catch (error) {
        setOnboardingError(error.message);
        qs("#onboarding-link-url").focus();
        return;
      }
      const category = ensureDefaultCategory(categoryName);
      const taken = new Set(
        links.filter((link) => link.categoryId === category.id).map((link) => link.key),
      );
      links.push({
        id: generateId(),
        name,
        url: validUrl,
        categoryId: category.id,
        key: normalizeKey(name, taken),
      });
      currentCategoryId = category.id;
    } else {
      const category = ensureDefaultCategory(categoryName);
      currentCategoryId = category.id;
    }
  } else {
    const category = ensureDefaultCategory(options.skip ? "Bookmarks" : categoryName);
    currentCategoryId = category.id;
  }

  if (!categories.some((category) => category.id === currentCategoryId)) {
    currentCategoryId = categories[0]?.id ?? null;
  }
  ensureKeys();
  settings.onboardingComplete = true;
  saveData();
  saveSettings();
  applySettings();
  onboarding.active = false;
  onboarding.replay = false;
  onboardingEl.hidden = true;
  appShell.hidden = false;
  document.body.classList.remove("is-onboarding");
  syncEngineFromSettings();
  renderAll();
  requestAnimationFrame(() => {
    qs("#category-open").focus({ preventScroll: true });
    showToast(
      links.length > 0 ? "Desk ready. Try a quick key or click a tile." : "Empty sheet ready. Add your first bookmark.",
      2200,
    );
  });
}

// === RESIZE ===
function scheduleBoardCheck() {
  if (resizeFrame) return;
  resizeFrame = requestAnimationFrame(() => {
    resizeFrame = 0;
    if (onboarding.active || appShell.hidden) return;
    const geometry = boardGeometry();
    const activeLinks = getActiveLinks();
    const expandedIndex = activeLinks.findIndex((link) => link.id === expandedLinkId);
    const key =
      activeLinks.length === 0
        ? `empty:${geometry.columns}:${getActiveCategory()?.id ?? "none"}`
        : layoutKeyFor(geometry, activeLinks, expandedIndex);
    if (key !== lastBoardLayoutKey) renderBoard();
  });
}

// === EVENTS ===
function bindEvents() {
  qs("#sync-btn").addEventListener("click", openSyncDialog);
  qs("#settings-btn").addEventListener("click", openSettingsDialog);
  qs("#settings-sync-btn").addEventListener("click", () => {
    settingsDialog.close();
    openSyncDialog();
  });
  qs("#config-btn").addEventListener("click", openConfigDialog);
  qs("#help-btn").addEventListener("click", () => {
    showDialog(helpDialog);
    requestAnimationFrame(() => helpDialog.querySelector("[data-close-dialog]")?.focus());
  });
  qs("#edit-btn").addEventListener("click", toggleEditMode);
  qs("#add-btn").addEventListener("click", () => openLinkDialog());
  qs("#prev-category").addEventListener("click", () => navigateCategory(-1));
  qs("#next-category").addEventListener("click", () => navigateCategory(1));
  qs("#category-open").addEventListener("click", openCategoryDialog);

  boardEl.addEventListener("click", (event) => {
    const control = event.target.closest("[data-action]");
    if (!control) return;
    event.preventDefault();
    const action = control.dataset.action;
    const linkId = control.dataset.linkId;
    if (action === "peek") toggleExpanded(linkId);
    else if (action === "edit") openLinkDialog(links.find((link) => link.id === linkId));
    else if (action === "delete") requestDelete("link", linkId);
    else if (action === "move") moveLink(linkId, Number(control.dataset.dir));
    else if (action === "add-link") openLinkDialog();
    else if (action === "add-category") openCategoryDialog();
  });

  qs("#link-form").addEventListener("submit", (event) => {
    event.preventDefault();
    saveLinkFromForm();
  });
  qs("#link-form").addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      saveLinkFromForm();
    }
  });
  qs("#link-move-up").addEventListener("click", () => {
    const id = qs("#link-id").value;
    moveLink(id, -1, { keepFocusInDialog: true });
    qs("#link-move-up").focus();
  });
  qs("#link-move-down").addEventListener("click", () => {
    const id = qs("#link-id").value;
    moveLink(id, 1, { keepFocusInDialog: true });
    qs("#link-move-down").focus();
  });
  qs("#link-delete").addEventListener("click", () => {
    const id = qs("#link-id").value;
    linkDialog.close();
    requestDelete("link", id);
  });

  qs("#delete-cancel").addEventListener("click", () => {
    pendingDelete = null;
    deleteDialog.close();
  });
  qs("#delete-confirm").addEventListener("click", confirmDelete);

  qs("#category-filter").addEventListener("input", renderCategoryList);
  qs("#category-list").addEventListener("click", (event) => {
    const control = event.target.closest("[data-action]");
    if (!control) return;
    const categoryId = control.dataset.id;
    if (control.dataset.action === "select-category") {
      categoryDialog.close();
      switchCategory(categoryId, { focusMasthead: true });
    } else if (control.dataset.action === "delete-category") {
      categoryDialog.close();
      requestDelete("category", categoryId, true);
    }
  });
  qs("#category-add-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const category = addCategoryFromForm();
    if (!category) return;
    saveData();
    currentCategoryId = category.id;
    expandedLinkId = null;
    saveSettings();
    categoryDialog.close();
    renderAll();
    requestAnimationFrame(() => {
      qs("#category-open").focus({ preventScroll: true });
      showToast(`Created ${category.name} [${category.key}]`, 1500);
    });
  });

  const settingsForm = qs("#settings-form");
  settingsForm.addEventListener("change", (event) => {
    const target = event.target;
    if (target.name === "theme") {
      patchSettings({ theme: target.value });
    } else if (target.name === "launch-mode") {
      patchSettings({ launchMode: target.value }, { launch: true });
    } else if (target.dataset.setting === "showFavorites") {
      patchSettings({ showFavorites: target.checked }, { favorites: true });
    } else if (target.dataset.setting === "amoled") {
      patchSettings({ amoled: target.checked });
    } else if (target.dataset.setting === "keyboardDriven") {
      patchSettings({ keyboardDriven: target.checked });
      showToast(target.checked ? "Keyboard shortcuts on." : "Keyboard shortcuts off.", 1200);
    }
  });

  qs("#onboarding-theme-grid").addEventListener("change", (event) => {
    if (event.target.name !== "onboarding-theme") return;
    patchSettings({ theme: event.target.value });
    syncSettingsControls();
  });
  qs("#onboarding-night").addEventListener("change", (event) => {
    patchSettings({ amoled: event.target.checked });
  });

  const startGoogleSignIn = async (onboardingButton) => {
    const onboardingError = qs("#onboarding-sync-error");
    if (onboardingError) {
      onboardingError.textContent = "";
      onboardingError.hidden = true;
    }
    if (onboardingButton) {
      syncState = { ...syncState, error: "" };
      renderSyncUi();
    }
    await syncController?.signIn();
  };
  qs("#onboarding-google-btn").addEventListener("click", () => startGoogleSignIn(true));
  qs("#sync-google-btn").addEventListener("click", () => startGoogleSignIn(false));

  qs("#sync-now-btn").addEventListener("click", async () => {
    await syncController?.syncNow({ forceApply: true, reason: "manual" });
    if (syncState.status === "idle") showToast("Desk synced.", 1400);
  });
  qs("#sync-signout-btn").addEventListener("click", async () => {
    await syncController?.signOut();
    const confirm = qs("#sync-delete-confirm");
    if (confirm) confirm.hidden = true;
    renderSyncUi();
    showToast("Signed out. Local bookmarks kept.", 1800);
  });
  qs("#sync-delete-btn").addEventListener("click", () => {
    const confirm = qs("#sync-delete-confirm");
    if (!confirm) return;
    confirm.hidden = false;
    qs("#sync-delete-confirm-btn").focus();
  });
  qs("#sync-delete-cancel").addEventListener("click", () => {
    const confirm = qs("#sync-delete-confirm");
    if (confirm) confirm.hidden = true;
    qs("#sync-delete-btn").focus();
  });
  qs("#sync-delete-confirm-btn").addEventListener("click", async () => {
    const deleted = await syncController?.deleteCloud();
    const confirm = qs("#sync-delete-confirm");
    if (confirm) confirm.hidden = true;
    if (deleted) {
      syncMeta.lastSyncedAt = null;
      persistSyncMeta();
      renderSyncUi();
      showToast("Cloud copy deleted. This device is local-only.", 2200);
      qs("#sync-google-btn").focus();
    } else {
      renderSyncUi();
    }
  });

  qs("#onboarding-next-0").addEventListener("click", () => {
    onboarding.step = 1;
    renderOnboardingStep();
  });
  qs("#onboarding-next-1").addEventListener("click", () => {
    if (onboarding.replay) finishReplay();
    else {
      onboarding.step = 2;
      renderOnboardingStep();
    }
  });
  onboardingEl.querySelectorAll("[data-onboarding-back]").forEach((button) => {
    button.addEventListener("click", () => {
      onboarding.step -= 1;
      renderOnboardingStep();
    });
  });
  qs("#onboarding-skip").addEventListener("click", () => {
    if (onboarding.replay) finishReplay();
    else finishOnboarding({ skip: true });
  });
  qs("#onboarding-start-empty").addEventListener("click", () =>
    finishOnboarding({ empty: true }),
  );
  qs("#onboarding-finish").addEventListener("click", () => finishOnboarding());
  for (const id of ["#onboarding-link-name", "#onboarding-link-url", "#onboarding-category"]) {
    qs(id).addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        finishOnboarding();
      }
    });
  }

  qs("#replay-onboarding").addEventListener("click", () => {
    helpDialog.close();
    showOnboarding({ replay: true });
  });

  qs("#config-download").addEventListener("click", downloadConfig);
  qs("#config-copy").addEventListener("click", copyConfig);
  qs("#config-import").addEventListener("click", () =>
    importConfig(qs("#config-text").value),
  );
  qs("#config-file").addEventListener("change", (event) =>
    importConfigFile(event.target.files?.[0]),
  );
  const drop = qs("#config-drop");
  drop.addEventListener("click", () => qs("#config-file").click());
  drop.addEventListener("dragover", (event) => {
    event.preventDefault();
    drop.classList.add("is-dragover");
  });
  drop.addEventListener("dragleave", () => drop.classList.remove("is-dragover"));
  drop.addEventListener("drop", (event) => {
    event.preventDefault();
    drop.classList.remove("is-dragover");
    importConfigFile(event.dataTransfer?.files?.[0]);
  });

  const enginePicker = qs("#engine-picker");
  qs("#engine-menu").addEventListener("click", (event) => {
    const option = event.target.closest(".engine-option");
    if (!option) return;
    setSearchEngine(option.dataset.name, option.dataset.value);
    enginePicker.open = false;
    qs("#search-input").focus();
  });
  document.addEventListener("click", (event) => {
    if (enginePicker.open && !enginePicker.contains(event.target)) enginePicker.open = false;
  });

  const observer = new ResizeObserver(scheduleBoardCheck);
  observer.observe(boardEl);
  window.addEventListener("resize", scheduleBoardCheck);
}

// === KEYBOARD CONTEXT ===
function searchAllLinks(query) {
  const needle = String(query || "").toLowerCase();
  return links
    .filter(
      (link) =>
        link.name.toLowerCase().includes(needle) || link.url.toLowerCase().includes(needle),
    )
    .map((link) => ({
      ...link,
      categoryName: categories.find((category) => category.id === link.categoryId)?.name || "",
    }));
}

const appContext = {
  searchEngines: SEARCH_ENGINES,
  get isEditMode() {
    return isEditMode;
  },
  isKeyboardDriven: () => settings.keyboardDriven !== false,
  isOnboardingActive: () => onboarding.active,
  isAnyDialogOpen,
  getCategoryByKey: (key) =>
    categories.find((category) => String(category.key || "").toUpperCase() === String(key).toUpperCase()),
  getLinkByKey: (categoryId, key) =>
    links.find(
      (link) =>
        link.categoryId === categoryId &&
        String(link.key || "").toUpperCase() === String(key).toUpperCase(),
    ),
  getFavoriteLink: (digit) => links.find((link) => Number(link.favorite) === Number(digit)),
  searchAllLinks,
  switchCategory: (categoryId) => switchCategory(categoryId, { focusMasthead: true }),
  navigateCategory,
  openCategoryDialog,
  openSettingsDialog,
  openAddLinkModal: () => openLinkDialog(),
  toggleEditMode,
  toggleHelpModal: () => {
    if (helpDialog.open) helpDialog.close();
    else showDialog(helpDialog);
  },
  openHelp: () => showDialog(helpDialog),
  closeHelp: () => helpDialog.close(),
  collapseExpanded: () => {
    if (!expandedLinkId) return false;
    const linkId = expandedLinkId;
    expandedLinkId = null;
    renderBoard();
    const peek = boardEl.querySelector(`[data-focus="peek:${CSS.escape(linkId)}"]`);
    peek?.focus({ preventScroll: true });
    return true;
  },
  setSearchEngine,
  getCurrentEngineUrl,
  launchLink: (link, options = {}) => launchLink(link, options),
  launchSearch: (url, options = {}) => {
    const newTab = options.newTab || settings.launchMode === "new";
    launchTarget(url, { newTab });
  },
  showHud: showToast,
  flashLinkCard: (linkId) => {
    const tile = boardEl.querySelector(`.tile[data-link-id="${CSS.escape(linkId)}"]`);
    if (!tile) return;
    tile.classList.add("is-launching");
    window.setTimeout(() => tile.classList.remove("is-launching"), 420);
  },
  shouldUseNewTab,
  getLaunchMode: () => settings.launchMode,
};

// === INIT ===
function init() {
  bindDialogPlumbing();
  bindEvents();
  const hadSavedSettings = loadSettings();
  const hadData = loadData();
  loadSyncMeta({ hadExisting: hadSavedSettings || hadData });
  lastDataSnapshot = captureDataSnapshot();
  lastSettingsSnapshot = captureSyncedSettings();
  applySettings();

  if (settings.onboardingComplete === false) {
    showOnboarding();
  } else if (settings.onboardingComplete === true) {
    appShell.hidden = false;
  } else if (hadData) {
    settings.onboardingComplete = true;
    saveSettings();
    appShell.hidden = false;
  } else {
    settings.onboardingComplete = false;
    saveSettings();
    showOnboarding();
  }

  syncEngineFromSettings();
  syncSettingsControls();
  renderAll();
  keyboardEngine = new KeyboardEngine(appContext);
  if (!onboarding.active) {
    requestAnimationFrame(scheduleBoardCheck);
  }

  syncController = new SyncController({
    getEnvelope: buildLocalEnvelope,
    applyEnvelope: applySyncedEnvelope,
    onSynced: handleSynced,
    onStateChange: (state) => {
      syncState = state;
      renderSyncUi();
    },
    canApply: () => !allDialogs().some((dialog) => dialog.open && dialog.id !== "sync-dialog"),
  });
  renderSyncUi();
  syncController.start();
}

init();
