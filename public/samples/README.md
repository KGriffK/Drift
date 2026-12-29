# Samples

Drift works with no files here: it synthesizes its own placeholder textures.

To ship a real clip:

1. Find a clip that is CC0 or public domain. Open the clip's own page and confirm the licence there. Do not rely on a search result or a third-party list.
2. Prepare it: trim to a few seconds, make it loop smoothly, and keep it short (under 1 MB is a good aim). Mono OGG or MP3 is fine. Loudness is matched on load.
3. Copy the file into this folder.
4. Add it to `manifest.json` here:

   ```json
   { "clips": [ { "id": "rain-window", "title": "Rain on a window", "file": "rain-window.ogg" } ] }
   ```

   Use a lowercase id with letters, digits and dashes. Do not change an id later: seeds refer to it.
5. Add a matching entry to `credits.json` in the project root:

   ```json
   {
     "id": "rain-window",
     "title": "Rain on a window",
     "author": "Name on the source page",
     "sourceUrl": "https://example.org/the-clip-page",
     "license": "CC0-1.0",
     "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
     "file": "rain-window.ogg",
     "verifiedOn": "2025-01-31"
   }
   ```

   `license` must be `CC0-1.0` or `Public Domain`. `npm test` fails if a clip is missing a credit, a file, or a source.

Adding clips changes the pool, so existing seeds will pick different layers afterwards.

For personal use you can skip all of this: use the + button in the app to import your own audio. Those clips stay in your browser and are not uploaded anywhere.
