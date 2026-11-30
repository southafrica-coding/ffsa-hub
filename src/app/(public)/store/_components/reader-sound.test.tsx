/** @vitest-environment happy-dom */
// Background music in the reader (useReaderSound). The page-flip engine is
// mocked out: these tests cover only the music path.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/store/flip-sound", () => ({
  createFlipSound: () => ({ init: vi.fn(), unlock: vi.fn(), play: vi.fn(), dispose: vi.fn(), enabled: false }),
}));

import { useReaderSound } from "./reader-sound";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Fake = { src: string; paused: boolean; loop: boolean; volume: number; preload: string; currentTime: number; play: ReturnType<typeof vi.fn>; pause: () => void; onerror: null | (() => void); error: null };
let audios: Fake[] = [];
let playImpl: () => Promise<void>;

class FakeAudio {
  src = "";
  paused = true;
  loop = false;
  volume = 1;
  preload = "";
  currentTime = 0;
  onerror: null | (() => void) = null;
  error = null;
  play = vi.fn(() => playImpl().then(() => void (this.paused = false)));
  pause = () => void (this.paused = true);
  constructor() {
    audios.push(this as unknown as Fake);
  }
}

let sound: ReturnType<typeof useReaderSound>;
function Probe({ musicUrl }: { musicUrl: string | null }) {
  sound = useReaderSound({ musicUrl });
  return <button data-sound-toggle onClick={sound.toggle}>speaker</button>;
}

let host: HTMLDivElement, root: Root | null = null;
const render = (musicUrl: string | null) => act(() => root!.render(<Probe musicUrl={musicUrl} />));
const tap = async () => {
  await act(async () => {
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  });
};
const notAllowed = () => Promise.reject(Object.assign(new Error("play() needs a gesture"), { name: "NotAllowedError" }));

beforeEach(() => {
  audios = [];
  playImpl = () => Promise.resolve();
  vi.stubGlobal("Audio", FakeAudio);
  window.localStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("reader background music", () => {
  it("doesn't try to play before a gesture, then starts on the first tap", async () => {
    render("https://storage.test/song.mp3");
    expect(audios).toHaveLength(1);
    expect(audios[0].loop).toBe(true);
    expect(audios[0].play).not.toHaveBeenCalled();
    await tap();
    expect(audios[0].play).toHaveBeenCalledTimes(1);
    expect(sound.musicState).toBe("playing");
  });

  it("autoplay blocked (link arrived after the first tap): shows blocked and retries on the next tap", async () => {
    render(null);
    await tap(); // unlocks with no music yet
    playImpl = notAllowed;
    await act(async () => render("https://storage.test/song.mp3"));
    expect(audios[0].play).toHaveBeenCalledTimes(1);
    expect(sound.musicState).toBe("blocked");
    playImpl = () => Promise.resolve();
    await tap();
    expect(audios[0].play).toHaveBeenCalledTimes(2);
    expect(sound.musicState).toBe("playing");
  });

  it("the speaker button plays blocked music instead of muting", async () => {
    render(null);
    await tap();
    playImpl = notAllowed;
    await act(async () => render("https://storage.test/song.mp3"));
    expect(sound.musicState).toBe("blocked");
    expect(sound.on).toBe(true);
    playImpl = () => Promise.resolve();
    await act(async () => (host.querySelector("[data-sound-toggle]") as HTMLButtonElement).click());
    expect(sound.on).toBe(true);
    expect(sound.musicState).toBe("playing");
  });

  it("a file that won't play surfaces as error and is logged, not swallowed", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    playImpl = () => Promise.reject(Object.assign(new Error("no supported source"), { name: "NotSupportedError" }));
    render("https://storage.test/song.mp3");
    await tap();
    expect(sound.musicState).toBe("error");
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("no music: nothing is created and the state stays idle", async () => {
    render(null);
    await tap();
    expect(audios).toHaveLength(0);
    expect(sound.hasMusic).toBe(false);
    expect(sound.musicState).toBe("idle");
  });
});
