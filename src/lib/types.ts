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
