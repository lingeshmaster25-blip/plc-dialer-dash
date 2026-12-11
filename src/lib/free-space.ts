import type { PutawayRecord } from "./inventory-store";

/**
 * Free-space detection — maps the light-grid height signals to an incoming
 * bin height, and works out which trays have room for it from what was
 * previously stored (the put-away records).
 *
 * Light grid beams (one fires per presented bin — see tag catalog):
 *   Light_Grid_200 (I3.4) · Light_Grid_400 (I3.5) · Light_Grid_600 (I3.6)
 */
// The three light-grid beam tags, in order → H1, H2, H3.
export const LIGHT_GRID_TAG_NAMES = ["Light_Grid_200", "Light_Grid_400", "Light_Grid_600"] as const;

export const INCOMING_HEIGHTS = [200, 400, 600] as const;

/** Height (mm) of the bin at the light grid now, or 0 if none. Tallest beam wins.
 *  `heights` maps the three beams (H1, H2, H3) to their configured mm values. */
export function activeLightGridHeight(
  tags?: Record<string, number | boolean | null>,
  heights: number[] = [...INCOMING_HEIGHTS],
): number {
  if (!tags) return 0;
  let h = 0;
  LIGHT_GRID_TAG_NAMES.forEach((tag, i) => {
    const v = tags[tag];
    if (v === true || v === 1) h = Math.max(h, Number(heights[i]) || 0);
  });
  return h;
}

/** First tray number in a record's trayId string ("T3" or "T1, T2" → 3 / 1). */
export function primaryTrayNum(trayId: string): number | null {
  const m = String(trayId).match(/T\s*0*([0-9]+)/i);
  return m ? parseInt(m[1], 10) : null;
}

/** Stored bin heights per tray, index 1..totalTrays. A record's height counts
 *  against the first tray it was stored in. */
export function trayStacks(records: PutawayRecord[], totalTrays: number): number[][] {
  const stacks: number[][] = Array.from({ length: totalTrays + 1 }, () => []);
  for (const r of records) {
    const t = primaryTrayNum(r.trayId);
    const h = Number(r.heightMm) || 0;
    if (t == null || t < 1 || t > totalTrays || h <= 0) continue;
    stacks[t].push(h);
  }
  return stacks;
}

export type TrayFree = {
  tray: number;
  capacity: number; // mm total usable height
  used: number;     // mm occupied by stored bins
  free: number;     // mm remaining
  fits: boolean;    // does the incoming bin fit here?
  bins: number[];   // stored bin heights (mm), for the gauge
};

/** Per-tray free height, computed from the stored records. */
export function computeFreeSpace(
  records: PutawayRecord[],
  totalTrays: number,
  trayCapacityMm: number,
  incomingHeight: number,
): TrayFree[] {
  const stacks = trayStacks(records, totalTrays);
  const out: TrayFree[] = [];
  for (let t = 1; t <= totalTrays; t++) {
    const bins = stacks[t];
    const used = Math.min(bins.reduce((a, b) => a + b, 0), trayCapacityMm);
    const free = Math.max(0, trayCapacityMm - used);
    out.push({
      tray: t,
      capacity: trayCapacityMm,
      used,
      free,
      fits: incomingHeight > 0 && free >= incomingHeight,
      bins,
    });
  }
  return out;
}

/** Best tray for the incoming bin: tightest fit (least leftover) among those
 *  that fit, so taller gaps stay open for taller bins. */
export function recommendTray(free: TrayFree[]): TrayFree | null {
  const fit = free.filter((f) => f.fits);
  if (!fit.length) return null;
  return fit.reduce((best, f) => (f.free < best.free ? f : best));
}
