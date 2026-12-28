// Ported from bento-layout-rs. Layout is deterministic and independent of the DOM.

export const GRID_PADDING = 24;
export const GRID_GAP = 16;
export const MIN_TILE_WIDTH = 208;

const MASK_64 = (1n << 64n) - 1n;

function u64(value) {
  return BigInt.asUintN(64, value);
}

class SplitRng {
  constructor(seed) {
    this.state = u64(seed);
  }

  next() {
    let x = this.state;
    x = u64(x ^ (x << 13n));
    x = u64(x ^ (x >> 7n));
    x = u64(x ^ (x << 17n));
    this.state = x;
    return x;
  }
}

function splitRow(rng, out, x, y, width) {
  if (width <= 2) {
    out.push([x, y, width, 1]);
    return;
  }
  const left = Number(rng.next() & 1n) === 0 ? 2 : 1;
  out.push([x, y, left, 1]);
  splitRow(rng, out, x + left, y, width - left);
}

function splitRect(rng, out, x, y, width, height) {
  if (width <= 2 && height <= 2) {
    if (width === 2 && height === 2) {
      switch (Number(rng.next() % 3n)) {
        case 0:
          out.push([x, y, 2, 2]);
          break;
        case 1:
          out.push([x, y, 2, 1]);
          out.push([x, y + 1, 2, 1]);
          break;
        default:
          out.push([x, y, 1, 2]);
          out.push([x + 1, y, 1, 2]);
      }
    } else {
      out.push([x, y, width, height]);
    }
    return;
  }
  if (height === 1) {
    splitRow(rng, out, x, y, width);
    return;
  }
  if (height === 2 && width > 2) {
    if (Number(rng.next() % 3n) === 0) {
      splitRow(rng, out, x, y, width);
      splitRow(rng, out, x, y + 1, width);
    } else {
      const left = Number(rng.next() & 1n) === 0 ? 2 : 1;
      splitRect(rng, out, x, y, left, 2);
      splitRect(rng, out, x + left, y, width - left, 2);
    }
    return;
  }
  splitRow(rng, out, x, y, width);
  splitRow(rng, out, x, y + 1, width);
}

export function bandSpecs(columns, bandIndex) {
  const seed = u64(
    0x9e3779b97f4a7c15n ^
      u64(BigInt(bandIndex + 1) * 0xbf58476d1ce4e5b9n) ^
      BigInt(columns),
  );
  const rng = new SplitRng(seed);
  const specs = [];
  splitRect(rng, specs, 0, 0, columns, 2);
  specs.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  return specs;
}

export function gridColumnsFor(viewportWidth, minTileWidth = MIN_TILE_WIDTH) {
  const usable = Math.max(viewportWidth - 2 * GRID_PADDING, 0);
  const columns = Math.floor((usable + GRID_GAP) / (Math.max(minTileWidth, 64) + GRID_GAP));
  return Math.min(8, Math.max(2, columns));
}

export function gridColumns(viewportWidth) {
  return gridColumnsFor(viewportWidth, MIN_TILE_WIDTH);
}

export function gridRows(itemCount, columns) {
  return Math.ceil(itemCount / Math.max(columns, 1));
}

export function aspectOrientation(aspect) {
  const value = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  if (value >= 1.1) return "Landscape";
  if (value <= 0.91) return "Portrait";
  return "Square";
}

function rustRound(value) {
  return Math.sign(value) * Math.floor(Math.abs(value) + 0.5);
}

export function expandedSpanForAspect(columns, viewHeight, cell, gap, aspect = null) {
  const clampedColumns = Math.min(8, Math.max(2, columns));
  const safeCell = Math.max(cell, 1);
  const safeGap = Math.max(gap, 0);
  const usableHeight = Math.max(viewHeight - 2 * GRID_PADDING, safeCell + safeGap);
  const fitRows = Math.floor((usableHeight + safeGap) / (safeCell + safeGap));
  const maxRows = Math.min(5, Math.max(3, fitRows));
  let maxCols = Math.min(clampedColumns, 5);
  if (clampedColumns > maxCols && clampedColumns - maxCols === 1) {
    maxCols = Math.max(2, maxCols - 1);
  }
  const target = Math.min(
    2.5,
    Math.max(
      0.4,
      aspect !== null && Number.isFinite(aspect) && aspect > 0 ? aspect : 1,
    ),
  );
  const orientation = aspectOrientation(target);
  const oriented = [];
  const all = [];
  for (let cols = 2; cols <= maxCols; cols += 1) {
    for (let rows = 2; rows <= maxRows; rows += 1) {
      const ratio = cols / rows;
      const error = Math.abs(Math.log(ratio / target));
      const entry = { cols, rows, error, area: cols * rows };
      all.push(entry);
      const matches =
        (orientation === "Landscape" && cols > rows) ||
        (orientation === "Portrait" && rows > cols) ||
        (orientation === "Square" && Math.abs(cols - rows) <= 1);
      if (matches) oriented.push(entry);
    }
  }
  const pool = oriented.length > 0 ? oriented : all;
  const within = pool.filter((entry) => entry.error <= 0.15);
  const byArea = (a, b) => b.area - a.area || a.error - b.error;
  const byError = (a, b) => a.error - b.error || b.area - a.area;
  const choice = within.length > 0 ? [...within].sort(byArea)[0] : [...pool].sort(byError)[0];
  return choice ? [choice.cols, choice.rows] : [Math.max(maxCols, 2), Math.max(maxRows, 2)];
}

export function expandedSpan(columns, viewHeight, cell, gap) {
  return expandedSpanForAspect(columns, viewHeight, cell, gap, null);
}

function stripSlots(width, height, xOffset, bandIndex, columns, side) {
  const slots = [];
  let y = 0;
  while (y < height) {
    if (height - y >= 2) {
      const seedIndex = bandIndex * 4 + side + Math.floor(y / 2);
      for (const [col, row, cols, rows] of bandSpecs(width, seedIndex)) {
        slots.push([col + xOffset, row + y, cols, rows]);
      }
      y += 2;
    } else {
      const seed = u64(
        0xa0761d6478bd642fn ^
          u64(BigInt(bandIndex) * 0xe7037ed1a0b428dbn) ^
          u64(BigInt(columns * 8 + side * 4 + y) * 0x8ebc6af09c88c6e3n),
      );
      const rng = new SplitRng(seed);
      const rowSpecs = [];
      splitRow(rng, rowSpecs, 0, 0, width);
      for (const [col, row, cols, rows] of rowSpecs) {
        slots.push([col + xOffset, row + y, cols, rows]);
      }
      y += 1;
    }
  }
  return slots;
}

function packItems(columns, startBandIndex, items) {
  const bands = [];
  let bandIndex = startBandIndex;
  let position = 0;
  while (position < items.length) {
    const specs = bandSpecs(columns, bandIndex);
    const tiles = [];
    for (const [col, row, cols, rows] of specs) {
      if (position >= items.length) break;
      tiles.push({
        itemIndex: items[position],
        col,
        row,
        cols,
        rows,
      });
      position += 1;
    }
    bands.push({ rows: 2, tiles });
    bandIndex += 1;
  }
  return bands;
}

function packBands(columns, startBandIndex, startItem, itemCount) {
  const bands = [];
  let bandIndex = startBandIndex;
  let nextItem = startItem;
  while (nextItem < itemCount) {
    const specs = bandSpecs(columns, bandIndex);
    const tiles = [];
    for (const [col, row, cols, rows] of specs) {
      if (nextItem + tiles.length >= itemCount) break;
      tiles.push({
        itemIndex: nextItem + tiles.length,
        col,
        row,
        cols,
        rows,
      });
    }
    nextItem += tiles.length;
    bands.push({ rows: 2, tiles });
    bandIndex += 1;
  }
  return bands;
}

export function bentoBands(itemCount, columns) {
  return packBands(Math.min(8, Math.max(2, columns)), 0, 0, itemCount);
}

export function bentoBandsExpanded(itemCount, columns, expanded) {
  const cols = Math.min(8, Math.max(2, columns));
  if (!expanded || expanded.itemIndex >= itemCount) {
    return bentoBands(itemCount, cols);
  }
  const spanCols = Math.min(cols, Math.max(2, expanded.cols));
  const spanRows = Math.min(8, Math.max(2, expanded.rows));
  const prefix = [];
  let nextItem = 0;
  let bandIndex = 0;

  while (nextItem < itemCount) {
    const specs = bandSpecs(cols, bandIndex);
    if (expanded.itemIndex < nextItem + specs.length) {
      const offset = expanded.itemIndex - nextItem;
      const [oldCol, , oldCols] = specs[offset];
      const centerX = oldCol + oldCols / 2;
      const maxCol = cols - spanCols;
      const expCol = Math.min(
        maxCol,
        Math.max(0, rustRound(centerX - spanCols / 2)),
      );

      const slots = [];
      if (expCol > 0) {
        slots.push(...stripSlots(expCol, spanRows, 0, bandIndex, cols, 0));
      }
      const rightX = expCol + spanCols;
      if (rightX < cols) {
        slots.push(...stripSlots(cols - rightX, spanRows, rightX, bandIndex, cols, 1));
      }

      let remainingIndex = nextItem;
      const nextRemaining = () => {
        while (remainingIndex < itemCount && remainingIndex === expanded.itemIndex) {
          remainingIndex += 1;
        }
        if (remainingIndex >= itemCount) return null;
        const value = remainingIndex;
        remainingIndex += 1;
        return value;
      };

      const tiles = [];
      for (const [col, row, tileCols, tileRows] of slots) {
        const itemIndex = nextRemaining();
        if (itemIndex === null) break;
        tiles.push({ itemIndex, col, row, cols: tileCols, rows: tileRows });
      }
      tiles.push({
        itemIndex: expanded.itemIndex,
        col: expCol,
        row: 0,
        cols: spanCols,
        rows: spanRows,
      });
      const rest = [];
      let restIndex = nextRemaining();
      while (restIndex !== null) {
        rest.push(restIndex);
        restIndex = nextRemaining();
      }
      prefix.push({ rows: spanRows, tiles });
      prefix.push(...packItems(cols, bandIndex + 1, rest));
      return prefix;
    }

    const take = Math.min(specs.length, itemCount - nextItem);
    const tiles = specs.slice(0, take).map(([col, row, colsSpan, rowsSpan], offset) => ({
      itemIndex: nextItem + offset,
      col,
      row,
      cols: colsSpan,
      rows: rowsSpan,
    }));
    prefix.push({ rows: 2, tiles });
    nextItem += take;
    bandIndex += 1;
  }
  return prefix;
}

// The Rust packer clamps to two columns, but at exactly two columns its split
// rules produce mostly full-width rows. Phones need real two-column bookmark
// tiles, so this small companion packer uses the same tile contract and
// deterministic band shapes. Three or more columns still use the Rust port.
const PHONE_PATTERNS = [
  // Tall left, two squares stacked right.
  [
    [0, 0, 1, 2],
    [1, 0, 1, 1],
    [1, 1, 1, 1],
  ],
  // Wide top, two squares below.
  [
    [0, 0, 2, 1],
    [0, 1, 1, 1],
    [1, 1, 1, 1],
  ],
  // Square top left, tall right, square below left.
  [
    [0, 0, 1, 1],
    [1, 0, 1, 2],
    [0, 1, 1, 1],
  ],
  // Two squares on top, wide below.
  [
    [0, 0, 1, 1],
    [1, 0, 1, 1],
    [0, 1, 2, 1],
  ],
];

function packPhoneRange(startItem, count, phaseStart = 0) {
  const bands = [];
  let position = 0;
  let phase = phaseStart;
  while (position < count) {
    const remaining = count - position;
    let specs;
    let consumed;
    if (remaining === 1) {
      specs = [[0, 0, 2, 2]];
      consumed = 1;
    } else if (remaining === 2) {
      specs = [
        [0, 0, 1, 2],
        [1, 0, 1, 2],
      ];
      consumed = 2;
    } else {
      specs = PHONE_PATTERNS[phase % PHONE_PATTERNS.length];
      consumed = 3;
    }
    bands.push({
      rows: 2,
      tiles: specs.map(([col, row, cols, rows], offset) => ({
        itemIndex: startItem + position + offset,
        col,
        row,
        cols,
        rows,
      })),
    });
    position += consumed;
    phase += 1;
  }
  return bands;
}

export function phoneBands(itemCount) {
  return packPhoneRange(0, itemCount, 0);
}

export function phoneBandsExpanded(itemCount, expanded) {
  if (!expanded || expanded.itemIndex < 0 || expanded.itemIndex >= itemCount) {
    return phoneBands(itemCount);
  }
  const before = packPhoneRange(0, expanded.itemIndex, 0);
  const feature = {
    rows: 2,
    tiles: [
      {
        itemIndex: expanded.itemIndex,
        col: 0,
        row: 0,
        cols: 2,
        rows: 2,
      },
    ],
  };
  const after = packPhoneRange(
    expanded.itemIndex + 1,
    itemCount - expanded.itemIndex - 1,
    before.length + 1,
  );
  return [...before, feature, ...after];
}

export function flattenBands(bands) {
  const cells = new Map();
  let rowOffset = 0;
  for (const band of bands) {
    for (const tile of band.tiles) {
      cells.set(tile.itemIndex, {
        ...tile,
        gridCol: tile.col + 1,
        gridRow: rowOffset + tile.row + 1,
      });
    }
    rowOffset += band.rows;
  }
  return { cells, totalRows: rowOffset };
}

