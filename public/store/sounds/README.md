# Store flipbook sounds

## page-flip.wav

The page-turn sound the Store flipbook plays on each turn (muted until the
reader's first tap; never with prefers-reduced-motion).

- **Source:** Wikimedia Commons, [File:Turning a page.ogg](https://commons.wikimedia.org/wiki/File:Turning_a_page.ogg)
  (originally PDSounds record 304, http://www.pdsounds.org/sounds/turning_a_page)
- **Author:** planish (recorded 2007-07-05; transferred to Commons by Fæ)
- **Licence:** Public domain (Commons licence tag `PD`, "Public domain"; PDSounds published only public-domain recordings). No attribution required; credited here anyway.
- **What we changed:** from the 1.1 s turn previously kept in this file (itself a cut of 1.38 s–2.48 s of the original), we kept only the quiet paper rustle at 0.06 s–0.32 s (1.44 s–1.70 s of the original ogg) and discarded the loud snap that used to play. The shipped file is mono 22.05 kHz 16-bit PCM WAV (about 11.5 KB, 260 ms). The audible rustle is about 200 ms, followed by about 60 ms of trailing silence. There is no real fade-in (the first sample is already near full level).

### What the reader plays

Each turn plays the whole short clip from the start, quietly. The constants
are in `src/lib/store/flip-sound.ts`:

- `FLIP_OFFSET_S = 0`: play from the start of the rustle.
- `FLIP_DURATION_S = 0.26`: the full 260 ms file (about 200 ms audible rustle, then about 60 ms of trailing silence; about 250–270 ms with the small random pitch change per turn).
- `FLIP_FADE_S = 0.06`: a 60 ms gain fade-out at the end of the clip, which lands on the trailing silence.
- `FLIP_GAIN = 0.2`: low volume (the previous snap played at 0.7).

The clip is fetched and decoded once into Web Audio when the reader opens.
Every turn starts a fresh source at once, and the previous one is cut, so
quick turns never queue up. The HTMLAudioElement fallback (used only where
there is no Web Audio) reuses one element and restarts it, at the same gain.
