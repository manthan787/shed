import { useState } from "react";
import { engine } from "../lib/engine";

/**
 * Use your own Google client for Drive sync. Builds from GitHub have one
 * built in; this is for builds without it.
 */
export function DriveSetup({ onSave, onClose }: { onSave: (id: string, secret: string) => Promise<unknown>; onClose: () => void }) {
  const [id, setId] = useState("");
  const [secret, setSecret] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSave(id, secret);
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };
  return (
    <div className="overlay" onPointerDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="dialog drive-setup" role="dialog" aria-labelledby="drive-title" onKeyDown={(e) => e.stopPropagation()}>
        <h2 id="drive-title">Set up Google Drive sync</h2>
        <p className="insp-hint">
          This copy of Shed doesn’t have a Google client built in. Make one in your Google account (it’s free) and paste it here. You only do this once.
        </p>
        <ol className="drive-steps">
          <li>
            In <a
              href="https://console.cloud.google.com/"
              onClick={(e) => {
                e.preventDefault();
                void engine.openExternal("https://console.cloud.google.com/").catch(() => window.open("https://console.cloud.google.com/", "_blank"));
              }}
            >
              Google Cloud Console
            </a>, make a project and turn on the <b>Google Drive API</b>.
          </li>
          <li>
            Under <b>Google Auth Platform</b>, set up the app (audience: External), add the scope <code>…/auth/drive.file</code>, then <b>Publish app</b> so
            sign-in doesn’t run out after a week.
          </li>
          <li>
            Under <b>Clients</b>, make a client of type <b>Desktop app</b>, and copy its ID and secret below.
          </li>
        </ol>
        <form
          className="drive-form"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label>
            <span>Client ID</span>
            <input autoFocus value={id} onChange={(e) => setId(e.target.value)} placeholder="1234-abc.apps.googleusercontent.com" spellCheck={false} />
          </label>
          <label>
            <span>Client secret</span>
            <input value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="GOCSPX-…" spellCheck={false} />
          </label>
          {error && <p className="drive-error">{error}</p>}
          <footer className="dialog-actions">
            <button type="button" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="primary" disabled={busy || !id.trim()}>
              {busy ? "Waiting for Google…" : "Save and connect"}
            </button>
          </footer>
        </form>
      </div>
    </div>
  );
}
