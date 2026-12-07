# Latent Process Generator Matching

Project page: **https://murrellgroup.github.io/LPGM/**

A small static site introducing the general LPGM framework, its theoretical results and scope, followed by one molecule-generation illustration adapted from [LPGMviz](https://github.com/MurrellGroup/LPGMviz).

## Hosting

GitHub Pages can continue to use **Deploy from a branch → `main` → `/ (root)`**. There is no build step, package installation, custom Actions workflow, or external CDN dependency. `.nojekyll` makes the static-file intent explicit. GitHub's own Pages build/deployment workflow runs automatically when the published branch changes.

Local preview:

```sh
python3 -m http.server 8000
```

Open `http://localhost:8000/`. Serve through HTTP so browser ES modules and binary data load normally.

## Content and presentation

- The page is about LPGM generally: evolving latent information, projected generators, conditional/marginal gradient equality, regularity assumptions, and its relationship to static Generator Matching and discrete/continuous latent processes.
- The supplied poster is linked at `assets/lpgm-poster.pdf`; it is not downloaded as part of initial page rendering.
- The molecule example is presented as one illustration, with conditional and generated paths stacked at every viewport width.
- The conditional view displays fragment frames and explicitly identifies them as the latent process. The generated view never constructs frame geometry.
- Atom colors and proportions, fine bonds, white background, and RGB frame axes are styled to match the molecule example in the poster.

## Single-example loading

The page uses only **`fragment / sample_000001`** from source revision [`950486834fff2a402a4f2c9b054f98dd6ac538a5`](https://github.com/MurrellGroup/LPGMviz/commit/950486834fff2a402a4f2c9b054f98dd6ac538a5).

`assets/site.js` imports the visualization only when the example approaches the viewport. Static preview images remain visible until the interactive view is ready and also provide a fallback when JavaScript or the trajectory data is unavailable. When WebGL is unavailable, an interactive Canvas2D renderer uses the same coordinates, rotations, physical time and controls. There is no gallery iframe, complete manifest, sample selector, Brownian-method download, or prefetching of additional examples.

Only the following sample files are fetched:

| Asset | Contents |
| --- | --- |
| `assets/data/sample_000001/sample.json` | One sample, fragment method only |
| `assets/data/sample_000001/conditional-positions.f32` | Conditional atom positions |
| `assets/data/sample_000001/conditional-centers.f32` | Latent frame origins |
| `assets/data/sample_000001/conditional-rotations.f32` | Latent frame orientations |
| `assets/data/sample_000001/generated-positions.f32` | Generated atom positions |

The four original binary arrays total 2,027,088 bytes before HTTP compression. They are copied without modification. Conditional and generated paths retain their original 901 and 2,001 saved physical times, respectively. Each path uses its own atom labels and bonds.

The shared slider is **physical time**, not a shared frame index. Display interpolation is linear for positions/origins and quaternion SLERP for rotations. At exact recorded times the raw rotation axes are used. Inter-fragment bonds retain the original fade over t = 0.95–1. No trajectories are downsampled or smoothed.

## Interaction and accessibility

- Play/pause, restart, keyboard-accessible time slider, and synchronized rotation.
- Animation starts paused at t = 0.65, stops when hidden/offscreen, and respects changes to reduced-motion preferences.
- Horizontal dragging rotates the example; vertical touch gestures continue to scroll the page.
- Static layouts reflow for narrow phone screens. The two molecule views remain vertically stacked.
- Accessible labels, visible keyboard focus, a skip link, and status/fallback messaging.

The read-only `window.__LPGMDemo.snapshot()` inspection hook exposes current time, source sample, frame brackets, atom coordinates, and conditional/generated axis counts for scientific and browser checks.

`tools/responsive-preview.html` is an unlinked developer view for inspecting the real page at 320, 390, 768, and 1080 CSS pixels. It embeds the same page, so its responsive rules and visualization run unchanged.

## Attribution

Scientific content and poster: Lukas Billera, Hedwig Nora Nordlinder, and Ben Murrell. Visualization and data adapted with the owner's permission from [MurrellGroup/LPGMviz](https://github.com/MurrellGroup/LPGMviz). Vendored Three.js is distributed under the [MIT license](assets/vendor/THREE-LICENSE.txt).
