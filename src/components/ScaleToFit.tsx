import { useEffect, useState, type ReactNode } from "react";

/**
 * ScaleToFit — makes the whole HMI auto-fit any screen size.
 *
 * The UI is built at a fixed design resolution (DESIGN_W x DESIGN_H). This
 * wrapper renders that canvas and scales it uniformly to fit the actual screen,
 * centred, recomputing on every resize / orientation change. So on a small
 * panel it shrinks, on a 4K panel it grows, and nothing ever gets clipped —
 * the standard approach for industrial touchscreen HMIs.
 *
 * If your target panel's native layout differs, change only these two numbers.
 */
const DESIGN_W = 1920;
const DESIGN_H = 1080;

export function ScaleToFit({ children }: { children: ReactNode }) {
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const recompute = () => {
      // "contain" fit: fully visible on any aspect ratio, never cropped.
      const s = Math.min(window.innerWidth / DESIGN_W, window.innerHeight / DESIGN_H);
      setScale(s > 0 ? s : 1);
    };
    recompute();
    window.addEventListener("resize", recompute);
    window.addEventListener("orientationchange", recompute);
    return () => {
      window.removeEventListener("resize", recompute);
      window.removeEventListener("orientationchange", recompute);
    };
  }, []);

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        overflow: "hidden",
        background: "#021135", // matches the header; any letterbox bars read as a bezel
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <div
        style={{
          width: DESIGN_W,
          height: DESIGN_H,
          flexShrink: 0,
          transform: `scale(${scale})`,
          transformOrigin: "center center",
        }}
      >
        {children}
      </div>
    </div>
  );
}
