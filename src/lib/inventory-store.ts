import { useMemo, useSyncExternalStore } from "react";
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

// ── Shared server store ────────────────────────────────────────────────────
// Inventory lives on the local server (single source of truth, shared by every
// operator/screen). The localStorage above is only an offline fallback cache.
// When the server is unreachable (e.g. the hosted preview with no gateway), the
// app transparently keeps using the local cache.
const API_BASE =
  (import.meta.env.VITE_HMI_API as string | undefined)?.replace(/\/$/, "") ||
  "http://localhost:4000";

let pendingWrites = 0;

function applyServer(list: PutawayRecord[]) {
  records = coalesce(Array.isArray(list) ? list : []);
  persist();
  emit();
}

async function refreshFromServer() {
  if (pendingWrites > 0) return; // don't clobber an in-flight local change
  try {
    const res = await fetch(`${API_BASE}/inventory`, { headers: { Accept: "application/json" } });
    if (!res.ok) return;
    const data = await res.json();
    if (data && Array.isArray(data.records)) applyServer(data.records);
  } catch { /* server offline → keep local cache */ }
}

async function pushAdd(rec: PutawayRecord) {
  pendingWrites++;
  try {
    const res = await fetch(`${API_BASE}/inventory`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(rec),
    });
    if (res.ok) { const d = await res.json(); if (d && Array.isArray(d.records)) applyServer(d.records); }
  } catch { /* offline → local cache only */ }
  finally { pendingWrites--; }
}

async function pushDecrement(sku: string, qty: number) {
  pendingWrites++;
  try {
    const res = await fetch(`${API_BASE}/inventory/decrement`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sku, qty }),
    });
    if (res.ok) { const d = await res.json(); if (d && Array.isArray(d.records)) applyServer(d.records); }
  } catch { /* offline → local cache only */ }
  finally { pendingWrites--; }
}

// Load the shared inventory on startup and keep every screen in sync.
if (typeof window !== "undefined") {
  refreshFromServer();
  window.setInterval(refreshFromServer, 3000);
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
