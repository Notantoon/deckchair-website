# Méridienne

A one-page product showcase for a smart sun lounger, told as one day in the chair.
Scrolling moves the sun, the camera and the chair itself. It is a design demo: the
prices are placeholders and the cart does nothing.

Built with Vite, TypeScript and Three.js.

## Run it

```sh
npm install
npm run dev       # local server with live reload
npm run build     # type-check, then build to dist/
npm run preview   # serve the build
```

## Publish it on GitHub Pages

1. Push the repository to GitHub, with `main` as the default branch.
2. In **Settings → Pages**, set **Source** to **GitHub Actions**.

`.github/workflows/deploy.yml` then builds and publishes every push to `main`.
All URLs are relative, so the site works under `/<repo>/` as it is.

## The 3D model

| File | What it is |
| --- | --- |
| `assets/deckchair.glb` | The original Blender export. Never modified. |
| `public/models/deckchair-web.glb` | The version the site loads, generated from the original. |

After re-exporting the original, run `npm run model` (needs Blender on the path).
The script takes its dimensions from the source file and expects the same object names.
It keeps the arch of the original and raises it by 15 cm, turns the three canopy panels
into one slat and the rail it runs along, and adds what makes the chair usable: the
reclining back, the folding screen arm, the fridge drawer, the teak tray, the mist line,
and the power, wind and transport fittings. The measurements to change are at the top.

The mesh side screens are drawn in code, in `src/scene/sides.ts`.

The remote is modelled in code, in `src/scene/remote.ts`.

## Where to change things

| To change | Edit |
| --- | --- |
| Copy | `index.html` |
| Add-ons and prices | `src/config.ts` (and "From €2,490" in `index.html`) |
| Frame and cushion colours | `FRAMES` and `CLOTHS` in `src/config.ts` |
| Camera moves and timing | `src/story.ts` |
| Sky and light through the day | `src/scene/sky.ts` |
| Materials and the heat glow | `src/scene/materials.ts` |
| Reflections and corner shading, shared by all finishes | `src/scene/surface.ts` |
| Address used by link previews | `og:url` and `og:image` in `index.html` |
| Colours, type and layout | `src/style.css` |
