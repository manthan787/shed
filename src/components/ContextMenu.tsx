import { useEffect, useRef } from "react";

export type MenuItem =
  | { label: string; shortcut?: string; danger?: boolean; onSelect: () => void }
  | { swatches: string[]; selected?: number; onSelect: (i: number) => void }
  | "separator";

export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", esc, true);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", esc, true);
    };
  }, [onClose]);

  const left = Math.min(x, window.innerWidth - 220);
  const top = Math.min(y, window.innerHeight - 40 * items.length);
  return (
    <div className="menu" ref={ref} style={{ left, top }} role="menu">
      {items.map((item, i) => {
        if (item === "separator") return <div key={i} className="menu-sep" />;
        if ("swatches" in item)
          return (
            <div key={i} className="menu-swatches">
              {item.swatches.map((c, j) => (
                <button
                  key={c}
                  className={`swatch ${item.selected === j ? "on" : ""}`}
                  style={{ background: c }}
                  onClick={() => {
                    item.onSelect(j);
                    onClose();
                  }}
                  aria-label={`Colour ${j + 1}`}
                />
              ))}
            </div>
          );
        return (
          <button
            key={i}
            role="menuitem"
            className={`menu-item ${item.danger ? "danger" : ""}`}
            onClick={() => {
              item.onSelect();
              onClose();
            }}
          >
            <span>{item.label}</span>
            {item.shortcut && <kbd>{item.shortcut}</kbd>}
          </button>
        );
      })}
    </div>
  );
}
