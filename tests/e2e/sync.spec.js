import { expect, test } from "@playwright/test";
import {
  emptySyncEnvelope,
  mergeSyncEnvelopes,
  sanitizeSyncEnvelope,
  syncEnvelopesEqual,
} from "../../src/sync.js";
import {
  blockFavicons,
  demoCategories,
  demoLinks,
  demoUser,
  makeAuthSession,
  makeSeed,
  mockIdentityRoutes,
  openSeeded,
  openWithAuth,
} from "./helpers.js";

function makeEnvelope({
  settings = {},
  settingTimes = {},
  categories = [],
  links = [],
  tombstones = {},
  categoryOrder,
  categoryOrderUpdatedAt = 0,
  linkOrders = {},
  linkOrderUpdatedAt = {},
  schema = 1,
} = {}) {
  return sanitizeSyncEnvelope({
    schema,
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

function createSyncBackend({ cloud = null } = {}) {
  const state = {
    cloud,
    requests: [],
    attempts: 0,
    deletes: 0,
    failNext: 0,
  };
  return {
    state,
    async install(context) {
      await context.route("**/api/sync", async (route) => {
        const request = route.request();
        if (request.method() === "DELETE") {
          state.deletes += 1;
          state.cloud = null;
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ deleted: true }),
          });
          return;
        }
        if (request.method() !== "POST") {
          await route.continue();
          return;
        }
        state.attempts += 1;
        if (state.failNext > 0) {
          state.failNext -= 1;
          await route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ error: "Cloud busy. Try again." }),
          });
          return;
        }
        const body = request.postDataJSON();
        const incoming = sanitizeSyncEnvelope(body.envelope);
        state.requests.push(incoming);
        const current = state.cloud ?? emptySyncEnvelope();
        const merged = mergeSyncEnvelopes(current, incoming);
        const changed = !state.cloud || !syncEnvelopesEqual(merged, state.cloud);
        state.cloud = merged;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            envelope: merged,
            etag: `"${state.requests.length}"`,
            changed,
          }),
        });
      });
    },
  };
}

async function openSyncPanel(page) {
  const headerButton = page.locator("#sync-btn");
  if (await headerButton.isVisible()) {
    await headerButton.click();
  } else {
    await page.locator("#settings-btn").click();
    await page.locator("#settings-sync-btn").click();
  }
  await expect(page.locator("#sync-dialog")).toBeVisible();
}

function cloudEnvelope() {
  return makeEnvelope({
    settings: { theme: "mint", launchMode: "new" },
    settingTimes: { theme: 1000, launchMode: 1000 },
    categories: [
      { id: "social", name: "Social", key: "S", updatedAt: 1000 },
      { id: "ai", name: "AI", key: "A", updatedAt: 1000 },
    ],
    links: [
      {
        id: "reddit",
        name: "Reddit",
        url: "https://reddit.com",
        categoryId: "social",
        key: "R",
        updatedAt: 1000,
      },
      {
        id: "gemini",
        name: "Gemini",
        url: "https://gemini.google.com/app",
        categoryId: "ai",
        key: "G",
        updatedAt: 1000,
      },
    ],
    categoryOrder: ["social", "ai"],
    categoryOrderUpdatedAt: 1000,
    linkOrders: { social: ["reddit"], ai: ["gemini"] },
    linkOrderUpdatedAt: { social: 1000, ai: 1000 },
  });
}

test.describe("cloud sync", () => {
  test("onboarding offers Google restore before manual setup", async ({ page, context }) => {
    await mockIdentityRoutes(context);
    const sync = createSyncBackend();
    await sync.install(context);
    await blockFavicons(page);
    await page.goto("/");
    await expect(page.locator("#onboarding")).toBeVisible();
    await expect(page.locator("#onboarding-sync")).toBeVisible();
    await expect(page.locator("#onboarding-google-btn")).toContainText("Continue with Google");
    await Promise.all([
      page.waitForURL(/\/\.netlify\/identity\/authorize\?provider=google/),
      page.locator("#onboarding-google-btn").click(),
    ]);
    await expect(page).toHaveTitle("Google auth");
    expect(sync.state.attempts).toBe(0);
  });

  test("signed-out sync modal stays local and starts OAuth only on request", async ({
    page,
    context,
  }) => {
    await mockIdentityRoutes(context);
    const sync = createSyncBackend();
    await sync.install(context);
    await openSeeded(page);
    await openSyncPanel(page);
    const dialog = page.locator("#sync-dialog");
    await expect(dialog.locator("#sync-signed-out")).toBeVisible();
    await expect(dialog.locator("#sync-signed-in")).toBeHidden();
    await expect(dialog.locator("#sync-google-btn")).toBeFocused();
    await expect(dialog.locator("#sync-google-btn")).toContainText("Continue with Google");
    expect(sync.state.attempts).toBe(0);
    for (let index = 0; index < 6; index += 1) {
      await page.keyboard.press("Tab");
      const inside = await page.evaluate(() =>
        document.querySelector("#sync-dialog").contains(document.activeElement),
      );
      expect(inside).toBe(true);
    }
    await Promise.all([
      page.waitForURL(/\/\.netlify\/identity\/authorize\?provider=google/),
      dialog.locator("#sync-google-btn").click(),
    ]);
    await expect(page).toHaveTitle("Google auth");
  });

  test("sync modal reports when Google sign-in is not enabled", async ({ page, context }) => {
    await context.route("**/.netlify/identity/settings", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          autoconfirm: false,
          disable_signup: false,
          external: { google: false },
        }),
      }),
    );
    await openSeeded(page);
    await openSyncPanel(page);
    await page.locator("#sync-google-btn").click();
    await expect(page.locator("#sync-error")).toContainText("not enabled");
    await expect(page).toHaveURL(/127\.0\.0\.1:4174\/$/);
  });

  test("new device signed in with Google restores cloud desk and skips onboarding", async ({
    page,
    context,
  }) => {
    await mockIdentityRoutes(context);
    const sync = createSyncBackend({ cloud: cloudEnvelope() });
    await sync.install(context);
    await openWithAuth(page, { seed: {} });
    await expect(page.locator("#app-shell")).toBeVisible();
    await expect(page.locator("#onboarding")).toBeHidden();
    await expect(page.locator("#category-name")).toHaveText("Social");
    await expect(page.locator(".tile-name")).toHaveText(["Reddit"]);
    await expect(page.locator(".tile-hit")).toHaveAttribute("target", "_blank");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "moss");
    await expect(page.locator("#sync-btn")).toHaveAttribute("data-status", "idle");

    await page.locator("#category-open").click();
    await expect(page.locator("#category-list .category-row")).toHaveCount(2);
    await expect(page.locator("#category-list")).toContainText("AI");
    await page.keyboard.press("Escape");

    expect(sync.state.requests).toHaveLength(1);
    expect(sync.state.requests[0].tombstones).toEqual({ categories: {}, links: {} });
    expect(sync.state.cloud.links.map((item) => item.name).sort()).toEqual(["Gemini", "Reddit"]);
    const stored = await page.evaluate(() => ({
      settings: JSON.parse(localStorage.getItem("nuwii_settings")),
      meta: JSON.parse(localStorage.getItem("nuwii_sync")),
    }));
    expect(stored.settings.onboardingComplete).toBe(true);
    expect(stored.meta.lastSyncedAt).toBeGreaterThan(0);
  });

  test("OAuth callback hash authenticates, syncs, and clears the hash", async ({
    page,
    context,
  }) => {
    await mockIdentityRoutes(context);
    await context.route("**/.netlify/identity/user", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: demoUser.id,
          email: demoUser.email,
          created_at: "2026-01-01T00:00:00.000Z",
          updated_at: "2026-01-01T00:00:00.000Z",
          confirmed_at: "2026-01-01T00:00:00.000Z",
          user_metadata: { full_name: demoUser.name },
          app_metadata: { provider: "google" },
        }),
      }),
    );
    const sync = createSyncBackend({ cloud: cloudEnvelope() });
    await sync.install(context);
    const session = makeAuthSession(demoUser);
    await blockFavicons(page);
    await page.goto(
      `/#access_token=${session.jwt}&refresh_token=refresh-callback&expires_in=3600&expires_at=${
        session.storage.token.expires_at / 1000
      }&token_type=bearer`,
    );
    await expect(page.locator("#app-shell")).toBeVisible();
    await expect(page.locator("#onboarding")).toBeHidden();
    await expect(page.locator("#category-name")).toHaveText("Social");
    await expect(page.locator(".tile-name")).toHaveText(["Reddit"]);
    await expect.poll(() => sync.state.requests.length).toBeGreaterThanOrEqual(1);
    expect(new URL(page.url()).hash).toBe("");
  });

  test("existing desk merges with cloud, auto-pushes edits, and syncs tombstones", async ({
    page,
    context,
  }) => {
    await mockIdentityRoutes(context);
    const cloud = makeEnvelope({
      categories: [{ id: "reading", name: "Reading", key: "R", updatedAt: 500 }],
      links: [
        {
          id: "cloud-note",
          name: "Cloud Note",
          url: "https://example.com/note",
          categoryId: "reading",
          key: "C",
          updatedAt: 500,
        },
      ],
      categoryOrder: ["reading"],
      categoryOrderUpdatedAt: 500,
      linkOrders: { reading: ["cloud-note"] },
      linkOrderUpdatedAt: { reading: 500 },
    });
    const sync = createSyncBackend({ cloud });
    await sync.install(context);
    await openWithAuth(page, { seed: makeSeed() });
    await expect(page.locator("#app-shell")).toBeVisible();
    await expect(page.locator("#category-name")).toHaveText("Development");
    await expect.poll(() => sync.state.requests.length).toBeGreaterThanOrEqual(1);

    await page.locator("#category-open").click();
    await expect(page.locator("#category-list .category-row")).toHaveCount(4);
    await expect(page.locator("#category-list")).toContainText("Reading");
    await page.keyboard.press("Escape");

    await page.locator("#add-btn").click();
    await page.locator("#link-name").fill("Synced Pin");
    await page.locator("#link-url").fill("example.com/synced");
    await page.locator("#link-submit").click();
    await expect(page.locator(".tile-name", { hasText: "Synced Pin" })).toBeVisible();
    await expect.poll(() => sync.state.requests.length).toBeGreaterThanOrEqual(2);
    const addedRequest = sync.state.requests.at(-1);
    const addedLink = addedRequest.links.find((item) => item.name === "Synced Pin");
    expect(addedLink).toBeTruthy();
    expect(addedRequest.links.some((item) => item.name === "Cloud Note")).toBe(true);
    await expect(page.locator("#sync-btn")).toHaveAttribute("data-status", "idle");

    await page.keyboard.press("Control+e");
    await page.locator(`[data-focus="cover:${addedLink.id}"]`).click();
    await page.locator("#link-delete").click();
    await page.locator("#delete-confirm").click();
    await expect(page.locator(".tile-name", { hasText: "Synced Pin" })).toHaveCount(0);
    await expect.poll(() => sync.state.requests.length).toBeGreaterThanOrEqual(3);
    const deleteRequest = sync.state.requests.at(-1);
    expect(deleteRequest.tombstones.links[addedLink.id]).toBeGreaterThan(0);
    expect(deleteRequest.links.some((item) => item.id === addedLink.id)).toBe(false);
  });

  test("reordering a bookmark syncs the new link order", async ({ page, context }) => {
    await mockIdentityRoutes(context);
    const sync = createSyncBackend();
    await sync.install(context);
    await openWithAuth(page, { seed: makeSeed() });
    await expect.poll(() => sync.state.requests.length).toBeGreaterThanOrEqual(1);

    await page.keyboard.press("Control+e");
    await page.locator('[data-focus="cover:9"]').click();
    await page.locator("#link-move-down").click();
    await expect.poll(() => sync.state.requests.length).toBeGreaterThanOrEqual(2);
    const movedRequest = sync.state.requests.at(-1);
    expect(movedRequest.linkOrders.category3.slice(0, 2)).toEqual(["10", "9"]);
    expect(movedRequest.linkOrderUpdatedAt.category3).toBeGreaterThan(1);
    await page.keyboard.press("Escape");
  });

  test("manual sync applies remote edits and preference changes", async ({ page, context }) => {
    await mockIdentityRoutes(context);
    const sync = createSyncBackend();
    await sync.install(context);
    await openWithAuth(page, { seed: makeSeed() });
    await expect.poll(() => sync.state.requests.length).toBeGreaterThanOrEqual(1);

    const developmentLinks = demoLinks
      .filter((link) => link.categoryId === "category3")
      .map((link) => link.id);
    const remote = makeEnvelope({
      settings: { theme: "sky" },
      settingTimes: { theme: 5000 },
      categories: [{ id: "category3", name: "Development", key: "D", updatedAt: 5000 }],
      links: [
        {
          id: "remote-read",
          name: "Remote Read",
          url: "https://example.com/remote",
          categoryId: "category3",
          key: "Q",
          updatedAt: 5000,
        },
      ],
      categoryOrder: demoCategories.map((category) => category.id),
      categoryOrderUpdatedAt: 5000,
      linkOrders: { category3: [...developmentLinks, "remote-read"] },
      linkOrderUpdatedAt: { category3: 5000 },
    });
    sync.state.cloud = mergeSyncEnvelopes(sync.state.cloud, remote);

    await openSyncPanel(page);
    await expect(page.locator("#sync-email")).toHaveText(demoUser.email);
    await expect(page.locator("#sync-status-chip")).toHaveText("Synced");
    await page.locator("#sync-now-btn").click();
    await expect(page.locator("#sync-error")).toBeHidden();
    await expect(page.locator("#sync-status-chip")).toHaveText("Synced");
    await expect(page.locator(".tile-name", { hasText: "Remote Read" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "pond");
    await expect(page.locator("#sync-local-count")).toContainText("16 bookmarks");
  });

  test("failed sync stays local, shows the error, and succeeds on retry", async ({
    page,
    context,
  }) => {
    await mockIdentityRoutes(context);
    const sync = createSyncBackend();
    await sync.install(context);
    await openWithAuth(page, { seed: makeSeed() });
    await expect.poll(() => sync.state.requests.length).toBeGreaterThanOrEqual(1);
    const attemptsAfterStartup = sync.state.attempts;

    sync.state.failNext = 1;
    await page.locator("#add-btn").click();
    await page.locator("#link-name").fill("Retry Pin");
    await page.locator("#link-url").fill("example.com/retry");
    await page.locator("#link-submit").click();
    await expect.poll(() => sync.state.attempts).toBeGreaterThan(attemptsAfterStartup);
    await expect(page.locator("#sync-btn")).toHaveAttribute("data-status", "error");

    await openSyncPanel(page);
    await expect(page.locator("#sync-error")).toContainText("Cloud busy");
    await expect(page.locator("#sync-status-chip")).toHaveText("Retry");
    await page.locator("#sync-now-btn").click();
    await expect(page.locator("#sync-error")).toBeHidden();
    await expect(page.locator("#sync-status-chip")).toHaveText("Synced");
    expect(
      sync.state.cloud.links.some((item) => item.name === "Retry Pin"),
    ).toBe(true);
  });

  test("sign out keeps local bookmarks and stops syncing", async ({ page, context }) => {
    await mockIdentityRoutes(context);
    const sync = createSyncBackend();
    await sync.install(context);
    await openWithAuth(page, { seed: makeSeed() });
    await expect.poll(() => sync.state.requests.length).toBeGreaterThanOrEqual(1);
    await openSyncPanel(page);
    await expect(page.locator("#sync-account-name")).toHaveText(demoUser.name);
    await page.locator("#sync-signout-btn").click();
    await expect(page.locator("#sync-signed-out")).toBeVisible();
    await expect(page.locator("#sync-signed-in")).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(page.locator(".tile[data-link-id]")).not.toHaveCount(0);

    const attemptsAfterSignOut = sync.state.attempts;
    await page.locator("#add-btn").click();
    await page.locator("#link-name").fill("Local Only");
    await page.locator("#link-url").fill("example.com/local");
    await page.locator("#link-submit").click();
    await expect(page.locator(".tile-name", { hasText: "Local Only" })).toBeVisible();
    await page.waitForTimeout(1000);
    expect(sync.state.attempts).toBe(attemptsAfterSignOut);
  });

  test("delete cloud copy confirms, signs out, and keeps local bookmarks", async ({
    page,
    context,
  }) => {
    await mockIdentityRoutes(context);
    const sync = createSyncBackend();
    await sync.install(context);
    await openWithAuth(page, { seed: makeSeed() });
    await expect.poll(() => sync.state.requests.length).toBeGreaterThanOrEqual(1);
    await openSyncPanel(page);
    await page.locator("#sync-delete-btn").click();
    await expect(page.locator("#sync-delete-confirm")).toBeVisible();
    await page.locator("#sync-delete-cancel").click();
    await expect(page.locator("#sync-delete-confirm")).toBeHidden();
    expect(sync.state.deletes).toBe(0);

    await page.locator("#sync-delete-btn").click();
    await page.locator("#sync-delete-confirm-btn").click();
    await expect(page.locator("#sync-signed-out")).toBeVisible();
    await expect(page.locator("#sync-signed-in")).toBeHidden();
    expect(sync.state.deletes).toBe(1);
    expect(sync.state.cloud).toBeNull();
    await page.keyboard.press("Escape");
    await expect(page.locator(".tile[data-link-id]")).not.toHaveCount(0);
    await expect(page.locator("#sync-btn")).toHaveAttribute("data-status", "local");
  });
});
