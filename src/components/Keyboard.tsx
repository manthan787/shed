import { useEffect, useRef, useState } from "react";
import { isBlackKey, noteName } from "../lib/chords";
import { css } from "../lib/time";

const LOWEST = 21; // A0
const HIGHEST = 108; // C8
const WHITE_COUNT = 52;

/** Computer-keyboard layout for musical typing (as in Logic / GarageBand). */
export const TYPING_KEYS: Record<string, number> = {
  a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11,
  k: 12, o: 13, l: 14, p: 15, ";": 16, "'": 17,
};

interface Props {
  /** Strength (0..1) of each key in the recording at the playhead. */
  heard: number[];
  /** Notes held right now (MIDI, typing or mouse). */
  held: Set<number>;
  /** Notes held only by the sustain pedal. */
  sustained: Set<number>;
  typingOctave: number | null;
  onNoteOn: (note: number) => void;
  onNoteOff: (note: number) => void;
}

interface KeyRect {
  note: number;
  x: number;
  w: number;
  h: number;
  black: boolean;
}

function layout(width: number, height: number): KeyRect[] {
  const ww = width / WHITE_COUNT;
  const keys: KeyRect[] = [];
  let white = 0;
  for (let n = LOWEST; n <= HIGHEST; n++) {
    if (isBlackKey(n)) {
      keys.push({ note: n, x: white * ww - ww * 0.31, w: ww * 0.62, h: height * 0.62, black: true });
    } else {
      keys.push({ note: n, x: white * ww, w: ww, h: height, black: false });
      white++;
    }
  }
  return keys;
}

export function Keyboard({ heard, held, sustained, typingOctave, onNoteOn, onNoteOff }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const mouseNote = useRef<number | null>(null);

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(ref.current!);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const c = ref.current;
    if (!c || size.w === 0) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(size.w * dpr);
    c.height = Math.round(size.h * dpr);
    const ctx = c.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const colors = {
      white: css("--key-white"),
      black: css("--key-black"),
      line: css("--key-line"),
      heard: css("--heard"),
      played: css("--played"),
      label: css("--text-faint"),
    };
    const font = getComputedStyle(document.documentElement).fontFamily;
    const keys = layout(size.w, size.h);
    const typingLabels = new Map<number, string>();
    if (typingOctave !== null) {
      for (const [k, off] of Object.entries(TYPING_KEYS)) typingLabels.set(typingOctave + off, k.toUpperCase());
    }

    const drawKey = (k: KeyRect) => {
      const r = k.black ? 2.5 : 3.5;
      ctx.beginPath();
      ctx.roundRect(k.x + 0.5, -r, k.w - 1, k.h + r - 0.5, r);
      ctx.fillStyle = k.black ? colors.black : colors.white;
      ctx.fill();
      // What's sounding in the recording: a glow rising from the key's front.
      const s = heard[k.note - LOWEST] ?? 0;
      if (s > 0.02) {
        const g = ctx.createLinearGradient(0, k.h, 0, k.h * 0.15);
        g.addColorStop(0, colors.heard);
        g.addColorStop(1, "transparent");
        ctx.globalAlpha = Math.min(1, s * 1.1);
        ctx.fillStyle = g;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      // What you're playing.
      const isHeld = held.has(k.note);
      if (isHeld || sustained.has(k.note)) {
        ctx.globalAlpha = isHeld ? 0.95 : 0.45;
        ctx.fillStyle = colors.played;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      if (!k.black) {
        ctx.strokeStyle = colors.line;
        ctx.stroke();
      }
      const typing = typingLabels.get(k.note);
      ctx.textAlign = "center";
      if (typing) {
        ctx.font = `600 10px ${font}`;
        ctx.fillStyle = isHeld ? "#fff" : k.black ? "#c9cbd1" : "#4a4d55";
        ctx.fillText(typing, k.x + k.w / 2, k.h - (k.black ? 10 : 26));
      }
      if (!k.black && k.note % 12 === 0) {
        ctx.font = `500 9.5px ${font}`;
        ctx.fillStyle = isHeld ? "#fff" : colors.label;
        ctx.fillText(noteName(k.note), k.x + k.w / 2, k.h - 9);
      }
      ctx.textAlign = "start";
    };

    ctx.clearRect(0, 0, size.w, size.h);
    keys.filter((k) => !k.black).forEach(drawKey);
    keys.filter((k) => k.black).forEach(drawKey);
  }, [size, heard, held, sustained, typingOctave]);

  const noteAt = (e: React.PointerEvent): number | null => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const keys = layout(size.w, size.h);
    const black = keys.find((k) => k.black && x >= k.x && x <= k.x + k.w && y <= k.h);
    if (black) return black.note;
    return keys.find((k) => !k.black && x >= k.x && x < k.x + k.w)?.note ?? null;
  };

  const release = () => {
    if (mouseNote.current !== null) onNoteOff(mouseNote.current);
    mouseNote.current = null;
  };

  return (
    <canvas
      ref={ref}
      className="keyboard"
      onPointerDown={(e) => {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        const n = noteAt(e);
        if (n !== null) {
          mouseNote.current = n;
          onNoteOn(n);
        }
      }}
      onPointerMove={(e) => {
        if (mouseNote.current === null) return;
        const n = noteAt(e);
        if (n !== null && n !== mouseNote.current) {
          onNoteOff(mouseNote.current);
          mouseNote.current = n;
          onNoteOn(n);
        }
      }}
      onPointerUp={release}
      onPointerCancel={release}
    />
  );
}
