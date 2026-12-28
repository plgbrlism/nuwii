import { expect, test } from "@playwright/test";
import {
  assertNoHorizontalOverflow,
  blockFavicons,
  makeSeed,
  openFresh,
  openSeeded,
} from "./helpers.js";

test.describe("first-run onboarding", () => {
  test("first run shows a three-step page; preferences and first bookmark persist", async ({
    page,
  }) => {
    await openFresh(page);
    await expect(page.locator("#app-shell")).toBeHidden();
    await expect(page.locator("#onboarding-step-current")).toHaveText("01");
    await assertNoHorizontalOverflow(page);

    await page.locator("#onboarding-next-0").click();
    await expect(page.locator("#onboarding-step-current")).toHaveText("02");
    await page.locator("#onboarding .ink-choice:has(input[value='mint'])").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "mint");

    await page.locator(".switch-row--onboarding").click();
    await expect(page.locator("html")).toHaveAttribute("data-amoled", "true");
    await page.locator(".switch-row--onboarding").click();
    await expect(page.locator("html")).toHaveAttribute("data-amoled", "false");

    await page.locator("#onboarding-next-1").click();
    await expect(page.locator("#onboarding-step-current")).toHaveText("03");
    await expect(page.locator("#onboarding-category")).toHaveValue("Bookmarks");
    await page.locator("#onboarding-category").fill("Daily");
    await page.locator("#onboarding-link-name").fill("GitHub");
    await page.locator("#onboarding-link-url").fill("github.com");
    await page.locator("#onboarding-finish").click();

    await expect(page.locator("#onboarding")).toBeHidden();
    await expect(page.locator("#app-shell")).toBeVisible();
    await expect(page.locator("#category-name")).toHaveText("Daily");
    await expect(page.locator(".tile[data-link-id]")).toHaveCount(1);
    await expect(page.locator(".tile-name")).toHaveText("GitHub");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "mint");

    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("nuwii_settings")));
    expect(stored.onboardingComplete).toBe(true);
    expect(stored.theme).toBe("mint");

    await page.reload();
    await expect(page.locator("#onboarding")).toBeHidden();
    await expect(page.locator("#app-shell")).toBeVisible();
    await expect(page.locator(".tile-name")).toHaveText("GitHub");
  });

  test("skip lands on the empty bento skeleton with a live add tile", async ({ page }) => {
    await openFresh(page);
    await page.locator("#onboarding-skip").click();
    await expect(page.locator("#app-shell")).toBeVisible();
    await expect(page.locator("#category-name")).toHaveText("Bookmarks");
    await expect(page.locator(".tile--empty .empty-title")).toHaveText("Nothing pinned here yet.");
    await expect(page.locator(".tile--ghost")).toHaveCount(6);
    await assertNoHorizontalOverflow(page);

    const ghostFocusable = await page.locator(".tile--ghost button, .tile--ghost a").count();
    expect(ghostFocusable).toBe(0);

    await page.locator(".tile--empty .empty-btn").click();
    await expect(page.locator("#link-dialog")).toBeVisible();
    await page.locator("#link-name").fill("First pin");
    await page.locator("#link-url").fill("example.com/one");
    await page.locator("#link-submit").click();
    await expect(page.locator("#link-dialog")).toBeHidden();
    await expect(page.locator(".tile--empty")).toHaveCount(0);
    await expect(page.locator(".tile-name")).toHaveText("First pin");
    await expect(page.locator(".tile-hit")).toHaveAttribute("href", "https://example.com/one");
  });

  test("invalid onboarding bookmark gets an inline error and keeps setup open", async ({
    page,
  }) => {
    await openFresh(page);
    await page.locator("#onboarding-next-0").click();
    await page.locator("#onboarding-next-1").click();
    await page.locator("#onboarding-link-name").fill("Bad");
    await page.locator("#onboarding-link-url").fill("javascript:alert(1)");
    await page.locator("#onboarding-finish").click();
    await expect(page.locator("#onboarding-error")).toBeVisible();
    await expect(page.locator("#onboarding-error")).toContainText("Only http and https");
    await expect(page.locator("#onboarding")).toBeVisible();

    await page.locator("#onboarding-link-url").fill("");
    await page.locator("#onboarding-finish").click();
    await expect(page.locator("#onboarding-error")).toContainText("both a bookmark name and URL");
  });

  test("existing stored data bypasses onboarding even without a completion flag", async ({
    page,
  }) => {
    await blockFavicons(page);
    await openSeeded(page, makeSeed({ settings: { onboardingComplete: undefined } }));
    await expect(page.locator("#onboarding")).toBeHidden();
    await expect(page.locator("#app-shell")).toBeVisible();
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("nuwii_settings")));
    expect(stored.onboardingComplete).toBe(true);
  });

  test("replay is a two-step introduction and never removes data", async ({ page }) => {
    await openSeeded(page);
    const before = await page.locator(".tile[data-link-id]").count();
    await page.locator("#help-btn").click();
    await expect(page.locator("#help-dialog")).toBeVisible();
    await page.locator("#replay-onboarding").click();
    await expect(page.locator("#onboarding")).toBeVisible();
    await expect(page.locator("#onboarding-step-total")).toHaveText("02");
    await expect(page.locator("#onboarding-skip")).toHaveText("Close");
    await page.locator("#onboarding-next-0").click();
    await page.locator("#onboarding-next-1").click();
    await expect(page.locator("#app-shell")).toBeVisible();
    await expect(page.locator(".tile[data-link-id]")).toHaveCount(before);
    await expect(page.locator("#onboarding")).toBeHidden();
  });
});
