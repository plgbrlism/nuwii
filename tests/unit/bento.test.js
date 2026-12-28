import { describe, expect, test } from "bun:test";
import {
  bentoBands,
  bentoBandsExpanded,
  expandedSpan,
  expandedSpanForAspect,
  flattenBands,
  GRID_GAP,
  gridColumns,
  gridColumnsFor,
  gridRows,
  phoneBands,
  phoneBandsExpanded,
} from "../../src/bento.js";

function occupiedCells(band, columns) {
  const occupied = Array.from({ length: band.rows }, () => Array(columns).fill(false));
  for (const tile of band.tiles) {
    expect(tile.col + tile.cols).toBeLessThanOrEqual(columns);
    expect(tile.row + tile.rows).toBeLessThanOrEqual(band.rows);
    for (let y = tile.row; y < tile.row + tile.rows; y += 1) {
      for (let x = tile.col; x < tile.col + tile.cols; x += 1) {
        expect(occupied[y][x]).toBe(false);
        occupied[y][x] = true;
      }
    }
  }
  return occupied;
}

function sorted(list) {
  return [...list].sort((a, b) => a - b);
}

describe("grid sizing", () => {
  test("matches the original breakpoints", () => {
    expect(gridColumns(1280)).toBe(5);
    expect(gridColumns(800)).toBe(3);
    expect(gridColumns(300)).toBe(2);
    expect(gridColumns(3000)).toBe(8);
    expect(gridRows(10000, 5)).toBe(2000);
    expect(gridRows(0, 6)).toBe(0);
    expect(gridRows(7, 0)).toBe(7);
  });

  test("density changes column count", () => {
    expect(gridColumnsFor(1200, 136)).toBeGreaterThan(gridColumnsFor(1200, 224));
  });
});

describe("Rust golden parity", () => {
  test("matches bento-layout-rs output exactly", async () => {
    const fixture = await Bun.file(new URL("../fixtures/bento-golden.json", import.meta.url)).json();

    for (const entry of fixture.normal) {
      expect(bentoBands(entry.count, entry.columns)).toEqual(entry.bands);
    }
    for (const entry of fixture.expanded) {
      expect(bentoBandsExpanded(entry.count, entry.columns, entry.expanded)).toEqual(entry.bands);
    }
    for (const entry of fixture.spans) {
      expect(expandedSpan(entry.columns, entry.viewHeight, entry.cell, entry.gap)).toEqual(
        entry.span,
      );
    }
  });
});

describe("normal bands", () => {
  test("cover every cell, avoid overlap, and mix shapes", () => {
    for (let columns = 2; columns <= 8; columns += 1) {
      const bands = bentoBands(60, columns);
      const seen = [];
      const shapes = new Set();
      const signatures = new Set();

      bands.forEach((band, bandIndex) => {
        expect(band.rows).toBe(2);
        const occupied = occupiedCells(band, columns);
        const signature = [];
        for (const tile of band.tiles) {
          expect(tile.cols).toBeGreaterThanOrEqual(1);
          expect(tile.cols).toBeLessThanOrEqual(2);
          expect(tile.rows).toBeGreaterThanOrEqual(1);
          expect(tile.rows).toBeLessThanOrEqual(2);
          shapes.add(`${tile.cols}x${tile.rows}`);
          signature.push([tile.col, tile.row, tile.cols, tile.rows].join(","));
          seen.push(tile.itemIndex);
        }
        signatures.add(signature.join("|"));
        const filled = occupied.flat().filter(Boolean).length;
        if (bandIndex + 1 < bands.length) {
          expect(filled).toBe(columns * 2);
        } else {
          expect(filled).toBeLessThanOrEqual(columns * 2);
        }
      });

      expect(sorted(seen)).toEqual(Array.from({ length: 60 }, (_, index) => index));
      expect(shapes.size).toBeGreaterThanOrEqual(2);
      expect(signatures.size).toBeGreaterThanOrEqual(2);
    }
    expect(bentoBands(0, 5)).toEqual([]);
  });
});

describe("expanded spans", () => {
  test("neutral square spans follow available columns and height", () => {
    expect(expandedSpan(4, 700, 180, GRID_GAP)).toEqual([3, 3]);
    expect(expandedSpan(2, 700, 180, GRID_GAP)).toEqual([2, 2]);
    expect(expandedSpan(5, 1300, 180, GRID_GAP)).toEqual([5, 5]);
    expect(expandedSpan(6, 700, 180, GRID_GAP)).toEqual([3, 3]);
  });

  test("aspect-aware spans still match the Rust implementation", () => {
    const cell = 180;
    const gap = 16;
    const viewHeight = 700;
    expect(expandedSpanForAspect(4, viewHeight, cell, gap, 3 / 2)).toEqual([4, 3]);
    expect(expandedSpanForAspect(4, viewHeight, cell, gap, 16 / 9)).toEqual([4, 2]);
    expect(expandedSpanForAspect(4, viewHeight, cell, gap, 2 / 3)).toEqual([2, 3]);
    expect(expandedSpanForAspect(4, viewHeight, cell, gap, 1)).toEqual([3, 3]);
    expect(expandedSpanForAspect(6, viewHeight, cell, gap, 1.5)).toEqual([4, 3]);
    expect(expandedSpanForAspect(5, 1300, cell, gap, 1.5)).toEqual([5, 3]);
    expect(expandedSpanForAspect(5, 1300, cell, gap, 2 / 3)).toEqual([3, 5]);
    expect(expandedSpanForAspect(4, viewHeight, cell, gap, 3)).toEqual([4, 2]);
  });
});

describe("phone bands", () => {
  test("use both columns with mixed shapes for every count", () => {
    for (let count = 1; count <= 30; count += 1) {
      const bands = phoneBands(count);
      const seen = [];
      const shapes = new Set();
      for (const band of bands) {
        expect(band.rows).toBe(2);
        occupiedCells(band, 2);
        for (const tile of band.tiles) {
          seen.push(tile.itemIndex);
          shapes.add(`${tile.cols}x${tile.rows}`);
        }
      }
      expect(sorted(seen)).toEqual(Array.from({ length: count }, (_, index) => index));
      if (count >= 3) {
        expect([...shapes].some((shape) => shape.startsWith("1x"))).toBe(true);
      }
    }
    expect(phoneBands(0)).toEqual([]);
  });

  test("expansion keeps every item, including before and after the feature", () => {
    for (let count = 3; count <= 15; count += 1) {
      for (const itemIndex of [0, Math.floor(count / 2), count - 1]) {
        const bands = phoneBandsExpanded(count, { itemIndex });
        const seen = [];
        let feature = null;
        for (const band of bands) {
          occupiedCells(band, 2);
          for (const tile of band.tiles) {
            seen.push(tile.itemIndex);
            if (tile.itemIndex === itemIndex) feature = tile;
          }
        }
        expect(sorted(seen)).toEqual(Array.from({ length: count }, (_, index) => index));
        expect(feature).toMatchObject({ col: 0, row: 0, cols: 2, rows: 2 });
      }
    }
  });
});

describe("expanded bands", () => {
  test("cover every item exactly once for wide and tall spans", () => {
    const cell = 180;
    const gap = 16;
    const viewHeight = 700;
    for (let columns = 2; columns <= 8; columns += 1) {
      const normal = bentoBands(40, columns);
      for (const aspect of [2 / 3, 3 / 2, 1, 16 / 9]) {
        const [spanCols, spanRows] = expandedSpanForAspect(
          columns,
          viewHeight,
          cell,
          gap,
          aspect,
        );
        expect(spanCols).toBeGreaterThanOrEqual(2);
        expect(spanCols).toBeLessThanOrEqual(columns);
        expect(spanRows).toBeGreaterThanOrEqual(2);
        expect(spanRows).toBeLessThanOrEqual(5);

        for (const itemIndex of [0, 9, 39]) {
          const bands = bentoBandsExpanded(40, columns, {
            itemIndex,
            cols: spanCols,
            rows: spanRows,
          });
          const seen = [];
          let expandedInfo = null;

          bands.forEach((band, bandIndex) => {
            occupiedCells(band, columns);
            for (const tile of band.tiles) {
              seen.push(tile.itemIndex);
              if (tile.itemIndex === itemIndex) expandedInfo = { bandIndex, tile };
            }
          });

          expect(sorted(seen)).toEqual(Array.from({ length: 40 }, (_, index) => index));
          expect(expandedInfo.tile.cols).toBe(spanCols);
          expect(expandedInfo.tile.rows).toBe(spanRows);
          expect(bands[expandedInfo.bandIndex].rows).toBe(spanRows);

          let normalIndex = -1;
          let oldTile = null;
          normal.forEach((band, index) => {
            for (const tile of band.tiles) {
              if (tile.itemIndex === itemIndex) {
                normalIndex = index;
                oldTile = tile;
              }
            }
          });
          expect(bands.slice(0, normalIndex)).toEqual(normal.slice(0, normalIndex));
          const oldCenter = oldTile.col + oldTile.cols / 2;
          expect(expandedInfo.tile.col).toBeLessThanOrEqual(oldCenter);
          expect(oldCenter).toBeLessThanOrEqual(expandedInfo.tile.col + expandedInfo.tile.cols);
        }
      }
    }
  });

  test("invalid and missing expansions fall back to normal bands", () => {
    expect(bentoBandsExpanded(40, 5, null)).toEqual(bentoBands(40, 5));
    expect(bentoBandsExpanded(40, 5, { itemIndex: 40, cols: 4, rows: 3 })).toEqual(
      bentoBands(40, 5),
    );
  });

  test("flatten offsets rows per band", () => {
    const bands = bentoBandsExpanded(7, 4, { itemIndex: 0, cols: 2, rows: 2 });
    const { cells, totalRows } = flattenBands(bands);
    expect(cells.size).toBe(7);
    expect(totalRows).toBe(bands.reduce((sum, band) => sum + band.rows, 0));
  });
});
