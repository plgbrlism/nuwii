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
    const settingsHeader = page.locator("#settings-dialog .modal-head");
    await expect(settingsHeader.locator("+ #settings-stats")).toHaveCount(1);
    const stats = page.locator("#settings-stats .stat");
    await expect(stats).toHaveCount(3);
    await expect(stats.nth(0)).toContainText("3");
    await expect(stats.nth(0)).toContainText("Shelves");
    await expect(stats.nth(1)).toContainText("15");
    await expect(stats.nth(1)).toContainText("Bookmarks");
    await expect(stats.nth(2)).toContainText("5/10");
    await expect(stats.nth(2)).toContainText("Favorites");
    const statColumns = await page
      .locator("#settings-stats")
      .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").filter(Boolean).length);
    expect(statColumns).toBe(3);

    await dialog.locator(".ink-choice:has(input[value='pond'])").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "pond");

    await dialog.locator(".switch-row", { hasText: "Dark mode" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-amoled", "true");

    await dialog.locator(".radio-pill:has(input[value='new'])").click();
    await expect(page.locator(".tile-hit").first()).toHaveAttribute("target", "_blank");

    await dialog.locator(".switch-row", { hasText: "Favorites bar" }).click();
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
    await expect(page.locator("html")).toHaveAttribute("data-theme", "pond");
    await expect(page.locator("html")).toHaveAttribute("data-amoled", "true");
    await expect(page.locator("html")).toHaveAttribute("data-kb", "off");
    await expect(page.locator("#favorites-section")).toBeHidden();
    await expect(page.locator(".tile-hit").first()).toHaveAttribute("target", "_blank");
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("nuwii_settings")));
    expect(stored).toMatchObject({
      theme: "pond",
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
    await expect(dialog.locator('input[name="theme"]:checked')).toHaveValue("moss");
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

  test("palette exposes Moss, Pond, Belly, Spawn, and Mist with exact colors", async ({
    page,
  }) => {
    await openSeeded(page);
    await page.locator("#settings-btn").click();
    const dialog = page.locator("#settings-dialog");
    await expect(dialog.locator(".field-group .field-label").first()).toHaveText("Color");
    await expect(dialog.locator('input[name="theme"]')).toHaveCount(5);
    const expected = {
      moss: "#5a7d5a",
      pond: "#3a6b6b",
      belly: "#e8c98a",
      spawn: "#d9622b",
      mist: "#e6ede6",
    };
    for (const [name, hex] of Object.entries(expected)) {
      const input = dialog.locator(`input[name="theme"][value="${name}"]`);
      await input.locator("..").click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", name);
      const accent = await page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue("--accent").trim().toLowerCase(),
      );
      expect(accent).toBe(hex);
    }
    const labels = await dialog.locator(".ink-chip > span").allTextContents();
    expect(labels).toEqual(["Moss", "Pond", "Belly", "Spawn", "Mist"]);
  });

  test("copy avoids quirky desk, sheet, field guide, and ink terms", async ({ page }) => {
    await openSeeded(page);
    const text = await page.locator("body").textContent();
    expect(text).not.toMatch(
      /nuwii|bookmark desk|field guide|drive the desk|press settings|spot ink|card catalog|cloud press|quick keys rail|night press/i,
    );
  });

  test("header is logo-only, footer is a static reference, and GitHub links to the author", async ({
    page,
  }) => {
    await openSeeded(page);
    await expect(page.locator("body")).not.toContainText(/nuwii/i);
    await expect(page).not.toHaveTitle(/nuwii/i);
    await expect(page.locator('meta[name="description"]')).not.toHaveAttribute("content", /nuwii/i);
    await expect(page.locator("#app-shell .brand")).toHaveCount(1);
    await expect(page.locator("#app-shell .brand-mark .brand-glyph")).toHaveCount(1);
    const markColors = await page
      .locator("#icon-mark [fill], #icon-mark [stroke]")
      .evaluateAll((elements) => [
        ...new Set(
          elements
            .flatMap((element) => [element.getAttribute("fill"), element.getAttribute("stroke")])
            .filter((color) => color && color !== "none"),
        ),
      ]);
    expect(markColors.sort()).toEqual(["#111827", "#FFFFFF"]);
    const markBorder = await page
      .locator("#app-shell .brand-mark")
      .evaluate((element) => getComputedStyle(element).borderColor);
    expect(markBorder).toBe("rgb(17, 24, 39)");
    const paletteColors = [
      "rgb(90, 125, 90)",
      "rgb(58, 107, 107)",
      "rgb(232, 201, 138)",
      "rgb(217, 98, 43)",
      "rgb(230, 237, 230)",
    ];
    const markStyle = await page.locator("#app-shell .brand-mark").evaluate((element) => {
      const style = getComputedStyle(element);
      return { animation: style.animationName, background: style.backgroundColor };
    });
    expect(markStyle.animation).toBe("none");
    expect(paletteColors).toContain(markStyle.background);
    await page.reload();
    await expect(page.locator("#app-shell")).toBeVisible();
    const reloadedBackground = await page
      .locator("#app-shell .brand-mark")
      .evaluate((element) => getComputedStyle(element).backgroundColor);
    expect(paletteColors).toContain(reloadedBackground);
    expect(reloadedBackground).not.toBe(markStyle.background);
    const favicon = await (await page.request.get("/favicon.svg")).text();
    expect(favicon).toContain("#D9622B");
    expect(favicon).toContain("#FFFFFF");
    expect(favicon).toContain("#111827");
    expect(favicon).toContain('stroke-width="6"');
    expect(favicon).toContain("scale(0.78)");
    expect(favicon).not.toMatch(/gradient|filter|opacity/i);
    await expect(page.locator(".brand-name, .brand-sub")).toHaveCount(0);
    const footer = page.locator(".desk-footer");
    await expect(footer).toContainText("Shift");
    await expect(footer).toContainText("switch shelf");
    await expect(footer).toContainText("open");
    await expect(footer).toContainText("search");
    await expect(footer).toContainText("shortcuts");
    await expect(footer).toContainText("© 2026 plgbrlism");
    const footerSize = await footer.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize));
    const keycapSize = await footer
      .locator(".keycap")
      .first()
      .evaluate((el) => Number.parseFloat(getComputedStyle(el).height));
    expect(footerSize).toBeGreaterThanOrEqual(12);
    expect(keycapSize).toBeGreaterThanOrEqual(26);
    await expect(page.locator("#github-btn")).toHaveAttribute(
      "href",
      "https://github.com/plgbrlism/nuwii/",
    );
    await expect(page.locator("#github-btn")).toHaveAttribute(
      "aria-label",
      "plgbrlism/nuwii on GitHub",
    );
  });
});
