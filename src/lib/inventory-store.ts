import { useMemo, useSyncExternalStore } from "react";
import { createClient } from "@supabase/supabase-js";
import { useConfig } from "./config-store";

export type PutawayRecord = {
  sku: string;
  description: string;
  qty: number;
  storingType: "Tray" | "Bin";
  partition: "Single" | "Multi";
  binId: string;
  trayId: string;
  bins: string[];
  heightMm?: number;   // bin height sensed by the light grid (mm)
  ts: number;
};

export type Availability = { bin: string; tray: string; available: number; description: string };

const KEY = "trilo.putaway.records.v2";

// No demo data — inventory is populated only by real putaways.
const SEED: PutawayRecord[] = [];

/** Combine any records sharing the same SKU + bin + tray into one (sums qty). */
function coalesce(list: PutawayRecord[]): PutawayRecord[] {
  const order: string[] = [];
  const map = new Map<string, PutawayRecord>();
  for (const r of list) {
    const k = `${r.sku.trim().toUpperCase()}|${r.binId.trim().toUpperCase()}|${r.trayId.trim().toUpperCase()}`;
    const ex = map.get(k);
    if (ex) {
      map.set(k, { ...ex, qty: (Number(ex.qty) || 0) + (Number(r.qty) || 0), ts: Math.max(ex.ts, r.ts) });
    } else {
      map.set(k, { ...r });
      order.push(k);
    }
  }
  return order.map((k) => map.get(k)!);
}

function load(): PutawayRecord[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return coalesce(JSON.parse(raw) as PutawayRecord[]);
  } catch { /* localStorage unavailable */ }
  return [...SEED];
}

let records: PutawayRecord[] = load();
const listeners = new Set<() => void>();

function persist() {
  try { localStorage.setItem(KEY, JSON.stringify(records)); } catch { /* ignore */ }
}
function emit() { listeners.forEach((l) => l()); }

// ── Shared Supabase store ────────────────────────────────────────────────────
// Inventory lives in Supabase: one source of truth, shared across every operator,
// screen and machine, with realtime sync. The localStorage above is only an
// offline fallback used when Supabase can't be reached.
const SUPABASE_URL =
  (import.meta.env.VITE_SUPABASE_URL as string | undefined) ||
  "https://gpcqqwpxfcgtmxpunfiu.supabase.co";
const SUPABASE_KEY =
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ||
  "sb_publishable_Vm9a7bZh8quIKrfhbDTzHg_bUWjOKZH";
const TABLE = "putaway_records";

const supabase =
  SUPABASE_URL && SUPABASE_KEY ? createClient(SUPABASE_URL, SUPABASE_KEY) : null;

let pendingWrites = 0;

type Row = {
  id?: string; sku: string; description: string | null; qty: number;
  storing_type: string | null; partition: string | null;
  bin_id: string; tray_id: string; bins: string[] | null;
  height_mm: number | null; ts: number;
};

function rowToRec(r: Row): PutawayRecord {
  return {
    sku: r.sku, description: r.description ?? "", qty: Number(r.qty) || 0,
    storingType: (r.storing_type as "Tray" | "Bin") || "Tray",
    partition: (r.partition as "Single" | "Multi") || "Single",
    binId: r.bin_id, trayId: r.tray_id,
    bins: Array.isArray(r.bins) ? r.bins : [],
    heightMm: r.height_mm != null ? Number(r.height_mm) : undefined,
    ts: Number(r.ts) || 0,
  };
}
function recToRow(r: PutawayRecord): Row {
  return {
    sku: r.sku, description: r.description, qty: r.qty,
    storing_type: r.storingType, partition: r.partition,
    bin_id: r.binId, tray_id: r.trayId,
    bins: r.bins ?? [], height_mm: r.heightMm ?? null, ts: r.ts,
  };
}

function applyRemote(list: PutawayRecord[]) {
  records = coalesce(Array.isArray(list) ? list : []);
  persist();
  emit();
}

async function fetchAll() {
  if (!supabase) return;
  try {
    const { data, error } = await supabase.from(TABLE).select("*").order("ts", { ascending: false });
    if (error || !Array.isArray(data)) return;
    applyRemote((data as Row[]).map(rowToRec));
  } catch { /* offline → keep local cache */ }
}

async function pushAdd(rec: PutawayRecord) {
  if (!supabase) return;
  pendingWrites++;
  try {
    const { data: existing } = await supabase.from(TABLE).select("*")
      .ilike("sku", rec.sku.trim()).ilike("bin_id", rec.binId.trim()).ilike("tray_id", rec.trayId.trim()).limit(1);
    if (existing && existing.length) {
      const ex = existing[0] as Row;
      await supabase.from(TABLE).update({
        qty: (Number(ex.qty) || 0) + (Number(rec.qty) || 0),
        description: rec.description || ex.description,
        storing_type: rec.storingType, partition: rec.partition,
        bins: rec.bins && rec.bins.length ? rec.bins : ex.bins,
        height_mm: rec.heightMm ?? ex.height_mm, ts: Date.now(),
      }).eq("id", ex.id);
    } else {
      await supabase.from(TABLE).insert(recToRow(rec));
    }
    await fetchAll();
  } catch { /* offline → local cache only */ }
  finally { pendingWrites--; }
}

async function pushDecrement(sku: string, qty: number) {
  if (!supabase) return;
  pendingWrites++;
  try {
    const { data } = await supabase.from(TABLE).select("*").ilike("sku", sku.trim()).order("ts", { ascending: false });
    let remaining = qty;
    for (const r of ((data as Row[] | null) ?? [])) {
      if (remaining <= 0) break;
      const take = Math.min(Number(r.qty) || 0, remaining);
      remaining -= take;
      const newQty = (Number(r.qty) || 0) - take;
      if (newQty > 0) await supabase.from(TABLE).update({ qty: newQty }).eq("id", r.id);
      else await supabase.from(TABLE).delete().eq("id", r.id);
    }
    await fetchAll();
  } catch { /* offline → local cache only */ }
  finally { pendingWrites--; }
}

// Load shared inventory on startup and subscribe to realtime changes so every
// screen and operator stays in sync.
if (typeof window !== "undefined" && supabase) {
  fetchAll();
  supabase
    .channel("putaway_records_changes")
    .on("postgres_changes", { event: "*", schema: "public", table: TABLE }, () => { if (pendingWrites === 0) fetchAll(); })
    .subscribe();
}

/** Record a completed putaway. Called from the Putaway page on KEEP.
 *  If the same SKU is stored in the same bin + tray, the quantities are
 *  combined into the existing record instead of creating a duplicate. */
export function addPutaway(rec: Omit<PutawayRecord, "ts">) {
  const sku = rec.sku.trim().toUpperCase();
  const bin = rec.binId.trim().toUpperCase();
  const tray = rec.trayId.trim().toUpperCase();

  const idx = records.findIndex(
    (r) =>
      r.sku.trim().toUpperCase() === sku &&
      r.binId.trim().toUpperCase() === bin &&
      r.trayId.trim().toUpperCase() === tray,
  );

  if (idx >= 0) {
    // Same item, same location → top up the existing stock.
    const existing = records[idx];
    const merged: PutawayRecord = {
      ...existing,
      qty: (Number(existing.qty) || 0) + (Number(rec.qty) || 0),
      description: rec.description || existing.description,
      storingType: rec.storingType,
      partition: rec.partition,
      bins: rec.bins && rec.bins.length ? rec.bins : existing.bins,
      heightMm: rec.heightMm ?? existing.heightMm,
      ts: Date.now(),
    };
    records = [merged, ...records.slice(0, idx), ...records.slice(idx + 1)];
  } else {
    records = [{ ...rec, ts: Date.now() }, ...records];
  }
  persist();
  emit();
  // Persist to the shared server store (merges there the same way).
  void pushAdd({ ...rec, ts: Date.now() } as PutawayRecord);
}

export function getRecords() { return records; }

/** Total units currently stored in a given bin (matched case-insensitively). */
export function getBinUsage(binId: string): number {
  const key = binId.trim().toUpperCase();
  if (!key) return 0;
  return records
    .filter((r) => r.binId.trim().toUpperCase() === key)
    .reduce((sum, r) => sum + (Number(r.qty) || 0), 0);
}

/**
 * Decrement stock for a SKU by `qty` when an order is picked.
 * Works by reducing qty on the most-recent matching record(s) in order,
 * removing a record entirely when its qty hits zero.
 */
export function decrementSku(sku: string, qty: number) {
  const key = sku.trim().toUpperCase();
  let remaining = qty;
  const next: PutawayRecord[] = [];
  for (const r of records) {
    if (remaining <= 0 || r.sku.trim().toUpperCase() !== key) {
      next.push(r);
      continue;
    }
    const take = Math.min(r.qty, remaining);
    remaining -= take;
    const newQty = r.qty - take;
    if (newQty > 0) next.push({ ...r, qty: newQty });
    // qty === 0 → drop the record (bin freed)
  }
  records = next;
  persist();
  emit();
  void pushDecrement(sku, qty);
}

/** Aggregate availability for a SKU from all putaway records. */
export function lookupBySku(sku: string): Availability | null {
  const key = sku.trim().toUpperCase();
  if (!key) return null;
  const matches = records.filter((r) => r.sku.trim().toUpperCase() === key);
  if (matches.length === 0) return null;
  const latest = matches[0]; // newest first
  const available = matches.reduce((sum, r) => sum + (Number(r.qty) || 0), 0);
  return { bin: latest.binId, tray: latest.trayId, available, description: latest.description };
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

/** Subscribe a component to inventory changes. */
export function usePutawayRecords() {
  return useSyncExternalStore(subscribe, getRecords, getRecords);
}

export type LowStockItem = { sku: string; description: string; qty: number };

/** Reactive list of SKUs whose total on-hand quantity is low (0 < qty < threshold). */
export function useLowStock(): LowStockItem[] {
  const recs = usePutawayRecords();
  const { lowStockThreshold } = useConfig();
  return useMemo(() => {
    const map = new Map<string, LowStockItem>();
    for (const r of recs) {
      const key = r.sku.trim().toUpperCase();
      if (!key) continue;
      const cur = map.get(key) ?? { sku: key, description: r.description, qty: 0 };
      cur.qty += Number(r.qty) || 0;
      if (!cur.description && r.description) cur.description = r.description;
      map.set(key, cur);
    }
    return [...map.values()].filter((i) => i.qty > 0 && i.qty < lowStockThreshold);
  }, [recs, lowStockThreshold]);
}
