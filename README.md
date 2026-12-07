# Latent Process Generator Matching

Project page: **https://hedwignordlinder.github.io/LPGM/**

Forked from [MurrellGroup/LPGM](https://github.com/MurrellGroup/LPGM).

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
- The molecule example is presented as one illustration, with a three-track conditional player followed by a separate inference player. Every track remains vertically stacked at every viewport width.
- The conditional player shows local atom paths positioned using fixed final fragment frames, the evolving latent fragment frames, and the atoms with evolving frames. Fragment frames are explicitly identified as the latent process. The inference player never constructs frame geometry.
- Atom colors and proportions, fine bonds, white background, and RGB frame axes are styled to match the molecule example in the poster.

## Single-example loading

The page uses only **`fragment / sample_000003`** from source revision [`950486834fff2a402a4f2c9b054f98dd6ac538a5`](https://github.com/MurrellGroup/LPGMviz/commit/950486834fff2a402a4f2c9b054f98dd6ac538a5).

`assets/site.js` imports the visualization only when a player approaches the viewport. The three conditional tracks share their three arrays; inference downloads its own position array only when its separate box approaches the viewport. Both players share the one small metadata record. Static preview images remain visible until the interactive view is ready and also provide a fallback when JavaScript or the trajectory data is unavailable. When WebGL is unavailable, an interactive Canvas2D renderer uses the same coordinates, rotations, physical time and controls. There is no gallery iframe, complete manifest, sample selector, Brownian-method download, or prefetching of additional examples.

Only the following sample files are fetched:

| Asset | Contents |
| --- | --- |
| `assets/data/sample_000003/sample.json` | One sample, fragment method only |
| `assets/data/sample_000003/conditional-positions.f32` | Conditional atom positions |
| `assets/data/sample_000003/conditional-centers.f32` | Latent frame origins |
| `assets/data/sample_000003/conditional-rotations.f32` | Latent frame orientations |
| `assets/data/sample_000003/generated-positions.f32` | Generated atom positions |

The four original binary arrays total 1,904,640 bytes before HTTP compression. They are copied without modification. Conditional and generated paths retain their original 901 and 2,001 saved physical times, respectively. Each path uses its own atom labels and bonds.

Each player has an independent **physical-time** slider. All three conditional tracks share one time; inference has its own. Display interpolation is linear for positions/origins and quaternion SLERP for rotations. At exact recorded times the raw rotation axes are used. Inter-fragment bonds retain the original fade over t = 0.95–1. No trajectories are downsampled or smoothed.

## Conditional component reconstruction

The source records world-space atom positions x, latent fragment origins c, local frame rotations R, and atom-to-fragment assignments. Local coordinates are recovered as q(t) = R(t)^-1 [x(t) - c(t)]. The first conditional track displays c(1) + R(1)q(t): local atom motion placed using each fragment's fixed final rotation and translation. It therefore converges to the same final molecule as the combined track, which uses the recorded x(t) = c(t) + R(t)q(t).

Inversion happens after interpolation at the selected physical time, so recomposition recovers the same displayed world positions. At recorded knots the numerical inverse preserves the float32 frame matrices' small departures from exact orthogonality. Frame and combined tracks retain the source world coordinates and share camera framing. The source does not include construction code establishing that the recovered local trajectories are an independent Brownian noise process; the page makes no such claim.

For scientific comparisons, `data-atom-view="world"` on the conditional player switches the first track to recorded world atoms with axes hidden. The project page selects `final` for the fixed-final-frame construction above.

## Framing

Cameras are centered on the currently displayed geometry with a 15% margin. The frame-only and combined conditional tracks use the same camera bounds; inference fits its own trajectory. Framing expands immediately to avoid clipping and eases inward during playback. The saved coordinates, rotation matrices, and physical time grids remain unchanged. This replaces the original fixed camera bounds that left excessive empty space.

## Interaction and accessibility

- Independent play/pause, restart and keyboard-accessible time sliders for conditional and inference. Rotation is synchronized across the three conditional tracks.
- Animation starts paused at t = 0.65, stops when hidden/offscreen, and respects changes to reduced-motion preferences.
- Horizontal dragging rotates the example; vertical touch gestures continue to scroll the page.
- Static layouts reflow for narrow phone screens. The three conditional tracks and separate inference box remain vertically stacked.
- Accessible labels, visible keyboard focus, a skip link, and status/fallback messaging.

The read-only `window.__LPGMDemo.snapshot()` inspection hook exposes each player’s time, source sample, frame brackets, atom and local coordinates, reconstruction error, frame counts and viewport occupancy for scientific and browser checks.

`tools/responsive-preview.html` is an unlinked developer view for inspecting the real page at 320, 390, 768, and 1080 CSS pixels. It embeds the same page, so its responsive rules and visualization run unchanged.

## Attribution

Scientific content and poster: Lukas Billera, Hedwig Nora Nordlinder, and Ben Murrell. Visualization and data adapted with the owner's permission from [MurrellGroup/LPGMviz](https://github.com/MurrellGroup/LPGMviz). Vendored Three.js is distributed under the [MIT license](assets/vendor/THREE-LICENSE.txt).
