import { useState, type ReactNode } from "react";
import { t } from "../i18n/ko";

// Line icons (24px grid, stroke 1.8), the same set as the Figma draft.
const paths = {
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM20 20l-4-4",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21c0-4.4 3.6-8 8-8s8 3.6 8 8",
  back: "m15 18-6-6 6-6",
  close: "M18 6 6 18M6 6l12 12",
  chev: "m9 18 6-6-6-6",
  clock: "M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17ZM12 7.5V12l3 2",
  bell: "M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15ZM10 20a2 2 0 0 0 4 0",
  play: "M8 5v14l11-7z",
  check: "m5 12.5 4.5 4.5L19 7.5",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  star: "m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  receipt: "M6 3h12v18l-3-2-3 2-3-2-3 2V3ZM9 8h6M9 12h6",
  chevDown: "m6 9 6 6 6-6",
  arrow: "M5 12h14M13 6l6 6-6 6",
  grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  live: "M3 6h18v13H3zM10 9.5v6l5-3z",
  shield: "M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6zM8.5 12l2.5 2.5 4.5-4.5",
  truck: "M3 6h11v10H3zM14 9h4l3 3v4h-7M7 19.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM17 19.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z",
  globe: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3Z",
  camera: "M4 8h3l2-3h6l2 3h3v11H4zM12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z",
  sliders: "M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4",
} as const;
export type IconName = keyof typeof paths;

export function Icon({ name, size = 22, filled = false, stroke = 1.8 }: { name: IconName; size?: number; filled?: boolean; stroke?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor"
      strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}

/** Round color swatch; two hex values make it two-tone. */
export function Swatch({ hex1, hex2, size = 14 }: { hex1?: string | null; hex2?: string | null; size?: number }) {
  if (!hex1) return null;
  const bg = hex2 ? `linear-gradient(135deg, ${hex1} 50%, ${hex2} 50%)` : hex1;
  return <span className="sw" style={{ width: size, height: size, background: bg }} />;
}

export function Stepper({ value, onChange, min = 1, max = 99, label }: { value: number; onChange: (v: number) => void; min?: number; max?: number; label: string }) {
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button type="button" aria-label="-" disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}>
        <Icon name="minus" size={16} />
      </button>
      <b aria-live="polite">{value}</b>
      <button type="button" aria-label="+" disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}>
        <Icon name="plus" size={16} />
      </button>
    </div>
  );
}

/** Product badge (components board): 신상, 품절 임박, 품절, 검수 완료. */
export function Badge({ kind, children }: { kind: "new" | "low" | "sold" | "inspected" | "number"; children: ReactNode }) {
  return <span className={`badge b-${kind}`}>{children}</span>;
}

/** The red "on air" dot; red is used only for LIVE. */
export function LiveDot() {
  return <i className="livedot" aria-hidden="true" />;
}

export function ErrorBanner({ text }: { text?: string }) {
  if (!text) return null;
  return (
    <div className="err" role="alert">
      {text}
    </div>
  );
}

const statusClass: Record<string, string> = {
  pending_payment: "t-wait",
  paid: "t-paid",
  inspecting: "t-insp",
  customs_check: "t-insp",
  shipped: "t-ship",
  delivered: "t-done",
  completed: "t-done",
  canceled: "t-cancel",
};

export function OrderStatus({ status }: { status: string }) {
  return <span className={`stag ${statusClass[status] ?? ""}`}>{t.orders.status[status] ?? status}</span>;
}

export function CopyButton({ text, children }: { text: string; children?: ReactNode }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-sec btn-xs"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
    >
      {done ? t.app.copied : (children ?? t.app.copy)}
    </button>
  );
}

/** A product photo, or a tinted empty square. */
export function Photo({ src, size, radius = 12, alt = "" }: { src?: string; size?: number | string; radius?: number; alt?: string }) {
  const style = { width: size, height: size, borderRadius: radius };
  return src ? <img className="photo" src={src} alt={alt} style={style} loading="lazy" /> : <span className="photo photo-empty" style={style} />;
}
