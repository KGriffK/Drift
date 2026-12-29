# Drift

A pocket dérive instrument. Chance deals the sounds, you disturb them by touch and movement. No scores, no accounts, no tracking, no backend.

It runs as a static site on GitHub Pages and works offline once loaded.

## Using it

Press **Begin**. That unlocks audio and asks for motion access (optional). Nothing plays until your first tap on the screen.

The bottom bar has three labelled dials and five buttons. Drag a dial up or down, scroll on it, or use the arrow keys. The in-app Help (under More, or press H) starts with the three things you need, and has the full reference below that.

| Control | Effect |
| --- | --- |
| Tap | A pitched note with a bloom, plus a little of a layer's texture, and a loop that repeats, drifts and fades. x = pan and brightness, y = pitch (pentatonic, high at the top) and length (high is short, low rings). A longer press gives a softer, longer note. Each tap also gets its own random chord, strum or vibrato. |
| Press and hold (0.7 s) | A ring closes in on your finger, then motion is recentred on the current pose. Any shorter press is a tap. |
| Density dial (dots) | How often the background layers play, and how fast tapped loops repeat. Moving it plays a flurry of notes. |
| Drift dial (wave) | How random things are: pitch scatter in the background and how often a loop changes pitch. At 0 loops repeat unchanged. |
| Haze dial (rings) | Filter and reverb, plus a warmer fog on screen. |
| Motion button (tilting phone) | Turns movement on or off. Off, sensors are ignored and only touch drives things. |
| Main sound button (bars) | Five sounds: Bell, Pad, Pluck, Wood, Breath. Remembered between visits. |
| Pause / Play | Freezes sound and picture, and carries on exactly where you were. |
| Get lost button (compass) | New seed, new layers. Plays one soft note per new layer. |
| More button (three dots) | The seed box, Share, Reset, Add audio, Help, and the list of your own clips. |
| Seed box | Type a seed and press Enter to go to it. Leaving the box without Enter keeps the current seed. |
| Share | Opens the share sheet with a link to the current seed, or copies the link. The address bar also always holds the current seed. |
| Reset | Stops every sound at once, clears all loops, recentres motion. Nothing plays until you tap again. Your seed and dials stay. |
| Add audio | Add your own audio (also drag and drop), up to 12 MB per file. The first 60 seconds are kept as a mono WAV in your browser only. The new clip goes straight into the loudest layer. Clips can be removed under More. |

Keyboard: 1 to 9 play notes from low to high, Space pauses, H opens help, Escape closes help and panels.

Each layer has its own colour family, taken from the seed, so you can see which layer made a bloom. The background sky shifts slowly over a few minutes, within warm tones. With the system's "reduce motion" setting on, the sky holds still and blooms fade in place.

A seed recreates the three layers and the Density, Drift and Haze settings. It does not recreate loops you tapped in, and it does not include the main sound. A seed gives the same layers only while the sample pool is the same, so importing or shipping clips changes what old seeds pick. Adding a clip swaps it into the current scene, so the seed shown no longer describes that scene exactly until the next Get lost.

### Motion (all optional, all smoothed)

Movement changes the notes themselves, not just the mix.

| Motion | What it does | Touch alternative |
| --- | --- | --- |
| Turn around | Each layer sits in its own direction. Every 45 degrees also shifts all notes one step along the scale. | Two fingers sideways |
| Tilt left/right | Crossfades and pans the layers strongly, and bends pitch up to two steps. | One finger dragged sideways |
| Tilt forward/back | Haze, by up to 0.6 either way. | Two fingers up or down |
| Move quickly | Density rises, up to +0.6. | none |
| Shake | Clears loops, new drift | Reset button (does this and silences everything) |
| Still for 60 s | Slowly thins out and plays itself | Same, with no touch for 60 s |
| Press and hold | Recentre on the current pose | Press and hold anywhere (also clears touch offsets) |

Rotation is relative to the pose you started in (or last recentred), because compass headings drift. If motion is denied or the device has no sensors, the app works the same through touch.

## Develop

Requires Node 22.12 or newer (Vite 8 and Vitest 5 need it).

```sh
npm install
npm test               # unit tests
npm run dev            # dev server on this computer only
npm run dev:phone      # dev server reachable from your phone on the same network
npm run build          # type-check and production build into dist/
npm run preview        # serve dist/ on this computer
npm run preview:phone  # serve dist/ to your network
```

Only use the `:phone` scripts on a network you trust: they expose the dev server to every device on it.

Motion sensors and the service worker need HTTPS on a phone. The dev server is plain HTTP, so test sensors on the deployed GitHub Pages URL (or tunnel the dev server over HTTPS).

Add `?debug=1` to the URL for a debug panel: seed, layers, audio state, permission result, raw and smoothed sensor values, sensor event counts, stillness timer, loop count, wake lock and service worker state. It doubles as the sensor test screen. Add `?seed=ABCD1234` to start from a given seed.

### Security

- No runtime dependencies and no third-party requests. Imported audio never leaves the device.
- Production builds get a Content Security Policy meta tag (see `vite.config.ts`). It allows only same-origin scripts, styles, fetches and workers, so avoid inline `<script>` and inline `style="…"` attributes in `index.html`. Setting `element.style` from code is fine.
- Text from outside the app (file names, error messages) is always set with `textContent`, never `innerHTML`.
- The deploy workflow gives write access to Pages only in the `deploy` job, which runs no project code. Dependabot (`.github/dependabot.yml`) opens monthly updates for Actions and npm.

### Service worker

`public/sw.js` holds the placeholder `__BUILD__` in its cache name. The build replaces it with a hash of the output file names, so each deploy uses a fresh cache and deletes the old one. The workflow fails if the placeholder is left in.

## Sounds

Drift ships with eight placeholder textures that it synthesizes in code (`src/audio/synth.ts`), so it works with no audio files. They are deterministic, loop-crossfaded and loudness-matched.

To ship real clips, see `public/samples/README.md`. Every clip needs an entry in `credits.json` (title, author, source URL, licence, verification date). Only CC0 or verified public domain clips are accepted, and `npm test` enforces the fields.

## Deploy to GitHub Pages

1. Create a repository and push `main`.
2. In the repository settings, set Pages to **GitHub Actions**.
3. Push. `.github/workflows/deploy.yml` runs the tests, builds and deploys.

The workflow sets `BASE_PATH` to `/<repo>/` (or `/` for a `<name>.github.io` repository). Vite uses it as `base`. The app reads `import.meta.env.BASE_URL` for samples and for the service worker URL and scope. The service worker builds its cache URLs from its own scope. The workflow also checks that the built `index.html` points at the right paths, has the CSP, and that `sw.js` was stamped.

## iPhone notes

- Motion needs HTTPS and a permission prompt that starts from a tap. Drift asks for DeviceMotion and DeviceOrientation together, from the Begin button.
- It sets `navigator.audioSession.type = "playback"` where supported, so the silent switch does not mute it.
- The screen is kept awake while playing, and the lock is taken again when you come back from another app. Pausing lets the screen sleep.
- If you denied motion by mistake, quit Safari or the home-screen app and try again, or reset it in Settings, Safari, Advanced, Website Data.

## Layout

```
src/audio/    engine (plain Web Audio), layers and grains, loops, synthesized textures, WAV encoder, IndexedDB store
src/chance/   seeded random generator and scene derivation (no Math.random)
src/motion/   permissions, smoothing, mapping, gestures, controller
src/ui/       canvas, controls, debug panel
public/       service worker, manifest, samples
```

## Licence

Code: MIT, see `LICENSE`. Audio clips, if any, keep their own licences, listed in `credits.json`.

The app has no runtime dependencies. It uses the browser's Web Audio API directly. (An earlier version used Tone.js, which threw "param must be audioParam" on iOS Safari. See https://github.com/Tonejs/Tone.js/issues/1299.)
