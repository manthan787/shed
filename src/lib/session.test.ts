import { beforeEach, describe, expect, it } from "vitest";
import { forgetSong, listSongs, loadSession, saveSession, touchSong, defaultSession } from "./session";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
});

describe("song list", () => {
  it("migrates the old recents, newest first", () => {
    store.set("shed:recent", JSON.stringify(["/b.mp3", "/a.mp3"]));
    expect(listSongs().map((s) => s.path)).toEqual(["/b.mp3", "/a.mp3"]);
  });

  it("moves an opened song to the top and keeps when it was added", () => {
    touchSong("/a.mp3", 10);
    const added = listSongs()[0].addedAt;
    touchSong("/b.mp3", 20);
    touchSong("/a.mp3", 10);
    const songs = listSongs();
    expect(songs.map((s) => s.path)).toEqual(["/a.mp3", "/b.mp3"]);
    expect(songs[0].addedAt).toBe(added);
  });

  it("forgetting a song keeps its work", () => {
    touchSong("/a.mp3", 10);
    saveSession("/a.mp3", { ...defaultSession(), takes: [{ id: "t", index: 1, notes: [], speed: 1 }], selectedTake: "t" });
    forgetSong("/a.mp3");
    expect(listSongs()).toHaveLength(0);
    expect(loadSession("/a.mp3").takes).toHaveLength(1);
  });

  it("old sessions load with no takes", () => {
    store.set("shed:session:/old.mp3", JSON.stringify({ markers: [], speed: 0.8 }));
    expect(loadSession("/old.mp3")).toMatchObject({ takes: [], selectedTake: null, speed: 0.8 });
  });
});
