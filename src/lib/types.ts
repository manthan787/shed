export interface Region {
  start: number;
  end: number;
}

export interface Marker {
  id: string;
  time: number;
  label: string;
}

/** The visible time window of the waveform, in seconds. */
export interface View {
  start: number;
  end: number;
}
