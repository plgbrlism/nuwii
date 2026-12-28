import { expect, test } from "@playwright/test";
import {
  assertNoClippedControls,
  assertNoHorizontalOverflow,
  blockFavicons,
  makeSeed,
  openFresh,
  openSeeded,
  waitForToastToClear,
} from "./helpers.js";

async function smallTapTargets(page) {
  return page.evaluate(() => {
    const bad = [];
    const selectors = "button, a[href], summary, select, textarea, input:not([type='hidden'])";
    for (const el of document.querySelectorAll(selectors)) {
      if (el.closest("[hidden]") || el.closest(".tile--ghost")) continue;
      if (el.getAttribute("tabindex") === "-1") continue;
      if (el.matches("input[type='radio'], input[type='checkbox'], input[type='file']")) continue;
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) {
        continue;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) continue;
      if (rect.left >= window.innerWidth || rect.right <= 0) continue;
      if (rect.width < 43.5 || rect.height < 43.5) {
        bad.push({
          label: el.getAttribute("aria-label") || el.textContent.trim().slice(0, 36) || el.id,
          size: [Math.round(rect.width), Math.round(rect.height)],
        });
      }
    }
    return bad;
  });
}

test.describe("mobile, dialogs, and accessibility", () => {
  test("primary controls and dialog controls meet 44px touch targets on phones", async ({
    page,
  }) => {
    await openSeeded(page);
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 320, height: 568 },
    ]) {
      await page.setViewportSize(viewport);
      await page.waitForTimeout(150);
      expect(await smallTapTargets(page)).toEqual([]);
    }

    await page.locator("#settings-btn").click();
    expect(await smallTapTargets(page)).toEqual([]);
    await page.keyboard.press("Escape");

    await page.locator("#category-open").click();
    expect(await smallTapTargets(page)).toEqual([]);
    await page.keyboard.press("Escape");

    await page.locator("#config-btn").click();
    expect(await smallTapTargets(page)).toEqual([]);
    await page.keyboard.press("Escape");

    await page.locator("#help-btn").click();
    expect(await smallTapTargets(page)).toEqual([]);
    await page.keyboard.press("Escape");

    await page.locator("#settings-btn").click();
    await page.locator("#settings-sync-btn").click();
    await expect(page.locator("#sync-dialog")).toBeVisible();
    expect(await smallTapTargets(page)).toEqual([]);
    await page.keyboard.press("Escape");

    await page.locator("#add-btn").click();
    expect(await smallTapTargets(page)).toEqual([]);
  });

  test("every modal stays inside 390px and 320px viewports and scrolls internally", async ({
    page,
  }) => {
    await openSeeded(page);
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 320, height: 568 },
    ]) {
      await page.setViewportSize(viewport);
      await page.waitForTimeout(120);
      for (const [openSelector, dialogSelector] of [
        ["#settings-btn", "#settings-dialog"],
        ["#config-btn", "#config-dialog"],
        ["#help-btn", "#help-dialog"],
        ["#category-open", "#category-dialog"],
        ["#add-btn", "#link-dialog"],
      ]) {
        await page.locator(openSelector).click();
        await expect(page.locator(dialogSelector)).toBeVisible();
        const box = await page.locator(`${dialogSelector} .modal-card`).boundingBox();
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
        await assertNoHorizontalOverflow(page);
        await page.keyboard.press("Escape");
        await expect(page.locator(dialogSelector)).toBeHidden();
      }
      await page.locator("#settings-btn").click();
      await page.locator("#settings-sync-btn").click();
      await expect(page.locator("#sync-dialog")).toBeVisible();
      const syncBox = await page.locator("#sync-dialog .modal-card").boundingBox();
      expect(syncBox.y).toBeGreaterThanOrEqual(0);
      expect(syncBox.x).toBeGreaterThanOrEqual(0);
      expect(syncBox.y + syncBox.height).toBeLessThanOrEqual(viewport.height + 1);
      expect(syncBox.x + syncBox.width).toBeLessThanOrEqual(viewport.width + 1);
      await assertNoHorizontalOverflow(page);
      await page.keyboard.press("Escape");
      await expect(page.locator("#sync-dialog")).toBeHidden();
      await assertNoClippedControls(page);
    }
  });

  test("onboarding remains overflow-free at 320px through all steps", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await blockFavicons(page);
    await page.goto("/");
    await expect(page.locator("#onboarding")).toBeVisible();
    await assertNoHorizontalOverflow(page);
    await assertNoClippedControls(page);
    await page.locator("#onboarding-next-0").click();
    await assertNoHorizontalOverflow(page);
    await page.locator("#onboarding-next-1").click();
    await assertNoHorizontalOverflow(page);
    await assertNoClippedControls(page);
    await page.locator("#onboarding-category").fill("Bookmarks");
    await page.locator("#onboarding-finish").click();
    await expect(page.locator("#app-shell")).toBeVisible();
    await assertNoHorizontalOverflow(page);
  });

  test("the empty skeleton adapts at every width and keeps its CTA reachable", async ({ page }) => {
    await openSeeded(
      page,
      makeSeed({
        categories: [{ id: "empty", name: "Bookmarks", key: "B" }],
        links: [],
        settings: { lastActiveCategoryId: "empty" },
      }),
    );
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
      { width: 320, height: 568 },
    ]) {
      await page.setViewportSize(viewport);
      await page.waitForTimeout(150);
      await expect(page.locator(".tile--empty .empty-btn")).toBeVisible();
      await assertNoHorizontalOverflow(page);
      await assertNoClippedControls(page);
    }
  });

  test("reduced motion removes long animation and transition durations", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openSeeded(page);
    const durations = await page.evaluate(() => {
      const paper = document.querySelector(".tile-paper");
      return {
        transition: getComputedStyle(paper).transitionDuration,
        animation: getComputedStyle(document.querySelector(".onboarding-panel")).animationDuration,
      };
    });
    expect(durations.transition).toMatch(/0\.001ms|0s|1e-06s/);
    expect(durations.animation).toMatch(/0\.001ms|0s|1e-06s/);
  });

  test("empty category CTA opens the add dialog by keyboard and closes with Escape", async ({
    page,
  }) => {
    await openSeeded(
      page,
      makeSeed({
        categories: [{ id: "empty", name: "Bookmarks", key: "B" }],
        links: [],
        settings: { lastActiveCategoryId: "empty" },
      }),
    );
    const cta = page.locator(".tile--empty .empty-btn");
    await cta.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#link-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#link-dialog")).toBeHidden();
    await waitForToastToClear(page);
  });
});
