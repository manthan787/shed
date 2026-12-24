import { createContext, useContext, useId } from "react";

/** Which sidebar sections are folded, shared so any panel can use `Section`. */
export const SectionFolds = createContext<{ folded: string[]; toggle: (id: string) => void }>({ folded: [], toggle: () => {} });

/** A foldable sidebar section: click the header to fold it; the value stays visible. */
export function Section({ id, title, value, className, children }: { id: string; title: string; value?: React.ReactNode; className?: string; children: React.ReactNode }) {
  const { folded, toggle } = useContext(SectionFolds);
  const closed = folded.includes(id);
  const bodyId = useId();
  return (
    <section className={`insp-row ${closed ? "folded" : ""} ${className ?? ""}`}>
      <button className="insp-head" onClick={() => toggle(id)} aria-expanded={!closed} aria-controls={bodyId}>
        <svg className="chev" width="10" height="10" viewBox="0 0 10 10" aria-hidden>
          <path d="M3 2l3.5 3L3 8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="insp-label">{title}</span>
        {value !== undefined && <span className="insp-value">{value}</span>}
      </button>
      {!closed && (
        <div className="insp-body" id={bodyId}>
          {children}
        </div>
      )}
    </section>
  );
}
