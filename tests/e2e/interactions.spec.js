import { expect, test } from "@playwright/test";
import { openSeeded } from "./helpers.js";

async function mockExternal(context) {
  await context.route("https://github.com/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/html",
      body: "<!doctype html><title>Mock GitHub</title><h1>GitHub</h1>",
    }),
  );
  await context.route("https://youtube.com/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/html",
      body: "<!doctype html><title>Mock YouTube</title><h1>YouTube</h1>",
    }),
  );
  await context.route("https://codeberg.org/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/html",
      body: "<!doctype html><title>Mock Codeberg</title><h1>Codeberg</h1>",
    }),
  );
  await context.route("https://reddit.com/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/html",
      body: "<!doctype html><title>Mock Reddit</title><h1>Reddit</h1>",
    }),
  );
}

test.describe("pointer and keyboard actions", () => {
  test("clicking a tile opens it in the same window and Back returns to the desk", async ({
    page,
  }) => {
    await mockExternal(page.context());
    await openSeeded(page);
    await page.locator('[data-focus="cover:9"]').click();
    await page.waitForURL("https://github.com/");
    await expect(page).toHaveTitle("Mock GitHub");
    await page.goBack();
    await expect(page.locator("#app-shell")).toBeVisible();
    await expect(page.locator("#category-name")).toHaveText("Development");
  });

  test("Peek exposes Open, New tab, and Edit; New tab opens a separate page", async ({
    page,
    context,
  }) => {
    await mockExternal(context);
    await openSeeded(page);
    await page.locator('[data-focus="peek:9"]').click();
    const expanded = page.locator(".tile--expanded");
    await expect(expanded.locator(".expanded-actions")).toBeVisible();
    await expect(expanded.locator(".expanded-actions")).toContainText("Open");
    await expect(expanded.locator(".expanded-actions")).toContainText("New tab");
    await expect(expanded.locator(".expanded-actions")).toContainText("Edit");

    const [popup] = await Promise.all([
      context.waitForEvent("page"),
      expanded.locator('[data-focus="newtab:9"]').click(),
    ]);
    await popup.waitForLoadState();
    expect(popup.url()).toBe("https://github.com/");
    await popup.close();
    await expect(page.locator(".tile--expanded")).toBeVisible();
  });

  test("global shortcuts remain available without stealing Space or Enter from controls", async ({
    page,
  }) => {
    await openSeeded(page);
    await expect(page.locator("#category-name")).toHaveText("Development");

    await page.keyboard.press("h");
    await expect(page.locator("#category-name")).toHaveText("Study");
    await page.keyboard.press("l");
    await expect(page.locator("#category-name")).toHaveText("Development");

    await page.keyboard.press("/");
    await expect(page.locator("#search-input")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator("#search-input")).not.toBeFocused();

    await page.keyboard.press("?");
    await expect(page.locator("#help-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#help-dialog")).toBeHidden();

    await page.keyboard.press("+");
    await expect(page.locator("#link-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#link-dialog")).toBeHidden();

    await page.keyboard.press("Control+e");
    await expect(page.locator("#edit-btn")).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Control+e");
    await expect(page.locator("#edit-btn")).toHaveAttribute("aria-pressed", "false");

    await page.keyboard.press("Control+,");
    await expect(page.locator("#settings-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#settings-dialog")).toBeHidden();
  });

  test("plain link keys launch from the active shelf and missed keys do not poison the next launch", async ({
    page,
  }) => {
    await mockExternal(page.context());
    await openSeeded(page);
    await expect(page.locator("#category-name")).toHaveText("Development");
    await page.keyboard.press("z");
    await expect(page.locator("#toast")).toContainText("No bookmark on Z");
    await page.keyboard.press("g");
    await page.waitForURL("https://github.com/");
    await expect(page).toHaveTitle("Mock GitHub");
  });

  test("Shift plus shelf key switches shelf without focus jump, then a link key launches", async ({
    page,
  }) => {
    await mockExternal(page.context());
    await openSeeded(page);
    await expect(page.locator("#category-name")).toHaveText("Development");
    await page.keyboard.press("Shift+S");
    await expect(page.locator("#category-name")).toHaveText("Social");
    await expect(page.locator("#category-open")).not.toBeFocused();
    await page.keyboard.press("r");
    await page.waitForURL("https://reddit.com/");
    await expect(page).toHaveTitle("Mock Reddit");
  });

  test("Shift plus favorite digit opens a new tab while the desk stays put", async ({
    page,
    context,
  }) => {
    await mockExternal(context);
    await openSeeded(page);
    const [popup] = await Promise.all([
      context.waitForEvent("page"),
      page.keyboard.press("Shift+2"),
    ]);
    await popup.waitForLoadState();
    expect(popup.url()).toBe("https://youtube.com/");
    await popup.close();
    await expect(page.locator("#category-name")).toHaveText("Development");
    await expect(page).toHaveURL(/127\.0\.0\.1/);
  });

  test("search bangs change engine and Enter runs the chosen web search", async ({ page }) => {
    await mockExternal(page.context());
    await page.route("https://github.com/search**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html",
        body: "<!doctype html><title>Mock search</title>",
      }),
    );
    await openSeeded(page);
    await page.keyboard.press("/");
    await page.locator("#search-input").fill(":gh");
    await expect(page.locator("#search-suggestions")).toBeVisible();
    await expect(page.locator("#search-suggestions")).toContainText("GitHub search");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(page.locator("#selected-engine-text")).toHaveText("GitHub");
    await expect(page.locator("#search-input")).toHaveValue("");

    await page.locator("#search-input").fill("bento grid");
    await page.keyboard.press("Enter");
    await page.waitForURL(/github\.com\/search\?q=bento(\+|%20)grid/);
    await expect(page).toHaveTitle("Mock search");
  });

  test("link suggestions work from the keyboard and the input stays usable after closing", async ({
    page,
  }) => {
    await mockExternal(page.context());
    await openSeeded(page);
    await page.locator("#search-input").click();
    await page.locator("#search-input").fill("github");
    await expect(page.locator("#search-suggestions")).toContainText("GitHub");
    await expect(page.locator("#search-suggestions")).toContainText("Development");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Escape");
    await expect(page.locator("#search-suggestions")).toBeHidden();
    await expect(page.locator("#search-input")).toHaveValue("github");
    await page.locator("#search-input").fill("codeberg");
    await expect(page.locator("#search-suggestions")).toContainText("Codeberg");
    const [popup] = await Promise.all([
      page.context().waitForEvent("page"),
      page.locator("#search-suggestions .suggestion-item").first().click({ modifiers: ["Control"] }),
    ]);
    await popup.waitForLoadState();
    expect(popup.url()).toBe("https://codeberg.org/");
  });

  test("search Escape closes expanded peek only after suggestions are closed", async ({ page }) => {
    await openSeeded(page);
    await page.locator('[data-focus="peek:9"]').click();
    await expect(page.locator(".tile--expanded")).toBeVisible();
    await page.locator("#search-input").click();
    await page.locator("#search-input").fill("git");
    await expect(page.locator("#search-suggestions")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#search-suggestions")).toBeHidden();
    await expect(page.locator(".tile--expanded")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".tile--expanded")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.locator("#search-input")).not.toBeFocused();
  });
});
