/** Small stroke icons, drawn on a 16px grid. */
const base = { width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };

export const PlayIcon = () => (
  <svg {...base} stroke="none" fill="currentColor"><path d="M5 3.2v9.6a.6.6 0 0 0 .9.5l7.6-4.8a.6.6 0 0 0 0-1L5.9 2.7a.6.6 0 0 0-.9.5Z" /></svg>
);
export const PauseIcon = () => (
  <svg {...base} stroke="none" fill="currentColor"><rect x="4" y="3" width="2.8" height="10" rx=".7" /><rect x="9.2" y="3" width="2.8" height="10" rx=".7" /></svg>
);
export const ToStartIcon = () => (
  <svg {...base} stroke="none" fill="currentColor"><rect x="3" y="3" width="1.8" height="10" rx=".6" /><path d="M13 3.6v8.8a.6.6 0 0 1-.92.5L5.6 8.5a.6.6 0 0 1 0-1l6.48-4.4a.6.6 0 0 1 .92.5Z" /></svg>
);
export const CycleIcon = () => (
  <svg {...base}><path d="M3 6.5A4 4 0 0 1 7 2.5h3.5" /><path d="m9 1 1.5 1.5L9 4" /><path d="M13 9.5a4 4 0 0 1-4 4H5.5" /><path d="M7 15l-1.5-1.5L7 12" /></svg>
);
export const FolderIcon = () => (
  <svg {...base}><path d="M2 4.5c0-.8.7-1.5 1.5-1.5h3l1.5 1.5h4.5c.8 0 1.5.7 1.5 1.5v5.5c0 .8-.7 1.5-1.5 1.5h-9c-.8 0-1.5-.7-1.5-1.5Z" /></svg>
);
export const LinkIcon = () => (
  <svg {...base}><path d="M6.5 9.5a3 3 0 0 0 4.2 0l2.1-2.1a3 3 0 0 0-4.2-4.2l-.7.7" /><path d="M9.5 6.5a3 3 0 0 0-4.2 0L3.2 8.6a3 3 0 0 0 4.2 4.2l.7-.7" /></svg>
);
export const GearIcon = () => (
  <svg {...base}><circle cx="8" cy="8" r="2.2" /><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" /></svg>
);
export const KeysIcon = () => (
  <svg {...base}><rect x="1.5" y="3" width="13" height="10" rx="1.5" /><path d="M5.5 3v6M10.5 3v6M8 9v4M5.5 9v4M10.5 9v4" /></svg>
);
export const MidiIcon = () => (
  <svg {...base}><circle cx="8" cy="8" r="6" /><circle cx="5" cy="7" r=".6" fill="currentColor" /><circle cx="11" cy="7" r=".6" fill="currentColor" /><circle cx="6.2" cy="10" r=".6" fill="currentColor" /><circle cx="9.8" cy="10" r=".6" fill="currentColor" /><circle cx="8" cy="5" r=".6" fill="currentColor" /></svg>
);
export const RecordIcon = () => (
  <svg {...base} stroke="none" fill="currentColor"><circle cx="8" cy="8" r="4.6" /></svg>
);
export const LibraryIcon = () => (
  <svg {...base}><rect x="2" y="2.5" width="3" height="11" rx=".8" /><rect x="6.5" y="2.5" width="3" height="11" rx=".8" /><path d="m11 3.2 2.6-.7 2 10.4-2.6.7Z" transform="translate(-1.2 0)" /></svg>
);
export const MetronomeIcon = () => (
  <svg {...base}><path d="M5.6 2.5h4.8l2.4 11H3.2Z" /><path d="M3.6 11.5h8.8" /><path d="m8 10 4.5-6.5" /></svg>
);
export const SheetIcon = () => (
  <svg {...base}><path d="M2 4h12M2 6.5h12M2 9h12M2 11.5h12" strokeWidth="1" /><ellipse cx="6" cy="11.5" rx="1.7" ry="1.3" fill="currentColor" stroke="none" transform="rotate(-20 6 11.5)" /><path d="M7.6 11V3.5" /></svg>
);
export const SongsIcon = () => (
  <svg {...base}><path d="M6 12.5V3.5l7-1.5v9" /><circle cx="4.25" cy="12.5" r="1.75" /><circle cx="11.25" cy="11" r="1.75" /></svg>
);
export const SearchIcon = () => (
  <svg {...base}><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3 3" /></svg>
);
export const PracticeIcon = () => (
  <svg {...base}><circle cx="8" cy="8" r="6" /><circle cx="8" cy="8" r="3" /><circle cx="8" cy="8" r=".6" fill="currentColor" /></svg>
);

/** A window with its lower or right part filled: where a pane docks. */
export const DockBottomIcon = () => (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
    <rect x="1.5" y="2.5" width="13" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth="1.3" />
    <path d="M2.2 9h11.6v2.8a1 1 0 0 1-1 1H3.2a1 1 0 0 1-1-1z" fill="currentColor" />
  </svg>
);
export const DockRightIcon = () => (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
    <rect x="1.5" y="2.5" width="13" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth="1.3" />
    <path d="M9.5 3.2h3.3a1 1 0 0 1 1 1v7.6a1 1 0 0 1-1 1H9.5z" fill="currentColor" />
  </svg>
);
export const PencilIcon = () => (
  <svg {...base}><path d="M10.8 2.7a1.6 1.6 0 0 1 2.3 2.3L5.5 12.6 2.5 13.5l.9-3Z" /><path d="m9.6 3.9 2.5 2.5" /></svg>
);
