import fs from "node:fs";
import { expect, test } from "@playwright/test";
import {
  blockFavicons,
  demoCategories,
  demoLinks,
  makeSeed,
  openSeeded,
} from "./helpers.js";

test.describe("bookmark and shelf editing", () => {
  test("add link validates URLs, adds the tile, and persists", async ({ page }) => {
    await openSeeded(page);
    const before = await page.locator(".tile[data-link-id]").count();
    await page.locator("#add-btn").click();
    await expect(page.locator("#link-dialog")).toBeVisible();
    await page.locator("#link-name").fill("Local Notes");
    await page.locator("#link-url").fill("javascript:alert(1)");
    await page.locator("#link-submit").click();
    await expect(page.locator("#link-error")).toContainText("Only http and https");
    await expect(page.locator("#link-dialog")).toBeVisible();

    await page.locator("#link-url").fill("notion.so/notes?page=1");
    await page.locator("#link-fav").fill("8");
    await page.locator("#link-submit").click();
    await expect(page.locator("#link-dialog")).toBeHidden();
    await expect(page.locator(".tile[data-link-id]")).toHaveCount(before + 1);
    const tile = page.locator(".tile[data-link-id]").filter({ hasText: "Local Notes" });
    await expect(tile.locator(".tile-hit")).toHaveAttribute(
      "href",
      "https://notion.so/notes?page=1",
    );
    await expect(tile.locator(".tile-fav")).toContainText("8");

    await page.locator("#add-btn").click();
    await page.locator("#link-name").fill("Bad secret");
    await page.locator("#link-url").fill("mailto:test@example.com");
    await page.locator("#link-submit").click();
    await expect(page.locator("#link-error")).toContainText("Only http and https");
    await page.keyboard.press("Escape");

    await page.reload();
    await expect(page.locator(".tile-name", { hasText: "Local Notes" })).toBeVisible();
  });

  test("edit mode opens the editor; move, save, cancel-delete, and confirm-delete work", async ({
    page,
  }) => {
    await openSeeded(page);
    await page.keyboard.press("Control+e");
    await expect(page.locator("#edit-btn")).toHaveAttribute("aria-pressed", "true");
    await page.locator('[data-focus="cover:9"]').click();
    await expect(page.locator("#link-dialog")).toBeVisible();
    await expect(page.locator("#link-dialog-title")).toHaveText("Edit bookmark");
    await expect(page.locator("#link-edit-actions")).toBeVisible();
    await expect(page.locator("#link-move-up")).toBeDisabled();
    await expect(page.locator("#link-move-down")).toBeEnabled();

    await page.locator("#link-move-down").click();
    await page.locator("#link-name").fill("GitHub HQ");
    await page.locator("#link-submit").click();
    await expect(page.locator("#link-dialog")).toBeHidden();
    const names = await page.locator(".tile-name").allTextContents();
    expect(names.slice(0, 2)).toEqual(["Codeberg", "GitHub HQ"]);

    await page.locator(".tile", { hasText: "GitHub HQ" }).locator(".tile-peek").click();
    await page.locator(".tile--expanded .expanded-actions button", { hasText: "Edit" }).click();
    await page.locator("#link-delete").click();
    await expect(page.locator("#delete-dialog")).toBeVisible();
    await page.locator("#delete-cancel").click();
    await expect(page.locator("#delete-dialog")).toBeHidden();
    await expect(page.locator(".tile--expanded .expanded-name")).toHaveText("GitHub HQ");

    await page.locator(".tile--expanded .expanded-actions button", { hasText: "Edit" }).click();
    await page.locator("#link-delete").click();
    await page.locator("#delete-confirm").click();
    await expect(page.locator("#delete-dialog")).toBeHidden();
    await expect(page.locator(".tile-name", { hasText: "GitHub HQ" })).toHaveCount(0);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("nuwii_links")));
    expect(stored.some((link) => link.name === "GitHub HQ")).toBe(false);
  });

  test("deleting a shelf requires confirmation, removes its links, and keeps the desk usable", async ({
    page,
  }) => {
    await openSeeded(page);
    await page.keyboard.press("Control+e");
    await page.locator("#category-open").click();
    const studyRow = page.locator(".category-row").filter({ hasText: "Study" });
    await studyRow.locator(".category-row-delete").click();
    await expect(page.locator("#category-dialog")).toBeHidden();
    await expect(page.locator("#delete-dialog")).toBeVisible();
    await expect(page.locator("#delete-message")).toContainText("3 links");
    await page.locator("#delete-confirm").click();
    await page.locator("#category-dialog").waitFor({ state: "visible" });
    await expect(page.locator("#category-list")).not.toContainText("Study");
    await page.keyboard.press("Escape");
    await expect(page.locator("#category-name")).toHaveText("Development");
    const stored = await page.evaluate(() => ({
      categories: JSON.parse(localStorage.getItem("nuwii_categories")),
      links: JSON.parse(localStorage.getItem("nuwii_links")),
    }));
    expect(stored.categories).toHaveLength(2);
    expect(stored.links).toHaveLength(12);
    await expect(page.locator(".tile[data-link-id]")).toHaveCount(7);
  });

  test("export downloads valid JSON and import replaces data, filters bad links, and reports bad JSON", async ({
    page,
  }) => {
    await openSeeded(page);
    await page.locator("#config-btn").click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.locator("#config-download").click(),
    ]);
    expect(download.suggestedFilename()).toBe("nuwii.config.json");
    const path = await download.path();
    const exported = JSON.parse(fs.readFileSync(path, "utf8"));
    expect(exported.categories).toHaveLength(3);
    expect(exported.links).toHaveLength(15);
    expect(exported.settings.launchMode).toBe("same");
    await expect(page.locator("#config-stats")).toContainText("15");

    const imported = {
      version: "2.0",
      settings: { theme: "sky", launchMode: "new", onboardingComplete: false },
      categories: [{ id: "c1", name: "Imported", key: "I" }],
      links: [
        {
          id: "l1",
          name: "Example",
          url: "example.org",
          categoryId: "c1",
          key: "E",
          favorite: 7,
        },
        {
          id: "bad",
          name: "Unsafe",
          url: "javascript:alert(1)",
          categoryId: "c1",
          key: "U",
        },
        {
          id: "orphan",
          name: "Orphan",
          url: "https://orphan.example",
          categoryId: "missing",
          key: "O",
        },
      ],
    };
    await page.locator(".config-paste summary").click();
    await page.locator("#config-text").fill(JSON.stringify(imported));
    await page.locator("#config-import").click();
    await expect(page.locator("#config-dialog")).toBeHidden();
    await expect(page.locator("#category-name")).toHaveText("Imported");
    await expect(page.locator(".tile-name")).toHaveText("Example");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "sky");
    await expect(page.locator(".tile-hit")).toHaveAttribute("target", "_blank");

    await page.locator("#config-btn").click();
    await page.locator("#config-text").fill("{bad json");
    await page.locator("#config-import").click();
    await expect(page.locator("#toast")).toContainText("Import failed");
    await expect(page.locator("#config-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#category-name")).toHaveText("Imported");
  });

  test("corrupt storage and unsafe stored URLs do not crash or render", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await blockFavicons(page);
    await page.goto("/");
    await page.evaluate(() => {
      localStorage.clear();
      localStorage.setItem(
        "nuwii_categories",
        JSON.stringify([{ id: "safe", name: "Safe", key: "S" }]),
      );
      localStorage.setItem(
        "nuwii_links",
        JSON.stringify([
          { id: "good", name: "Good", url: "https://example.com", categoryId: "safe", key: "G" },
          {
            id: "bad",
            name: "Bad",
            url: "javascript:alert(1)",
            categoryId: "safe",
            key: "B",
          },
        ]),
      );
      localStorage.setItem(
        "nuwii_settings",
        JSON.stringify({ onboardingComplete: true, lastActiveCategoryId: "safe" }),
      );
    });
    await page.reload();
    await expect(page.locator("#app-shell")).toBeVisible();
    await expect(page.locator(".tile-name")).toHaveText(["Good"]);
    await expect(page.locator(".tile-hit")).toHaveAttribute("href", "https://example.com");

    await page.evaluate(() => localStorage.setItem("nuwii_links", "{not json"));
    await page.reload();
    await expect(page.locator("#app-shell")).toBeVisible();
    await expect(page.locator(".tile--empty")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("old configs keep working and derive missing launcher keys", async ({ page }) => {
    const legacy = {
      ...makeSeed({
        categories: demoCategories,
        links: demoLinks,
        settings: {
          theme: "lavender",
          launchMode: undefined,
          onboardingComplete: undefined,
          showFavorites: undefined,
          visibleWidgets: { favorites: false },
        },
      }),
    };
    await openSeeded(page, legacy);
    await expect(page.locator("#favorites-section")).toBeHidden();
    await page.locator("#config-btn").click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.locator("#config-download").click(),
    ]);
    const exported = JSON.parse(fs.readFileSync(await download.path(), "utf8"));
    expect(exported.settings.showFavorites).toBe(false);
    expect(exported.settings.launchMode).toBe("same");
    expect(exported.settings.theme).toBe("lavender");
  });
});
