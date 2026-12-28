import { expect } from "@playwright/test";

export const demoCategories = [
  { id: "category1", name: "Social", key: "S" },
  { id: "category2", name: "Study", key: "T" },
  { id: "category3", name: "Development", key: "D" },
];

export const demoLinks = [
  { id: "1", name: "Reddit", url: "https://reddit.com", categoryId: "category1", key: "R", favorite: 1 },
  { id: "2", name: "Facebook", url: "https://facebook.com", categoryId: "category1", key: "F" },
  { id: "3", name: "TikTok", url: "https://tiktok.com", categoryId: "category1", key: "T" },
  { id: "4", name: "YouTube", url: "https://youtube.com", categoryId: "category1", key: "Y", favorite: 2 },
  { id: "5", name: "Pinterest", url: "https://pinterest.com", categoryId: "category1", key: "P" },
  { id: "6", name: "NotebookLM", url: "https://notebooklm.google.com", categoryId: "category2", key: "N", favorite: 3 },
  { id: "7", name: "eLms", url: "https://elms.sti.edu", categoryId: "category2", key: "E" },
  { id: "8", name: "Google Drive", url: "https://drive.google.com", categoryId: "category2", key: "G", favorite: 4 },
  { id: "9", name: "GitHub", url: "https://github.com", categoryId: "category3", key: "G", favorite: 5 },
  { id: "10", name: "Codeberg", url: "https://codeberg.org", categoryId: "category3", key: "C" },
  { id: "11", name: "MDN Web Docs", url: "https://developer.mozilla.org", categoryId: "category3", key: "M" },
  { id: "12", name: "Hacker News", url: "https://news.ycombinator.com", categoryId: "category3", key: "H" },
  { id: "13", name: "Figma", url: "https://figma.com", categoryId: "category3", key: "F" },
  { id: "14", name: "Astro Docs", url: "https://docs.astro.build", categoryId: "category3", key: "A" },
  { id: "15", name: "Rust Book", url: "https://doc.rust-lang.org/book", categoryId: "category3", key: "R" },
];

export const demoSettings = {
  theme: "coral",
  amoled: false,
  showFavorites: true,
  keyboardDriven: true,
  launchMode: "same",
  onboardingComplete: true,
  lastActiveCategoryId: "category3",
  lastEngine: "https://www.google.com/search?q=",
};

export function makeSeed(overrides = {}) {
  const categories = overrides.categories ?? demoCategories;
  const links = overrides.links ?? demoLinks;
  const settings = { ...demoSettings, ...(overrides.settings ?? {}) };
  return {
    nuwii_categories: JSON.stringify(categories),
    nuwii_links: JSON.stringify(links),
    nuwii_settings: JSON.stringify(settings),
  };
}

export async function blockFavicons(page) {
  await page.route("**/s2/favicons**", (route) => route.abort());
}

export async function openSeeded(page, seed = makeSeed()) {
  await blockFavicons(page);
  await page.goto("/");
  await page.evaluate((values) => {
    localStorage.clear();
    for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
  }, seed);
  await page.reload();
  await expect(page.locator("#app-shell")).toBeVisible();
  await page.waitForTimeout(80);
}

export async function openFresh(page) {
  await blockFavicons(page);
  await page.goto("/");
  await expect(page.locator("#onboarding")).toBeVisible();
}

export async function waitForToastToClear(page) {
  await expect(page.locator("#toast")).not.toHaveClass(/is-visible/, { timeout: 4000 });
}

export async function assertNoHorizontalOverflow(page) {
  const metrics = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    viewport: document.documentElement.clientWidth,
    body: document.body.scrollWidth,
  }));
  expect(metrics.doc).toBeLessThanOrEqual(metrics.viewport);
  expect(metrics.body).toBeLessThanOrEqual(metrics.viewport);
}

export async function assertTilesDoNotOverlap(page) {
  const result = await page.evaluate(() => {
    const board = document.querySelector("#board");
    const boardRect = board.getBoundingClientRect();
    const styles = getComputedStyle(board);
    const inner = {
      left: boardRect.left + parseFloat(styles.paddingLeft),
      right: boardRect.right - parseFloat(styles.paddingRight),
      top: boardRect.top + parseFloat(styles.paddingTop),
      bottom: boardRect.bottom - parseFloat(styles.paddingBottom),
    };
    const tiles = [...board.querySelectorAll(".tile:not(.tile--ghost)")].map((tile) => {
      const rect = tile.getBoundingClientRect();
      return {
        label: tile.getAttribute("data-link-id") || tile.querySelector(".empty-title")?.textContent || "tile",
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
      };
    });
    const outside = tiles.filter(
      (tile) =>
        tile.left < inner.left - 1 ||
        tile.right > inner.right + 1 ||
        tile.top < inner.top - 1 ||
        tile.bottom > inner.bottom + 1,
    );
    const overlaps = [];
    for (let i = 0; i < tiles.length; i += 1) {
      for (let j = i + 1; j < tiles.length; j += 1) {
        const a = tiles[i];
        const b = tiles[j];
        const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (overlapX > 1 && overlapY > 1) overlaps.push([a.label, b.label]);
      }
    }
    return { outside, overlaps, count: tiles.length };
  });
  expect(result.outside).toEqual([]);
  expect(result.overlaps).toEqual([]);
  expect(result.count).toBeGreaterThan(0);
}

export async function assertNoClippedControls(page) {
  const result = await page.evaluate(() => {
    const bad = [];
    const interactive = [...document.querySelectorAll("button, a[href], summary, input, select, textarea")];
    for (const el of interactive) {
      if (el.closest("[hidden]") || el.closest(".tile--ghost") || el.getAttribute("tabindex") === "-1") continue;
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) continue;
      if (rect.right > window.innerWidth + 1 || rect.left < -1) {
        bad.push({
          label: el.getAttribute("aria-label") || el.textContent.trim().slice(0, 40) || el.id,
          rect: [rect.left, rect.right],
        });
      }
    }
    return bad;
  });
  expect(result).toEqual([]);
}
