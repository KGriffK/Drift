# Drift

A pocket derive instrument. Chance deals the sounds, you disturb them by touch and movement. No scores, no menus, no accounts, no tracking, no backend.

Status: v1 code is written but has not been run yet. See "First run" below.

## Using it

Press **Begin**. That unlocks audio and asks for motion access. Nothing plays until your first tap on the screen.

The bottom bar has three dials and five buttons. Drag a dial up or down. The shape inside each one shows what it does. The in-app Help button explains everything.

| Control | Effect |
| --- | --- |
| Tap | A pitched note with a bloom, plus a little of a layer's texture, and a loop that repeats, drifts and fades. x = pan and brightness, y = pitch (pentatonic, high at the top) and length (high is short, low rings). A longer press gives a softer, longer note. Each tap also gets its own random chord, strum or vibrato. |
| Dots dial: Density | How often the background layers play, and how fast tapped loops repeat. Moving it plays a flurry of notes. |
| Wave dial: Drift | How random things are: pitch scatter in the background and how often a loop changes pitch. At 0 loops repeat unchanged. |
| Rings dial: Haze | Filter and reverb, plus a warmer fog on screen. |
| Phone button: Motion | Turns movement on or off. Off, sensors are ignored and only touch drives things. |
| Bars button: Main sound | Five voices: Bell, Pad, Pluck, Wood, Breath. Remembered between visits. |
| Pause / Play | Freezes sound and picture, and carries on exactly where you were. |
| Compass button: Get lost | New seed, new layers. Plays one soft note per new layer. |
| Three dots: More | The seed box (type another and press Enter to return to it), Reset, Add audio and Help. |
| Reset | Stops every sound at once, clears all loops, recentres motion. Nothing plays until you tap again. Your seed and dials stay. |
| Add audio | Add your own audio (also drag and drop). Stored in your browser only. |

Each layer has its own colour family, taken from the seed, so you can see which layer made a bloom. The background sky shifts slowly over a few minutes, within warm tones.

A seed recreates the three layers and the Density, Drift and Haze settings. It does not recreate loops you tapped in, and it does not include the Main sound choice. A seed gives the same layers only while the sample pool is the same, so importing or shipping clips changes what old seeds pick.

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

Requires Node 20 or newer.

```sh
npm install
npm test          # unit tests
npm run dev       # dev server, reachable from your phone on the same network
npm run build     # type-check and production build into dist/
npm run preview   # serve dist/
```

Motion sensors and the service worker need HTTPS on a phone. The dev server is plain HTTP, so test sensors on the deployed GitHub Pages URL (or tunnel the dev server over HTTPS).

Add `?debug=1` to the URL for a debug panel: seed, layers, audio state, permission result, raw and smoothed sensor values, sensor event counts, stillness timer, loop count and service worker state. It doubles as the sensor test screen. Add `?seed=ABCD1234` to start from a given seed.

### First run

The code was written without being executed. On first run, expect to fix small things:

```sh
npm install
npm test
npm run build
```

Commit `package-lock.json` once it exists. The deploy workflow uses `npm ci` when a lockfile is present.

## Sounds

Drift ships with eight placeholder textures that it synthesizes in code (`src/audio/synth.ts`), so it works with no audio files. They are deterministic, loop-crossfaded and loudness-matched.

To ship real clips, see `public/samples/README.md`. Every clip needs an entry in `credits.json` (title, author, source URL, licence, verification date). Only CC0 or verified public domain clips are accepted, and `npm test` enforces the fields.

## Deploy to GitHub Pages

1. Create a repository and push `main`.
2. In the repository settings, set Pages to **GitHub Actions**.
3. Push. `.github/workflows/deploy.yml` runs the tests, builds and deploys.

The workflow sets `BASE_PATH` to `/<repo>/` (or `/` for a `<name>.github.io` repository). Vite uses it as `base`. The app reads `import.meta.env.BASE_URL` for samples and for the service worker URL and scope. The service worker builds its cache URLs from its own scope. The workflow also checks that the built `index.html` points at the right paths.

## iPhone notes

- Motion needs HTTPS and a permission prompt that starts from a tap. Drift asks for DeviceMotion and DeviceOrientation together, from the Begin button.
- It sets `navigator.audioSession.type = "playback"` where supported, so the silent switch does not mute it.
- If you denied motion by mistake, quit Safari or the home-screen app and try again, or reset it in Settings, Safari, Advanced, Website Data.

## Layout

```
src/audio/    engine (plain Web Audio), layers and grains, loops, synthesized textures, IndexedDB store
src/chance/   seeded random generator and scene derivation (no Math.random)
src/motion/   permissions, smoothing, mapping, gestures, controller
src/ui/       canvas, controls, debug panel
public/       service worker, manifest, samples
```

## Licence

Code: MIT, see `LICENSE`. Audio clips, if any, keep their own licences, listed in `credits.json`.

The app has no runtime dependencies. It uses the browser's Web Audio API directly. (An earlier version used Tone.js, which threw "param must be audioParam" on iOS Safari. See https://github.com/Tonejs/Tone.js/issues/1299.)
