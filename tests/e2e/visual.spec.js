import { expect, test } from "@playwright/test";
import { makeSeed, openFresh, openSeeded } from "./helpers.js";

async function settle(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.waitForTimeout(250);
}

test.describe("visual states", () => {
  test("board, peek, settings, sync, empty, night, and onboarding snapshots", async ({
    page,
  }) => {
    await openSeeded(page);
    await settle(page);
    await expect(page).toHaveScreenshot("board.png", { fullPage: true });

    await page.locator('[data-focus="peek:9"]').click();
    await expect(page.locator(".tile--expanded")).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot("peek.png", { fullPage: true });
    await page.keyboard.press("Escape");

    await page.locator("#settings-btn").click();
    await expect(page.locator("#settings-dialog")).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot("settings.png");
    await page.keyboard.press("Escape");

    await page.locator("#sync-btn").click();
    await expect(page.locator("#sync-dialog")).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot("sync.png");
    await page.keyboard.press("Escape");

    await openSeeded(
      page,
      makeSeed({
        categories: [{ id: "empty", name: "Bookmarks", key: "B" }],
        links: [],
        settings: { lastActiveCategoryId: "empty" },
      }),
    );
    await settle(page);
    await expect(page).toHaveScreenshot("empty.png", { fullPage: true });

    await openSeeded(
      page,
      makeSeed({
        settings: { theme: "moss", amoled: true },
      }),
    );
    await settle(page);
    await expect(page).toHaveScreenshot("night.png", { fullPage: true });

    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await openFresh(page);
    await settle(page);
    await expect(page).toHaveScreenshot("onboarding.png", { fullPage: true });
  });
});
