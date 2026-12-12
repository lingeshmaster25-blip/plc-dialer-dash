import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { hmiApi, type PlcStatus } from "@/lib/hmi-api";
import { useActivity, useDashboardMetrics } from "@/lib/dashboard-store";
import { useLowStock, usePutawayRecords } from "@/lib/inventory-store";
import { useConfig } from "@/lib/config-store";
import { computeFreeSpace } from "@/lib/free-space";
import {
  Bell, Clock, Wifi, User, Home, Upload, Download, Package,
  Search, AlertTriangle, Settings, CheckCircle2,
  Truck, ClipboardList, AlertCircle, X, LogOut, FlaskConical, RotateCcw, Ruler,
} from "lucide-react";

// `to` is the route each button navigates to. Only "/" and "/putaway"
// exist today — extend these as new module pages are added.
const NAV_BUTTONS = [
  { label: "PUTAWAY", sub: "Store Items", Icon: Upload, to: "/putaway" },
  { label: "PICKLIST", sub: "Retrieve Items", Icon: Download, to: "/picklist" },
  { label: "ORDERS", sub: "Manage Orders", Icon: Package, to: "/orders" },
  { label: "SEARCH", sub: "Find Items", Icon: Search, to: "/search" },
  { label: "MAINTENANCE", sub: "Check Status", Icon: Clock, to: "/maintenance" },
  { label: "TROUBLESHOOT", sub: "Manage Alerts", Icon: AlertCircle, to: "/troubleshoot" },
  { label: "SETTINGS", sub: "System Config", Icon: Settings, to: "/settings" },
] as const;

export const CARD_SHADOW = "0 1px 3px rgba(16,24,40,0.08)";

function DonutChart({ pct, size = 128 }: { pct: number; size?: number }) {
  const r = 52;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - pct / 100);
  return (
    <svg width={size} height={size} viewBox="0 0 130 130" style={{ flexShrink: 0 }}>
      <circle cx="65" cy="65" r={r} fill="none" stroke="#e5e7eb" strokeWidth="14" />
      <circle cx="65" cy="65" r={r} fill="none" stroke="#22c55e" strokeWidth="14"
        strokeDasharray={circ} strokeDashoffset={offset}
        strokeLinecap="round" transform="rotate(-90 65 65)" />
      <text x="65" y="62" textAnchor="middle" fontSize="19" fontWeight="700" fill="#111827">{pct}%</text>
      <text x="65" y="78" textAnchor="middle" fontSize="8.5" fill="#9ca3af" letterSpacing="1.2">AVAILABLE</text>
    </svg>
  );
}

function StatCard({ Icon, color, label, value }: { Icon: typeof Clock; color: string; label: string; value: string }) {
  return (
    <div style={{
      background: "#fff", borderRadius: 10, padding: "16px 18px",
      border: "1px solid #edeff2", boxShadow: CARD_SHADOW,
      display: "flex", alignItems: "center", gap: 14,
    }}>
      <Icon size={30} color={color} strokeWidth={2} style={{ flexShrink: 0 }} />
      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <span style={{ fontSize: 13, color: "#6b7280", fontWeight: 400 }}>{label}</span>
        <span style={{ fontSize: 20, fontWeight: 800, color: "#111827", lineHeight: 1.05, whiteSpace: "nowrap" }}>{value}</span>
      </div>
    </div>
  );
}

function PopRow({ label, value, dot }: { label: string; value: string; dot?: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "7px 0", fontSize: 13 }}>
      <span style={{ color: "#6b7280" }}>{label}</span>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "#111827", fontWeight: 600 }}>
        {dot ? <span style={{ width: 8, height: 8, borderRadius: "50%", background: dot }} /> : null}{value}
      </span>
    </div>
  );
}

/**
 * Shared app frame: dark navbar, the right-hand stats/activity/inventory
 * column, and the bottom navigation. `children` fills the large left panel.
 */
export function DashboardShell({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [status, setStatus] = useState<PlcStatus | null>(null);
  const prevRef = useRef<PlcStatus | null>(null);
  const [now, setNow] = useState(new Date());
  const [estop, setEstop] = useState(false);
  const [estopArmed, setEstopArmed] = useState(false); // "click ESTOP again" step — arms the Deactivate button
  const autoResetTimer = useRef<number | null>(null);
  const m = useDashboardMetrics();
  const activity = useActivity();
  const lowStock = useLowStock();
  const records = usePutawayRecords();
  const { totalTrays, trayHeightMm } = useConfig();
  const [showFullModal, setShowFullModal] = useState(false);
  const prevFull = useRef(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [wifiOpen, setWifiOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  const triggerReset = () => {
    try {
      Promise.resolve(hmiApi.writeTag("Reset_PB", true))
        .then(() => { window.setTimeout(() => { hmiApi.writeTag("Reset_PB", false).catch(() => {}); }, 400); })
        .catch(() => {});
    } catch {}
  };

  // Click #1 on the dashboard E-STOP button: activates M5.5 and shows the
  // overlay. ~2.5s later it auto-pulses Reset_PB (M0.2), matching the
  // header Reset button's behavior.
  const triggerEstop = () => {
    setEstop(true);
    setEstopArmed(false);
    // Best-effort hardware stop; ignore errors when no PLC backend is present.
    try { Promise.resolve(hmiApi.stop()).catch(() => {}); } catch {}
    try { Promise.resolve(hmiApi.writeTag("Emergency_Stop_CMD", true)).catch(() => {}); } catch {}
    if (autoResetTimer.current) window.clearTimeout(autoResetTimer.current);
    autoResetTimer.current = window.setTimeout(() => {
      triggerReset();
      autoResetTimer.current = null;
    }, 2500);
  };

  // Click #2: tapping the "ESTOP ACTIVATED" indicator in the overlay arms
  // the Deactivate button — it does nothing to M5.5 by itself.
  const armEstop = () => setEstopArmed(true);

  // Click #3: only once armed does Deactivate actually release M5.5.
  const deactivateEstop = () => {
    if (!estopArmed) return;
    setEstop(false);
    setEstopArmed(false);
    try { Promise.resolve(hmiApi.writeTag("Emergency_Stop_CMD", false)).catch(() => {}); } catch {}
  };

  useEffect(() => () => { if (autoResetTimer.current) window.clearTimeout(autoResetTimer.current); }, []);

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      try {
        const s = await hmiApi.status();
        if (cancelled) return;
        prevRef.current = s;
        setStatus(s);
      } catch {}
    };
    tick();
    const id = setInterval(tick, 500);
    return () => { cancelled = true; clearInterval(id); };
  }, []);

  const isRunning = !estop && (status?.connected ?? true);

  // Notifications: low-stock minus dismissed; a dismissed item re-alerts if it clears then recurs.
  const visibleNotifs = lowStock.filter((it) => !dismissed.has(it.sku));
  const lowKey = lowStock.map((i) => i.sku).join("|");
  useEffect(() => {
    setDismissed((prev) => {
      const live = new Set(lowKey ? lowKey.split("|") : []);
      const next = new Set<string>();
      for (const s of prev) if (live.has(s)) next.add(s);
      return next.size === prev.size ? prev : next;
    });
  }, [lowKey]);
  const dismissNotif = (sku: string) => setDismissed((prev) => new Set(prev).add(sku));

  // Module-fullness alert: warn app-wide when there's no (or almost no) free space.
  const freeSpace = computeFreeSpace(records, totalTrays, trayHeightMm, 0);
  const totalFree = freeSpace.reduce((a, f) => a + f.free, 0);
  const moduleFull = totalFree <= 0;
  const nearlyFull = !moduleFull && totalFree <= trayHeightMm; // under one tray left

  // Pop up once when the module becomes full; auto-clears when space frees up.
  useEffect(() => {
    if (moduleFull && !prevFull.current) setShowFullModal(true);
    if (!moduleFull) setShowFullModal(false);
    prevFull.current = moduleFull;
  }, [moduleFull]);

  return (
    <div style={{
      display: "flex", flexDirection: "column",
      height: "100%", width: "100%", overflow: "hidden",
      fontFamily: "'Inter','Segoe UI',sans-serif",
      background: "#d4d7db",
    }}>

      {/* ───────────────── NAVBAR ───────────────── */}
      <header style={{
        display: "flex", alignItems: "center", justifyContent: "space-between",
        background: "#021135", padding: "0 26px",
        height: 64, flexShrink: 0, zIndex: 10, position: "relative",
      }}>
        <img src="/trilo-logo.png" alt="Trilo Automation" style={{ height: 100, objectFit: "contain", cursor: "pointer" }}
          onClick={() => navigate({ to: "/" })} />

        {/* Status pill — absolutely centered */}
        <div style={{
          position: "absolute", left: "50%", top: "50%", transform: "translate(-50%,-50%)",
          background: isRunning ? "#0b6b32" : "#7f1d1d",
          border: `2px solid ${isRunning ? "#22c55e" : "#ef4444"}`,
          borderRadius: 999, padding: "9px 54px",
          boxShadow: isRunning ? "0 0 18px rgba(34,197,94,0.45)" : "0 0 18px rgba(239,68,68,0.45)",
        }}>
          <span style={{ color: "#fff", fontWeight: 700, fontSize: 14, letterSpacing: "3px" }}>
            {isRunning ? "RUNNING" : "STOPPED"}
          </span>
        </div>

        {/* Right icons */}
        <div style={{ display: "flex", alignItems: "center", gap: 26 }}>
          <button
            onClick={() => navigate({ to: "/free-space" })}
            aria-label="Free Space"
            title="Free Space — where the incoming bin fits"
            style={{
              display: "flex", alignItems: "center", gap: 7,
              background: pathname === "/free-space" ? "#0058f1" : "transparent",
              border: pathname === "/free-space" ? "1px solid #0058f1" : "1px solid #2a3a5c",
              borderRadius: 999, padding: "6px 14px", cursor: "pointer",
              transition: "background .15s, border-color .15s",
            }}
            onMouseEnter={(e) => { if (pathname !== "/free-space") e.currentTarget.style.background = "#122048"; }}
            onMouseLeave={(e) => { if (pathname !== "/free-space") e.currentTarget.style.background = "transparent"; }}
          >
            <Ruler size={16} color="#fff" strokeWidth={2} />
            <span style={{ color: "#fff", fontSize: 13, fontWeight: 700, letterSpacing: "0.4px" }}>Free Space</span>
          </button>
          <button
            onClick={() => navigate({ to: "/testing" })}
            aria-label="Testing"
            title="Testing — manual bin & tray call"
            style={{
              display: "flex", alignItems: "center", gap: 7,
              background: pathname === "/testing" ? "#0058f1" : "transparent",
              border: pathname === "/testing" ? "1px solid #0058f1" : "1px solid #2a3a5c",
              borderRadius: 999, padding: "6px 14px", cursor: "pointer",
              transition: "background .15s, border-color .15s",
            }}
            onMouseEnter={(e) => { if (pathname !== "/testing") e.currentTarget.style.background = "#122048"; }}
            onMouseLeave={(e) => { if (pathname !== "/testing") e.currentTarget.style.background = "transparent"; }}
          >
            <FlaskConical size={16} color="#fff" strokeWidth={2} />
            <span style={{ color: "#fff", fontSize: 13, fontWeight: 700, letterSpacing: "0.4px" }}>Testing</span>
          </button>
          <button
            onClick={triggerReset}
            aria-label="Reset"
            title="Reset — pulses Reset_PB (M0.2)"
            style={{
              display: "flex", alignItems: "center", gap: 7,
              background: "transparent", border: "1px solid #2a3a5c",
              borderRadius: 999, padding: "6px 14px", cursor: "pointer",
              transition: "background .15s",
            }}
            onMouseEnter={(e) => { e.currentTarget.style.background = "#122048"; }}
            onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}
          >
            <RotateCcw size={16} color="#fff" strokeWidth={2} />
            <span style={{ color: "#fff", fontSize: 13, fontWeight: 700, letterSpacing: "0.4px" }}>Reset</span>
          </button>
          <Home size={19} color="#c7cdd8" strokeWidth={2} style={{ cursor: "pointer" }}
            onClick={() => navigate({ to: "/" })} />
          <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
            <button
              onClick={() => setNotifOpen((o) => !o)}
              aria-label="Notifications"
              style={{ background: "none", border: "none", padding: 0, cursor: "pointer", position: "relative", display: "flex", alignItems: "center" }}
            >
              <Bell size={19} color="#c7cdd8" strokeWidth={2} />
              {visibleNotifs.length > 0 && (
                <span style={{
                  position: "absolute", top: -7, right: -8, minWidth: 16, height: 16,
                  background: "#ef4444", color: "#fff", borderRadius: 999, fontSize: 10, fontWeight: 700,
                  display: "flex", alignItems: "center", justifyContent: "center", padding: "0 4px",
                  border: "1.5px solid #021135",
                }}>
                  {visibleNotifs.length}
                </span>
              )}
            </button>

            {notifOpen && (
              <>
                <div onClick={() => setNotifOpen(false)} style={{ position: "fixed", inset: 0, zIndex: 40 }} />
                <div style={{
                  position: "absolute", top: "calc(100% + 16px)", right: 0, width: 344, zIndex: 50,
                  background: "#fff", borderRadius: 12, border: "1px solid #e5e7eb",
                  boxShadow: "0 18px 50px rgba(0,0,0,0.22)", overflow: "hidden",
                }}>
                  <div style={{ padding: "13px 18px", borderBottom: "1px solid #eceef1", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ fontSize: 15, fontWeight: 700, color: "#111827" }}>Notifications</span>
                    <span style={{ fontSize: 12, color: "#6b7280" }}>{visibleNotifs.length} new</span>
                  </div>
                  <div style={{ maxHeight: 340, overflowY: "auto" }}>
                    {visibleNotifs.length === 0 ? (
                      <div style={{ padding: "24px 18px", textAlign: "center", color: "#9ca3af", fontSize: 14 }}>
                        No notifications.
                      </div>
                    ) : visibleNotifs.map((it) => (
                      <div key={it.sku} style={{ display: "flex", gap: 12, padding: "13px 18px", borderBottom: "1px solid #f3f4f6", alignItems: "center" }}>
                        <div style={{ width: 34, height: 34, borderRadius: 8, background: "#fff7d6", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                          <AlertTriangle size={17} color="#eab308" strokeWidth={2.4} />
                        </div>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ fontSize: 14, fontWeight: 600, color: "#111827" }}>Low stock: {it.sku}</div>
                          <div style={{ fontSize: 12.5, color: "#6b7280", lineHeight: 1.35 }}>
                            {it.description || "Item"} — only {it.qty} unit{it.qty === 1 ? "" : "s"} remaining.
                          </div>
                        </div>
                        <button
                          onClick={() => dismissNotif(it.sku)}
                          aria-label="Dismiss"
                          title="Dismiss"
                          style={{
                            flexShrink: 0, background: "none", border: "none", cursor: "pointer",
                            color: "#9ca3af", padding: 4, display: "flex", alignItems: "center", justifyContent: "center", borderRadius: 6,
                          }}
                          onMouseEnter={(e) => { e.currentTarget.style.background = "#f3f4f6"; e.currentTarget.style.color = "#4b5563"; }}
                          onMouseLeave={(e) => { e.currentTarget.style.background = "none"; e.currentTarget.style.color = "#9ca3af"; }}
                        >
                          <X size={15} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
          <span style={{
            color: "#dbe0ea", fontSize: 14, fontWeight: 600,
            fontVariantNumeric: "tabular-nums", letterSpacing: "0.5px",
            minWidth: 96, textAlign: "center",
          }}>
            {now.toLocaleTimeString()}
          </span>
          {/* Network status */}
          <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
            <button onClick={() => setWifiOpen((o) => !o)} aria-label="Network status"
              style={{ background: "none", border: "none", padding: 0, cursor: "pointer", display: "flex", alignItems: "center" }}>
              <Wifi size={19} color="#c7cdd8" strokeWidth={2} />
            </button>
            {wifiOpen && (
              <>
                <div onClick={() => setWifiOpen(false)} style={{ position: "fixed", inset: 0, zIndex: 40 }} />
                <div style={{
                  position: "absolute", top: "calc(100% + 16px)", right: 0, width: 240, zIndex: 50,
                  background: "#fff", borderRadius: 12, border: "1px solid #e5e7eb",
                  boxShadow: "0 18px 50px rgba(0,0,0,0.22)", overflow: "hidden",
                }}>
                  <div style={{ padding: "12px 16px", borderBottom: "1px solid #eceef1", fontSize: 14, fontWeight: 700, color: "#111827" }}>Network</div>
                  <div style={{ padding: "6px 16px 12px" }}>
                    <PopRow label="Connection" value="Connected" dot="#22c55e" />
                    <PopRow label="Signal" value="Strong" />
                    <PopRow label="PLC link" value={isRunning ? "Online" : "Offline"} dot={isRunning ? "#22c55e" : "#ef4444"} />
                  </div>
                </div>
              </>
            )}
          </div>

          <div style={{ width: 1, height: 26, background: "#2a3a5c" }} />

          {/* Profile */}
          <div style={{ position: "relative" }}>
            <button onClick={() => setProfileOpen((o) => !o)} aria-label="Profile"
              style={{
                width: 36, height: 36, borderRadius: "50%",
                background: "radial-gradient(circle at 50% 35%, #5b6b86 0%, #2b3852 70%, #1b2436 100%)",
                border: "1.5px solid #3a4866",
                display: "flex", alignItems: "center", justifyContent: "center",
                cursor: "pointer", overflow: "hidden", padding: 0,
              }}>
              <User size={18} color="#d7dce6" />
            </button>
            {profileOpen && (
              <>
                <div onClick={() => setProfileOpen(false)} style={{ position: "fixed", inset: 0, zIndex: 40 }} />
                <div style={{
                  position: "absolute", top: "calc(100% + 16px)", right: 0, width: 248, zIndex: 50,
                  background: "#fff", borderRadius: 12, border: "1px solid #e5e7eb",
                  boxShadow: "0 18px 50px rgba(0,0,0,0.22)", overflow: "hidden",
                }}>
                  <div style={{ padding: "14px 16px", borderBottom: "1px solid #eceef1", display: "flex", alignItems: "center", gap: 12 }}>
                    <div style={{ width: 38, height: 38, borderRadius: "50%", background: "#eef3ff", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                      <User size={20} color="#0058f1" />
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 14, fontWeight: 700, color: "#111827" }}>Operator</div>
                      <div style={{ fontSize: 12.5, color: "#6b7280" }}>Trilo Automation</div>
                    </div>
                  </div>
                  <div style={{ padding: "6px 16px 8px" }}>
                    <PopRow label="System" value={isRunning ? "Running" : "Stopped"} dot={isRunning ? "#22c55e" : "#ef4444"} />
                    <PopRow label="Access" value="Standard" />
                  </div>
                  <div style={{ borderTop: "1px solid #eceef1" }}>
                    <button onClick={() => { setProfileOpen(false); navigate({ to: "/troubleshoot" }); }}
                      style={{ width: "100%", textAlign: "left", background: "none", border: "none", cursor: "pointer", padding: "12px 16px", fontSize: 13.5, fontWeight: 600, color: "#0058f1" }}
                      onMouseEnter={(e) => { e.currentTarget.style.background = "#f5f8ff"; }}
                      onMouseLeave={(e) => { e.currentTarget.style.background = "none"; }}>
                      Open Manual Control
                    </button>
                  </div>
                  <div style={{ borderTop: "1px solid #eceef1" }}>
                    <button
                      onClick={() => {
                        setProfileOpen(false);
                        try { localStorage.removeItem("trilo.auth"); } catch { /* ignore */ }
                        navigate({ to: "/login" });
                      }}
                      style={{ width: "100%", textAlign: "left", background: "none", border: "none", cursor: "pointer", padding: "12px 16px", fontSize: 13.5, fontWeight: 700, color: "#db0000", display: "flex", alignItems: "center", gap: 9 }}
                      onMouseEnter={(e) => { e.currentTarget.style.background = "#fff5f5"; }}
                      onMouseLeave={(e) => { e.currentTarget.style.background = "none"; }}>
                      <LogOut size={16} color="#db0000" strokeWidth={2.2} />
                      Log out
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      {/* ──────────── Module-fullness alert (all screens) ──────────── */}
      {(moduleFull || nearlyFull) && (
        <div style={{
          flexShrink: 0, display: "flex", alignItems: "center", gap: 10,
          padding: "9px 16px", fontSize: 13, fontWeight: 600, zIndex: 9,
          background: moduleFull ? "#fdecea" : "#fff6e6",
          borderBottom: `1px solid ${moduleFull ? "#f5c3bf" : "#f3dca2"}`,
          color: moduleFull ? "#b23b32" : "#8a5a00",
        }}>
          <AlertTriangle size={16} />
          {moduleFull
            ? "Module full — no free space. Retrieve an order to free a tray before storing."
            : `Module almost full — only ${totalFree} mm free (less than one tray). Retrieve an order soon.`}
        </div>
      )}

      {/* ───────────────── BODY ───────────────── */}
      <div style={{
        display: "flex", flex: 1, overflow: "hidden",
        gap: 10, padding: "10px 10px 0 10px",
      }}>

        {/* Left panel (page content) */}
        <div style={{
          flex: 1, background: "#fff", borderRadius: 10,
          border: "1px solid #edeff2", boxShadow: CARD_SHADOW,
          display: "flex", overflow: "hidden", minWidth: 0,
        }}>
          {children}
        </div>

        {/* Right column */}
        <div style={{
          width: 332, flexShrink: 0, minWidth: 0,
          display: "flex", flexDirection: "column",
          gap: 10, overflow: "hidden",
        }}>

          {/* 2×2 stat cards */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <StatCard Icon={Clock} color="#22c55e" label="Uptime" value={m.uptime} />
            <StatCard Icon={Package} color="#f97316" label="Orders" value={String(m.orders)} />
            <StatCard Icon={Truck} color="#2563eb" label="Active Order" value={m.activeOrder} />
            <StatCard Icon={ClipboardList} color="#a21caf" label="Queue" value={String(m.queue)} />
          </div>

          {/* Recent Activity */}
          <div style={{ height: 200, flexShrink: 0, display: "flex", flexDirection: "column", background: "#fff", borderRadius: 10, padding: "16px 18px", border: "1px solid #edeff2", boxShadow: CARD_SHADOW }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, flexShrink: 0 }}>
              <span style={{ fontWeight: 700, fontSize: 13, color: "#111827", letterSpacing: "0.6px" }}>RECENT ACTIVITY</span>
              <span
                onClick={() => navigate({ to: "/orders" })}
                style={{ color: "#2563eb", fontSize: 12.5, cursor: "pointer", fontWeight: 600 }}
                onMouseEnter={(e) => { e.currentTarget.style.textDecoration = "underline"; }}
                onMouseLeave={(e) => { e.currentTarget.style.textDecoration = "none"; }}
              >
                View all activity
              </span>
            </div>
            <div style={{ flex: 1, minHeight: 0, overflowY: "auto", display: "flex", flexDirection: "column", gap: 11 }}>
              {activity.length === 0 ? (
                <span style={{ fontSize: 11, color: "#9ca3af" }}>No recent activity.</span>
              ) : activity.map((item, i) => (
                <div key={i} style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0, flexShrink: 0 }}>
                  <CheckCircle2 size={15} color="#fff" fill="#22c55e" style={{ flexShrink: 0 }} />
                  <span style={{ fontSize: 11, color: "#6b7280", width: 52, flexShrink: 0 }}>{item.time}</span>
                  <span style={{ fontSize: 11, fontWeight: 700, color: "#111827", width: 108, flexShrink: 0 }}>{item.action}</span>
                  <span style={{ fontSize: 11, color: "#9ca3af", flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{item.detail}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Inventory Overview */}
          <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", background: "#fff", borderRadius: 10, padding: "16px 18px", border: "1px solid #edeff2", boxShadow: CARD_SHADOW }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, flexShrink: 0 }}>
              <span style={{ fontWeight: 700, fontSize: 13, color: "#111827", letterSpacing: "0.6px" }}>INVENTORY OVERVIEW</span>
              <span
                onClick={() => navigate({ to: "/search" })}
                style={{ color: "#2563eb", fontSize: 12.5, cursor: "pointer", fontWeight: 600 }}
                onMouseEnter={(e) => { e.currentTarget.style.textDecoration = "underline"; }}
                onMouseLeave={(e) => { e.currentTarget.style.textDecoration = "none"; }}
              >
                View all
              </span>
            </div>
            <div style={{ flex: 1, minHeight: 0, display: "flex", alignItems: "center", gap: 16 }}>
              <div style={{ display: "flex", alignItems: "center", flexShrink: 0 }}>
                <DonutChart pct={m.availablePct} size={150} />
              </div>
              <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "space-evenly", alignSelf: "stretch", paddingTop: 4, paddingBottom: 4 }}>
                {[
                  { label: "Total Trays", val: m.totalTrays },
                  { label: "Available", val: m.available },
                  { label: "Total Bins", val: m.totalBins },
                  { label: "SKUs", val: m.skus },
                ].map((r) => (
                  <div key={r.label} style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ fontSize: 12.5, color: "#6b7280" }}>{r.label}</span>
                    <span style={{ fontSize: 14, fontWeight: 700, color: "#111827" }}>{r.val}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

        </div>
      </div>

      {/* ───────────────── BOTTOM NAV ───────────────── */}
      <div style={{
        display: "flex", flexShrink: 0, gap: 10,
        height: 150, padding: "10px",
      }}>
        {NAV_BUTTONS.map(({ label, sub, Icon, to }) => {
          const active = pathname === to;
          const restShadow = active ? "0 3px 12px rgba(0,88,241,0.22)" : CARD_SHADOW;
          return (
          <Link key={label}
            to={to}
            style={{
              flex: 1, background: active ? "#eef3ff" : "#fff", borderRadius: 10,
              border: active ? "1.5px solid #0058f1" : "1px solid #edeff2", boxShadow: restShadow,
              cursor: "pointer", display: "flex", flexDirection: "column",
              alignItems: "center", justifyContent: "center", gap: 9,
              padding: "10px 6px", transition: "box-shadow .15s, transform .12s",
              textDecoration: "none",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.boxShadow = "0 8px 18px rgba(16,24,40,0.18)";
              e.currentTarget.style.transform = "translateY(-3px)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.boxShadow = restShadow;
              e.currentTarget.style.transform = "translateY(0)";
            }}
          >
            <div style={{
              width: 56, height: 56, borderRadius: "50%", background: active ? "#0058f1" : "#a7a7a7",
              display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
            }}>
              <Icon size={26} color="#fff" strokeWidth={2} />
            </div>
            <span style={{ fontWeight: 700, fontSize: 14, color: active ? "#0058f1" : "#111827", letterSpacing: "0.3px", whiteSpace: "nowrap" }}>
              {label}
            </span>
            <span style={{ fontSize: 12, color: active ? "#3b6fd4" : "#6b7280", whiteSpace: "nowrap" }}>{sub}</span>
          </Link>
          );
        })}

        {/* E-STOP */}
        <button
          onClick={estop ? undefined : triggerEstop}
          disabled={estop}
          title={estop ? "E-STOP is activated — use the overlay to deactivate" : "Activate E-STOP (M5.5)"}
          style={{
          flex: 1, background: estop ? "#7f1d1d" : "#db0000", borderRadius: 10, border: "none",
          boxShadow: CARD_SHADOW, cursor: estop ? "not-allowed" : "pointer", display: "flex",
          flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 8,
          transition: "background .15s",
        }}
          onMouseEnter={(e) => { if (!estop) e.currentTarget.style.background = "#c40000"; }}
          onMouseLeave={(e) => { if (!estop) e.currentTarget.style.background = "#db0000"; }}
        >
          <AlertTriangle size={40} color="#fff" strokeWidth={2.25} />
          <span style={{ color: "#fff", fontWeight: 800, fontSize: 18, letterSpacing: "1px" }}>
            {estop ? "ESTOP ACTIVATED" : "E-STOP"}
          </span>
        </button>
      </div>

      {/* ───────────── EMERGENCY STOP OVERLAY ───────────── */}
      {estop && (
        <div style={{
          position: "fixed", inset: 0, zIndex: 1000,
          display: "flex", alignItems: "center", justifyContent: "center",
          background: "rgba(120,0,0,0.28)", backdropFilter: "blur(4px)", WebkitBackdropFilter: "blur(4px)",
        }}>
          <div style={{
            background: "#fff", borderRadius: 20, border: "3px solid #db0000",
            boxShadow: "0 24px 70px rgba(0,0,0,0.35)", padding: "40px 56px",
            display: "flex", flexDirection: "column", alignItems: "center", gap: 18,
            width: "min(560px, 90%)", textAlign: "center",
          }}>
            {/* Tap this to arm — mirrors the dashboard E-STOP button ("click ESTOP again") */}
            <button
              onClick={armEstop}
              title={estopArmed ? "Armed — press Deactivate below to release" : "Tap to arm release"}
              style={{
                display: "flex", flexDirection: "column", alignItems: "center", gap: 14,
                background: "none", border: "none", padding: 0, cursor: "pointer", width: "100%",
              }}
            >
              <div style={{
                width: 84, height: 84, borderRadius: "50%",
                background: estopArmed ? "#fff3cd" : "#fde2e2",
                display: "flex", alignItems: "center", justifyContent: "center",
                boxShadow: estopArmed ? "0 0 0 6px rgba(234,179,8,0.18)" : "0 0 0 6px rgba(219,0,0,0.10)",
                transition: "background .15s, box-shadow .15s",
              }}>
                <AlertTriangle size={46} color={estopArmed ? "#b45309" : "#db0000"} strokeWidth={2.4} />
              </div>
              <span style={{ fontSize: 28, fontWeight: 800, color: estopArmed ? "#b45309" : "#db0000", letterSpacing: "0.5px" }}>
                {estopArmed ? "READY TO DEACTIVATE" : "EMERGENCY STOP ACTIVATED"}
              </span>
            </button>

            <span style={{ fontSize: 17, color: "#4b5563", lineHeight: 1.4 }}>
              {estopArmed
                ? "Press Deactivate to release the E-STOP and resume operation."
                : "All operations have been halted. Tap the indicator above, then press Deactivate to release."}
            </span>

            <div style={{ display: "flex", gap: 14, marginTop: 6 }}>
              <button
                onClick={deactivateEstop}
                disabled={!estopArmed}
                title={estopArmed ? "Release E-STOP (M5.5 = 0)" : "Tap the indicator above first"}
                style={{
                  background: estopArmed ? "#1e8449" : "#c9ccd1",
                  color: "#fff", fontSize: 18, fontWeight: 700,
                  border: "none", borderRadius: 10, padding: "14px 46px",
                  cursor: estopArmed ? "pointer" : "not-allowed",
                  transition: "background .15s",
                }}
                onMouseEnter={(e) => { if (estopArmed) e.currentTarget.style.background = "#196e3c"; }}
                onMouseLeave={(e) => { if (estopArmed) e.currentTarget.style.background = "#1e8449"; }}
              >
                Deactivate
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ───────────── MODULE-FULL POP-UP ───────────── */}
      {showFullModal && (
        <div style={{
          position: "fixed", inset: 0, zIndex: 1100,
          display: "flex", alignItems: "center", justifyContent: "center",
          background: "rgba(80,10,10,0.30)", backdropFilter: "blur(4px)", WebkitBackdropFilter: "blur(4px)",
        }}>
          <div style={{
            background: "#fff", borderRadius: 18, border: "3px solid #b23b32",
            boxShadow: "0 24px 70px rgba(0,0,0,0.35)", padding: "32px 44px",
            display: "flex", flexDirection: "column", alignItems: "center", gap: 14,
            width: "min(480px, 90%)", textAlign: "center",
          }}>
            <div style={{
              width: 72, height: 72, borderRadius: "50%", background: "#fde2e2",
              display: "flex", alignItems: "center", justifyContent: "center",
            }}>
              <AlertTriangle size={40} color="#b23b32" strokeWidth={2.3} />
            </div>
            <span style={{ fontSize: 22, fontWeight: 800, color: "#b23b32" }}>Module Full</span>
            <span style={{ fontSize: 15, color: "#4b5563", lineHeight: 1.5 }}>
              There's no free space left in the module. Retrieve an order to free a tray before storing anything new.
            </span>
            <button
              onClick={() => setShowFullModal(false)}
              style={{
                marginTop: 6, background: "#b23b32", color: "#fff", fontSize: 16, fontWeight: 700,
                border: "none", borderRadius: 10, padding: "12px 44px", cursor: "pointer",
              }}
            >
              OK
            </button>
          </div>
        </div>
      )}

    </div>
  );
}
