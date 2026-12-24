import { beforeEach, describe, expect, it, vi } from "vitest";

// localStorage for the Node test runner.
if (!("localStorage" in globalThis)) {
  const store = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  };
}
(globalThis as { window?: unknown }).window ??= globalThis;

// A Shed folder in memory, standing in for the Tauri commands.
const folder = new Map<string, unknown>();
vi.mock("./engine", () => ({
  engine: {
    songsList: async () => [...folder.values()],
    songSave: async (song: { id: string }) => void folder.set(song.id, structuredClone(song)),
  },
}));
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true }));

const { pull, recordFor, songId } = await import("./sync");
const session = await import("./session");

describe("sync", () => {
  beforeEach(() => {
    folder.clear();
    localStorage.clear();
  });

  it("recognises the same song on another computer", () => {
    const meta = { title: "Superhero", source: "youtube" as const, url: "https://youtu.be/abc" };
    expect(songId("/Users/a/Library/Caches/x.m4a", meta, 200)).toBe(songId("C:\\\\Users\\\\b\\\\y.m4a", meta, 201));
    expect(songId("/Users/a/Music/Blue in Green.m4a", null, 337.2)).toBe(songId("/home/b/audio/blue in green.m4a", null, 337));
    expect(songId("/a/Blue in Green.m4a", null, 337)).not.toBe(songId("/a/Blue in Green.m4a", null, 300));
  });

  it("writes songs the folder hasn't seen, and takes in newer work from elsewhere", async () => {
    // This computer: one song with a marker.
    session.touchSong("/Users/a/Music/Tune.m4a", 120);
    session.saveSession("/Users/a/Music/Tune.m4a", { ...session.defaultSession(), markers: [{ id: "m", time: 1, label: "A" }] });
    await pull(null);
    await new Promise((r) => setTimeout(r, 0));
    expect(folder.size).toBe(1);

    // Another computer changed it later, with the file somewhere else.
    const rec = recordFor(session.listSongs()[0])!;
    folder.set(rec.id, { ...rec, path: "/Users/b/Tune.m4a", updatedAt: rec.updatedAt + 1000, session: { ...rec.session, markers: [{ id: "m", time: 1, label: "Head" }] } });
    expect(await pull(null)).toBe(1);
    expect(session.loadSession("/Users/a/Music/Tune.m4a").markers[0].label).toBe("Head");
    expect(session.listSongs()).toHaveLength(1);
  });

  it("keeps the newer work here, and leaves the open song alone", async () => {
    session.touchSong("/a/Tune.m4a", 120);
    session.saveSession("/a/Tune.m4a", { ...session.defaultSession(), speed: 0.5 });
    const rec = recordFor(session.listSongs()[0])!;
    folder.set(rec.id, { ...rec, updatedAt: rec.updatedAt - 1000, session: { ...rec.session, speed: 0.9 } });
    await pull(null);
    expect(session.loadSession("/a/Tune.m4a").speed).toBe(0.5);
    folder.set(rec.id, { ...rec, updatedAt: rec.updatedAt + 1000, session: { ...rec.session, speed: 0.9 } });
    expect(await pull("/a/Tune.m4a")).toBe(0);
  });

  it("adds songs from other computers to the list", async () => {
    folder.set("x", { schema: 1, id: "x", title: "New", path: "/elsewhere/New.m4a", meta: null, duration: 90, addedAt: 1, openedAt: 2, updatedAt: 3, session: session.defaultSession() });
    expect(await pull(null)).toBe(1);
    expect(session.listSongs().map((s) => s.path)).toContain("/elsewhere/New.m4a");
  });
});

describe("saving a session", () => {
  it("moves the change time only when something changed", async () => {
    localStorage.clear();
    session.saveSession("/t.m4a", session.defaultSession());
    const first = session.sessionUpdatedAt("/t.m4a");
    await new Promise((r) => setTimeout(r, 5));
    session.saveSession("/t.m4a", session.defaultSession());
    expect(session.sessionUpdatedAt("/t.m4a")).toBe(first);
    session.saveSession("/t.m4a", { ...session.defaultSession(), speed: 0.7 });
    expect(session.sessionUpdatedAt("/t.m4a")).toBeGreaterThan(first);
  });
});
