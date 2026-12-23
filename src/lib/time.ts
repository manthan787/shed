/** Format seconds as m:ss.cc */
export function formatTime(seconds: number, precise = true): string {
  const s = Math.max(0, seconds);
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  const whole = Math.floor(rest);
  const ss = String(whole).padStart(2, "0");
  if (!precise) return `${m}:${ss}`;
  const cc = String(Math.floor((rest - whole) * 100)).padStart(2, "0");
  return `${m}:${ss}.${cc}`;
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function css(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
