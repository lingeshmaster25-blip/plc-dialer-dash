import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Ruler, PackageCheck, Layers, Wifi, WifiOff } from "lucide-react";

import { DashboardShell } from "@/components/DashboardShell";
import { hmiApi } from "@/lib/hmi-api";
import { useConfig, setConfig, getConfig } from "@/lib/config-store";
import { usePutawayRecords } from "@/lib/inventory-store";
import {
  activeLightGridHeight,
  computeFreeSpace,
  recommendTray,
} from "@/lib/free-space";

export const Route = createFileRoute("/free-space")({
  component: FreeSpacePage,
});

const NAVY = "#021135";
const BORDER = "#e4e8f0";
const INK = "#0f1b2d";
const MUTED = "#5b6b82";
const FREE = "#12a05c";
const FREE_SOFT = "#e3f6ec";
const OCC = "#a9b8cd";
const OCC_LINE = "#92a3bb";
const ACCENT = "#2563eb";
const FULL = "#b23b32";
const FULL_SOFT = "#fbe9e7";

function FreeSpacePage() {
  const { totalTrays, trayHeightMm, incomingHeights } = useConfig();
  const records = usePutawayRecords();

  const [live, setLive] = useState({ height: 0, trayInput: 0, trayHeight: 0, online: false, sim: true });
  const [preview, setPreview] = useState(0);

  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const st = await hmiApi.status();
        if (!alive) return;
        setLive({
          height: activeLightGridHeight(st.tags, getConfig().incomingHeights),
          trayInput: Number(st.tags?.Tray_Input) || 0,
          trayHeight: Number(st.tags?.Tray_Height_Input) || 0,
          online: st.connected !== false,
          sim: st.simulated === true,
        });
      } catch { if (alive) setLive((p) => ({ ...p, online: false })); }
    };
    poll();
    const id = window.setInterval(poll, 800);
    return () => { alive = false; window.clearInterval(id); };
  }, []);

  // Incoming height: live light grid wins, else manual preview.
  const incoming = live.height || preview;
  // Tray capacity: live Tray_Height_Input (MW80) if sent, else config default.
  const capacity = live.trayHeight > 0 ? live.trayHeight : trayHeightMm;

  const free = useMemo(
    () => computeFreeSpace(records, totalTrays, capacity, incoming),
    [records, totalTrays, capacity, incoming],
  );
  const best = useMemo(() => recommendTray(free), [free]);
  const fitCount = free.filter((f) => f.fits).length;
  const totalFree = free.reduce((a, f) => a + f.free, 0);

  // Percentage of a tray's capacity (0..100), clamped.
  const pct = (mm: number) => Math.max(0, Math.min(100, (mm / capacity) * 100));

  const tile = (k: string, v: React.ReactNode, tone?: "good" | "bad") => (
    <div style={{ background: "#fff", border: `1px solid ${tone === "good" ? "#bfe6cd" : BORDER}`, borderRadius: 12, padding: "12px 14px" }}>
      <div style={{ fontSize: 11, letterSpacing: "1.2px", textTransform: "uppercase", color: MUTED, fontWeight: 700 }}>{k}</div>
      <div style={{ fontSize: 24, fontWeight: 800, marginTop: 4, letterSpacing: "-0.4px", color: tone === "good" ? FREE : tone === "bad" ? FULL : INK, fontVariantNumeric: "tabular-nums" }}>{v}</div>
    </div>
  );

  return (
    <DashboardShell>
      <div style={{ display: "flex", flexDirection: "column", gap: 12, flex: 1, width: "100%", minWidth: 0, minHeight: 0, height: "100%", overflow: "hidden", boxSizing: "border-box", padding: 16 }}>
        <div style={{ flexShrink: 0 }}>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: INK, letterSpacing: "-0.3px" }}>Free Space</h1>
          <p style={{ margin: "3px 0 0", fontSize: 13, color: MUTED }}>
            Free space per tray is capacity minus the bins already stored. Pick the incoming height — the map shows every tray it fits and recommends the tightest.
          </p>
        </div>

        {/* Controls */}
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "stretch", flexShrink: 0 }}>
          <div style={{ background: NAVY, borderRadius: 12, padding: "12px 16px", color: "#fff", minWidth: 250 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11, fontWeight: 700, letterSpacing: "0.5px", color: "#9fb0d8" }}>
              <Ruler size={14} /> INCOMING BIN HEIGHT
              <span style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 5 }}>
                {live.online && !live.sim
                  ? <><Wifi size={12} color="#45d08a" /><span style={{ color: "#45d08a", fontSize: 10.5 }}>LIVE</span></>
                  : <><WifiOff size={12} color="#ffb020" /><span style={{ color: "#ffb020", fontSize: 10.5 }}>{live.sim ? "SIM" : "OFFLINE"}</span></>}
              </span>
            </div>
            <div style={{ fontSize: 36, fontWeight: 800, lineHeight: 1.05, marginTop: 4 }}>
              {incoming > 0 ? incoming : "—"}<span style={{ fontSize: 16, color: "#9fb0d8", fontWeight: 600 }}> mm</span>
            </div>
            <div style={{ fontSize: 11.5, color: "#9fb0d8", marginTop: 2 }}>
              {live.height > 0 ? "sensed by light grid" : incoming > 0 ? "manual preview" : "no bin at the light grid"}
            </div>
            {live.height === 0 && (
              <div style={{ display: "flex", gap: 7, marginTop: 10 }}>
                {incomingHeights.map((h, i) => {
                  const selected = preview > 0 && preview === h;
                  return (
                    <div key={i} onClick={() => setPreview(selected ? 0 : h)}
                      style={{ flex: 1, borderRadius: 8, cursor: "pointer", padding: "5px 6px 6px", textAlign: "center",
                        border: selected ? `1px solid ${ACCENT}` : "1px solid #2a3a5c", background: selected ? ACCENT : "transparent" }}>
                      <div style={{ fontSize: 9.5, fontWeight: 700, letterSpacing: "0.5px", color: selected ? "#dbe6ff" : "#9fb0d8" }}>
                        H{i + 1}
                      </div>
                      <input type="number" value={h}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => {
                          const next = incomingHeights.map((v, j) => (j === i ? Math.max(0, Number(e.target.value) || 0) : v));
                          setConfig({ incomingHeights: next });
                          if (selected) setPreview(next[i]);
                        }}
                        style={{ width: "100%", marginTop: 2, background: "transparent", border: "none", color: "#fff",
                          fontSize: 15, fontWeight: 800, textAlign: "center", outline: "none", MozAppearance: "textfield" }} />
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(120px, 1fr))", gap: 12, flex: 1, minWidth: 260 }}>
            {tile("Trays that fit", <>{fitCount}<span style={{ fontSize: 14, color: MUTED, fontWeight: 600 }}> / {totalTrays}</span></>, fitCount > 0 ? "good" : "bad")}
            {tile("Recommended", best ? `Tray ${best.tray}` : "—", best ? "good" : "bad")}
            {tile("Total free", <>{totalFree}<span style={{ fontSize: 14, color: MUTED, fontWeight: 600 }}> mm</span></>)}
          </div>
        </div>

        {/* Recommendation banner */}
        <div style={{ background: incoming === 0 ? "#f4f6fa" : best ? FREE_SOFT : FULL_SOFT, border: `1px solid ${incoming === 0 ? BORDER : best ? "#bfe6cd" : "#f5c3bf"}`, borderRadius: 12, padding: "11px 16px", display: "flex", alignItems: "center", gap: 14, flexShrink: 0 }}>
          <div style={{ width: 40, height: 40, borderRadius: 12, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", background: incoming === 0 ? "#e7ebf2" : best ? FREE : FULL }}>
            <PackageCheck size={20} color={incoming === 0 ? "#9aa6b8" : "#fff"} />
          </div>
          <div style={{ fontSize: 14, color: INK }}>
            {incoming === 0 ? <span style={{ color: MUTED, fontWeight: 600 }}>Waiting for a bin at the light grid…</span>
              : best ? <><b>Store in Tray {best.tray}</b> — {best.free} mm free, {best.free - incoming} mm left after this bin · {fitCount} tray{fitCount === 1 ? "" : "s"} can fit it</>
              : <><b style={{ color: FULL }}>No free space</b> for a {incoming} mm bin — pick an order to free a tray.</>}
          </div>
          {live.trayInput > 0 && (
            <div style={{ marginLeft: "auto", textAlign: "center", paddingLeft: 14, borderLeft: `1px solid ${BORDER}` }}>
              <div style={{ fontSize: 10.5, color: MUTED, fontWeight: 700 }}>PRESENTED</div>
              <div style={{ fontSize: 22, fontWeight: 800, color: INK }}>T{live.trayInput}</div>
            </div>
          )}
        </div>

        {/* Tray gauges label */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
          <Layers size={14} color={MUTED} />
          <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.5px", color: MUTED }}>
            TRAYS · capacity {capacity} mm{live.trayHeight > 0 ? " (from PLC)" : ""}
          </span>
        </div>

        {/* Tray gauges — single row, stretch to fill remaining height */}
        <div style={{ flex: 1, minHeight: 0, display: "grid", gridTemplateColumns: `repeat(${totalTrays}, minmax(0, 1fr))`, gap: 8 }}>
          {free.map((t) => {
            const freePct = pct(t.free);
            const usedPct = pct(t.used);
            const incPct = pct(incoming);
            const isBest = best?.tray === t.tray;
            const borderColor = isBest ? FREE : live.trayInput === t.tray ? ACCENT : BORDER;
            // Badge: when a bin is present, label by fit; otherwise by occupancy.
            let label: string, badgeBg: string, badgeCol: string;
            if (incoming > 0) {
              if (isBest) { label = "BEST"; badgeBg = FREE; badgeCol = "#fff"; }
              else if (t.fits) { label = "FITS"; badgeBg = FREE_SOFT; badgeCol = FREE; }
              else { label = t.free === 0 ? "FULL" : "NO FIT"; badgeBg = FULL_SOFT; badgeCol = FULL; }
            } else {
              if (t.used === 0) { label = "EMPTY"; badgeBg = FREE_SOFT; badgeCol = FREE; }
              else if (t.free === 0) { label = "FULL"; badgeBg = FULL_SOFT; badgeCol = FULL; }
              else { label = "IN USE"; badgeBg = "#eef1f6"; badgeCol = MUTED; }
            }
            let cum = 0;
            return (
              <div key={t.tray} style={{ background: "#fff", border: `2px solid ${borderColor}`, borderRadius: 11, padding: "8px 7px 8px", boxShadow: isBest ? `0 5px 16px ${FREE}2e` : "0 1px 2px rgba(16,24,40,.05)", display: "flex", flexDirection: "column", minHeight: 0 }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexShrink: 0 }}>
                  <span style={{ fontSize: 14, fontWeight: 800, color: INK }}>T{t.tray}</span>
                  <span style={{ fontSize: 8.5, fontWeight: 700, letterSpacing: "0.3px", padding: "2px 5px", borderRadius: 999,
                    background: badgeBg, color: badgeCol }}>
                    {label}
                  </span>
                </div>
                <div style={{ position: "relative", flex: 1, minHeight: 0, borderRadius: 8, overflow: "hidden", background: "#f5f8fc", border: `1px solid ${BORDER}`, marginTop: 7 }}>
                  {/* free area */}
                  <div style={{ position: "absolute", left: 0, right: 0, top: 0, height: `${freePct}%`, background: FREE_SOFT }} />
                  {freePct >= 12 && (
                    <div style={{ position: "absolute", left: 0, right: 0, top: 5, textAlign: "center", fontSize: 10.5, fontWeight: 700, color: FREE }}>{t.free}</div>
                  )}
                  {/* incoming ghost */}
                  {t.fits && (
                    <div style={{ position: "absolute", left: 0, right: 0, bottom: `${usedPct}%`, height: `${incPct}%`, borderTop: `2px dashed ${ACCENT}`, background: `${ACCENT}30`, display: "flex", alignItems: "center", justifyContent: "center" }}>
                      {incPct >= 9 && <div style={{ fontSize: 9.5, fontWeight: 700, color: ACCENT }}>+{incoming}</div>}
                    </div>
                  )}
                  {/* stored bins from the bottom */}
                  {t.bins.map((h, i) => {
                    const hp = pct(h); const bottom = cum; cum += hp;
                    return (
                      <div key={i} style={{ position: "absolute", left: 0, right: 0, bottom: `${bottom}%`, height: `${hp}%`, background: OCC, borderTop: `1px solid ${OCC_LINE}`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 9.5, fontWeight: 700, color: "#fff" }}>
                        {hp >= 8 ? h : ""}
                      </div>
                    );
                  })}
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 9.5, color: MUTED, marginTop: 5, flexShrink: 0 }}>
                  <span><b style={{ color: INK }}>{t.used}</b></span>
                  <span><b style={{ color: t.fits || incoming === 0 ? FREE : FULL }}>{t.free}</b> free</span>
                </div>
              </div>
            );
          })}
        </div>

        {/* legend */}
        <div style={{ display: "flex", gap: 18, flexWrap: "wrap", alignItems: "center", color: MUTED, fontSize: 12, flexShrink: 0 }}>
          <span style={{ display: "flex", alignItems: "center", gap: 7 }}><span style={{ width: 14, height: 14, borderRadius: 4, background: OCC }} /> Stored bin</span>
          <span style={{ display: "flex", alignItems: "center", gap: 7 }}><span style={{ width: 14, height: 14, borderRadius: 4, background: FREE_SOFT, border: `1px solid ${BORDER}` }} /> Free space</span>
          <span style={{ display: "flex", alignItems: "center", gap: 7 }}><span style={{ width: 14, height: 14, borderRadius: 4, background: `${ACCENT}30`, border: `2px dashed ${ACCENT}` }} /> Incoming bin</span>
          <span style={{ marginLeft: "auto", fontSize: 11.5 }}>Heights come from stored put-away records.</span>
        </div>
      </div>
    </DashboardShell>
  );
}
