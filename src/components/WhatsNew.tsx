import { Fragment, type ReactNode } from "react";
import type { Release } from "../lib/changelog";

/** Release notes after an update (or before one): each version's changes. */
export function WhatsNew({ heading, releases, onClose, action }: { heading: string; releases: Release[]; onClose: () => void; action?: ReactNode }) {
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog whats-new" role="dialog" aria-labelledby="wn-title">
        <h2 id="wn-title">{heading}</h2>
        <div className="wn-body">
          {releases.map((r) => (
            <section key={r.version}>
              <h3>
                Shed {r.version}
                {r.title && <span>{r.title}</span>}
              </h3>
              <Markdown text={r.body} />
            </section>
          ))}
        </div>
        <footer className="dialog-actions">
          {action}
          <button className="primary" onClick={onClose} autoFocus>
            Done
          </button>
        </footer>
      </div>
    </div>
  );
}

/** The changelog's markdown: bold lines as headings, "- " lists, **bold** and `code` inline. */
function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let items: string[] = [];
  const flush = () => {
    if (items.length) blocks.push(<ul key={blocks.length}>{items.map((t, i) => <li key={i}>{inline(t)}</li>)}</ul>);
    items = [];
  };
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (t.startsWith("- ")) items.push(t.slice(2));
    else {
      flush();
      if (!t) continue;
      const head = /^\*\*(.+)\*\*$/.exec(t) ?? /^#{3,}\s*(.+)$/.exec(t);
      blocks.push(head ? <h4 key={blocks.length}>{head[1]}</h4> : <p key={blocks.length}>{inline(t)}</p>);
    }
  }
  flush();
  return <>{blocks}</>;
}

function inline(s: string): ReactNode {
  return s.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? (
      <strong key={i}>{part.slice(2, -2)}</strong>
    ) : part.startsWith("`") && part.endsWith("`") ? (
      <code key={i}>{part.slice(1, -1)}</code>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    ),
  );
}
