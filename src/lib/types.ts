export interface Region {
  start: number;
  end: number;
}

export interface Marker {
  id: string;
  time: number;
  label: string;
  /** Index into SECTION_COLORS. */
  color?: number;
  /**
   * Where the section ends, for one marked as a span (drawn in the section
   * strip). Without it a section runs to the next one, or the end of the track.
   */
  end?: number;
}

/** The end of section `i` (markers sorted by time): its own end, cut short by the next section. */
export function sectionEnd(markers: Marker[], i: number, duration: number): number {
  const next = markers[i + 1]?.time ?? duration;
  const own = markers[i]?.end;
  return own !== undefined && own > markers[i].time ? Math.min(own, next) : next;
}

/** The visible time window of the arrangement, in seconds. */
export interface View {
  start: number;
  end: number;
}

/** Muted section colours, in the spirit of DAW marker palettes. */
export const SECTION_COLORS = [
  "#d9705b",
  "#e09f4f",
  "#cdb84e",
  "#79b86a",
  "#4fafc4",
  "#6c8ceb",
  "#a07ddc",
  "#d16fa2",
];

export const markerColor = (m: Marker, index: number) =>
  SECTION_COLORS[(m.color ?? index) % SECTION_COLORS.length];
