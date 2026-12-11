/**
 * Server-side inventory store — the single source of truth for put-away
 * records, shared by every operator and every screen.
 *
 * Records are persisted to a JSON file on disk so they survive restarts and
 * are the same no matter which browser/computer opens the HMI. The client
 * (src/lib/inventory-store.ts) reads from and writes to this via the
 * /inventory endpoints, and keeps a localStorage copy only as an offline
 * fallback.
 */
const fs = require("fs");
const path = require("path");
const os = require("os");

// Where inventory lives. Override with INVENTORY_FILE / TRILO_DATA_DIR if the
// default isn't writable in a packaged build.
const DATA_DIR =
  process.env.TRILO_DATA_DIR || path.join(os.homedir(), ".trilo");
const FILE = process.env.INVENTORY_FILE || path.join(DATA_DIR, "inventory.json");

function ensureDir() {
  try { fs.mkdirSync(path.dirname(FILE), { recursive: true }); } catch (_) { /* ignore */ }
}

/** Combine records sharing the same SKU + bin + tray into one (sums qty). */
function coalesce(list) {
  const order = [];
  const map = new Map();
  for (const r of list) {
    if (!r) continue;
    const k = `${String(r.sku || "").trim().toUpperCase()}|${String(r.binId || "").trim().toUpperCase()}|${String(r.trayId || "").trim().toUpperCase()}`;
    const ex = map.get(k);
    if (ex) {
      map.set(k, { ...ex, qty: (Number(ex.qty) || 0) + (Number(r.qty) || 0), ts: Math.max(ex.ts || 0, r.ts || 0) });
    } else {
      map.set(k, { ...r });
      order.push(k);
    }
  }
  return order.map((k) => map.get(k));
}

function load() {
  try {
    const raw = fs.readFileSync(FILE, "utf8");
    const arr = JSON.parse(raw);
    if (Array.isArray(arr)) return coalesce(arr);
  } catch (_) { /* no file yet */ }
  return [];
}

let records = load();

function save() {
  ensureDir();
  try { fs.writeFileSync(FILE, JSON.stringify(records), "utf8"); }
  catch (e) { console.error("[inventory] save failed:", e.message); }
}

function list() { return records; }

/** Record a completed put-away; merges qty when SKU+bin+tray already exist. */
function add(rec) {
  const sku = String(rec.sku || "").trim().toUpperCase();
  const bin = String(rec.binId || "").trim().toUpperCase();
  const tray = String(rec.trayId || "").trim().toUpperCase();
  const idx = records.findIndex(
    (r) =>
      String(r.sku || "").trim().toUpperCase() === sku &&
      String(r.binId || "").trim().toUpperCase() === bin &&
      String(r.trayId || "").trim().toUpperCase() === tray,
  );
  if (idx >= 0) {
    const ex = records[idx];
    const merged = {
      ...ex,
      qty: (Number(ex.qty) || 0) + (Number(rec.qty) || 0),
      description: rec.description || ex.description,
      storingType: rec.storingType || ex.storingType,
      partition: rec.partition || ex.partition,
      bins: rec.bins && rec.bins.length ? rec.bins : ex.bins,
      heightMm: rec.heightMm != null ? rec.heightMm : ex.heightMm,
      ts: Date.now(),
    };
    records = [merged, ...records.slice(0, idx), ...records.slice(idx + 1)];
  } else {
    records = [{ ...rec, ts: Date.now() }, ...records];
  }
  save();
  return records;
}

/** Reduce stock for a SKU by qty (order picked); drops records that hit zero. */
function decrementSku(sku, qty) {
  const key = String(sku || "").trim().toUpperCase();
  let remaining = Number(qty) || 0;
  const next = [];
  for (const r of records) {
    if (remaining <= 0 || String(r.sku || "").trim().toUpperCase() !== key) { next.push(r); continue; }
    const take = Math.min(Number(r.qty) || 0, remaining);
    remaining -= take;
    const newQty = (Number(r.qty) || 0) - take;
    if (newQty > 0) next.push({ ...r, qty: newQty });
  }
  records = next;
  save();
  return records;
}

/** Replace the whole set (used for one-time migration from a browser). */
function replace(list) {
  records = coalesce(Array.isArray(list) ? list : []);
  save();
  return records;
}

function clear() { records = []; save(); return records; }

module.exports = { list, add, decrementSku, replace, clear, FILE };
