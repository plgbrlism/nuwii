import { expect, test } from "@playwright/test";
import { openSeeded } from "./helpers.js";

test.describe("modal settings", () => {
  test("appearance, launch mode, favorites, and keyboard shortcuts apply live and persist", async ({
    page,
  }) => {
    await openSeeded(page);
    await page.locator("#settings-btn").click();
    const dialog = page.locator("#settings-dialog");
    await expect(dialog).toBeVisible();
    await expect(page.locator("html")).toHaveClass(/has-dialog/);

    await dialog.locator(".ink-choice:has(input[value='sky'])").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "sky");

    await dialog.locator(".switch-row", { hasText: "Night press" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-amoled", "true");

    await dialog.locator(".radio-pill:has(input[value='new'])").click();
    await expect(page.locator(".tile-hit").first()).toHaveAttribute("target", "_blank");

    await dialog.locator(".switch-row", { hasText: "Quick keys rail" }).click();
    await expect(page.locator("#favorites-section")).toBeHidden();

    await dialog.locator(".switch-row", { hasText: "Keyboard shortcuts" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-kb", "off");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page.locator("#settings-btn")).toBeFocused();
    await expect(page.locator("#category-name")).toHaveText("Development");
    await page.keyboard.press("h");
    await expect(page.locator("#category-name")).toHaveText("Development");

    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "sky");
    await expect(page.locator("html")).toHaveAttribute("data-amoled", "true");
    await expect(page.locator("html")).toHaveAttribute("data-kb", "off");
    await expect(page.locator("#favorites-section")).toBeHidden();
    await expect(page.locator(".tile-hit").first()).toHaveAttribute("target", "_blank");
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("nuwii_settings")));
    expect(stored).toMatchObject({
      theme: "sky",
      amoled: true,
      launchMode: "new",
      showFavorites: false,
      keyboardDriven: false,
    });
  });

  test("keyboard shortcuts restore, theme radio checks, and focus stays inside the dialog", async ({
    page,
  }) => {
    await openSeeded(page);
    await page.locator("#settings-btn").click();
    const dialog = page.locator("#settings-dialog");
    await expect(dialog.locator('input[name="theme"]:checked')).toHaveValue("coral");
    for (let index = 0; index < 18; index += 1) {
      await page.keyboard.press("Tab");
      const inside = await page.evaluate(() => {
        const dialogEl = document.querySelector("#settings-dialog");
        return dialogEl.contains(document.activeElement);
      });
      expect(inside).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page.locator("#settings-btn")).toBeFocused();

    await page.locator("#settings-btn").click();
    await dialog.locator(".switch-row", { hasText: "Keyboard shortcuts" }).click();
    await page.keyboard.press("Escape");
    await page.keyboard.press("h");
    await expect(page.locator("#category-name")).toHaveText("Development");

    await page.locator("#settings-btn").click();
    await dialog.locator(".switch-row", { hasText: "Keyboard shortcuts" }).click();
    await page.keyboard.press("Escape");
    await page.keyboard.press("h");
    await expect(page.locator("#category-name")).toHaveText("Study");
  });

  test("clicking the backdrop closes the modal", async ({ page }) => {
    await openSeeded(page);
    await page.locator("#settings-btn").click();
    await expect(page.locator("#settings-dialog")).toBeVisible();
    await page.mouse.click(5, 5);
    await expect(page.locator("#settings-dialog")).toBeHidden();
    await expect(page.locator("#settings-btn")).toBeFocused();
  });
});
