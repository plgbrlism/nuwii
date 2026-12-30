import { expect, test } from "@playwright/test";
import {
  assertNoClippedControls,
  assertNoHorizontalOverflow,
  assertTilesDoNotOverlap,
  demoCategories,
  demoLinks,
  makeSeed,
  openSeeded,
} from "./helpers.js";

test.describe("bento board and tabless navigation", () => {
  test("geometry stays packed and overflow-free from desktop to 320px", async ({ page }) => {
    await openSeeded(page);
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 1280, height: 720 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
      { width: 320, height: 568 },
    ]) {
      await page.setViewportSize(viewport);
      await page.waitForTimeout(180);
      await assertNoHorizontalOverflow(page);
      await assertTilesDoNotOverlap(page);
      await assertNoClippedControls(page);
    }
  });

  test("desktop uses a uniform 3-column card grid and phone uses 2 columns", async ({
    page,
  }, testInfo) => {
    await openSeeded(page);
    const isPhone = testInfo.project.name === "mobile-chromium";
    const layout = await page.evaluate(() => {
      const board = document.querySelector("#board");
      const columns = getComputedStyle(board).gridTemplateColumns.split(" ").filter(Boolean).length;
      const tiles = [...document.querySelectorAll(".tile[data-link-id]")].map((tile) => {
        const rect = tile.getBoundingClientRect();
        return {
          left: Math.round(rect.left),
          top: Math.round(rect.top),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        };
      });
      return {
        columns,
        widths: [...new Set(tiles.map((tile) => tile.width))],
        heights: [...new Set(tiles.map((tile) => tile.height))],
        firstRowCount: tiles.filter((tile) => tile.top === tiles[0].top).length,
        firstRowColumns: new Set(
          tiles.filter((tile) => tile.top === tiles[0].top).map((tile) => tile.left),
        ).size,
      };
    });
    expect(layout.columns).toBe(isPhone ? 2 : 3);
    expect(layout.firstRowCount).toBe(isPhone ? 2 : 3);
    expect(layout.firstRowColumns).toBe(isPhone ? 2 : 3);
    expect(layout.widths).toHaveLength(1);
    expect(layout.heights).toHaveLength(1);
  });

  test("category index replaces tabs and supports filtering, selection, and creation", async ({
    page,
  }) => {
    await openSeeded(page);
    await expect(page.locator('[role="tablist"], [role="tab"]')).toHaveCount(0);

    await page.locator("#category-open").click();
    await expect(page.locator("#category-dialog")).toBeVisible();
    await expect(page.locator("#category-list .category-row")).toHaveCount(3);
    await page.locator("#category-filter").fill("stu");
    await expect(page.locator("#category-list .category-row")).toHaveCount(1);
    await expect(page.locator("#category-list .category-row strong")).toHaveText("Study");
    await page.locator("#category-list .category-row-main").click();
    await expect(page.locator("#category-dialog")).toBeHidden();
    await expect(page.locator("#category-name")).toHaveText("Study");
    await expect(page.locator("#category-open")).toBeFocused();

    await page.locator("#category-open").click();
    await page.locator("#new-category-name").fill("Reading");
    await page.locator("#new-category-key").fill("R");
    await page.locator("#category-add-form button[type='submit']").click();
    await expect(page.locator("#category-dialog")).toBeHidden();
    await expect(page.locator("#category-name")).toHaveText("Reading");
    await expect(page.locator(".tile--empty")).toBeVisible();

    await page.reload();
    await expect(page.locator("#category-name")).toHaveText("Reading");
    await expect(page.locator(".tile--empty")).toBeVisible();
  });

  test("long names and URLs never break the sheet", async ({ page }) => {
    const longCategory = {
      id: "long-category",
      name: "Extremely Long Research Shelf Name",
      key: "L",
    };
    const longLinks = Array.from({ length: 6 }, (_, index) => ({
      id: `long-${index}`,
      name: `A very long bookmark title that keeps going number ${index + 1}`,
      url: `https://example.com/a/very/long/path/that/should/wrap/cleanly/item-${index + 1}?with=query&and=more`,
      categoryId: longCategory.id,
      key: String.fromCharCode(65 + index),
    }));
    await openSeeded(
      page,
      makeSeed({
        categories: [longCategory],
        links: longLinks,
        settings: { lastActiveCategoryId: longCategory.id },
      }),
    );
    for (const viewport of [
      { width: 320, height: 568 },
      { width: 390, height: 844 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(viewport);
      await page.waitForTimeout(200);
      await assertNoHorizontalOverflow(page);
      await assertTilesDoNotOverlap(page);
      await assertNoClippedControls(page);
    }
  });

  test("peek expands in place and restores focus without losing order", async ({ page }) => {
    await openSeeded(page);
    const orderBefore = await page.locator(".tile[data-link-id]").evaluateAll((tiles) =>
      tiles.map((tile) => tile.dataset.linkId),
    );
    const target = page.locator(".tile[data-link-id='9']");
    const before = await target.boundingBox();
    await target.locator(".tile-peek").click();
    await expect(page.locator(".tile[data-link-id='9']")).toHaveClass(/tile--expanded/);
    await expect(page.locator(".tile[data-link-id='9'] .tile-close")).toBeFocused();
    const after = await page.locator(".tile[data-link-id='9']").boundingBox();
    expect(after.width * after.height).toBeGreaterThan(before.width * before.height);
    expect(after.width > before.width || after.height > before.height).toBe(true);

    await page.keyboard.press("Escape");
    await expect(page.locator(".tile[data-link-id='9']")).not.toHaveClass(/tile--expanded/);
    await expect(page.locator(".tile[data-link-id='9'] .tile-peek")).toBeFocused();
    const orderAfter = await page.locator(".tile[data-link-id]").evaluateAll((tiles) =>
      tiles.map((tile) => tile.dataset.linkId),
    );
    expect(orderAfter).toEqual(orderBefore);
  });

  test("keyboard Tab reaches Open before Peek and Space activates a focused Peek", async ({
    page,
  }) => {
    await openSeeded(page);
    const firstTile = page.locator(".tile[data-link-id]").first();
    const firstId = await firstTile.getAttribute("data-link-id");
    await page.locator(`[data-focus="cover:${firstId}"]`).focus();
    await page.keyboard.press("Tab");
    await expect(page.locator(`[data-focus="peek:${firstId}"]`)).toBeFocused();
    await page.keyboard.press("Space");
    await expect(page.locator(`.tile[data-link-id="${firstId}"]`)).toHaveClass(/tile--expanded/);
    await page.keyboard.press("Enter");
    await expect(page.locator(`.tile[data-link-id="${firstId}"]`)).not.toHaveClass(
      /tile--expanded/,
    );
  });
});
