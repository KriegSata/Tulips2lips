# Tulips2lips

A 3D ASCII blooming tulip animation rendered directly on an HTML5 `<canvas>` with zero dependencies. It loops through a glowing serif title reveal (`"I love you / Badet"`), a blooming parametric 3D tulip with soft phosphor bloom, and a wind-blown dust particle dissolve.

[![Live Demo](https://img.shields.io/badge/Live_Demo-Open_Site-c41e3a?style=for-the-badge&logo=githubpages&logoColor=white)](https://kriegsata.github.io/Tulips2lips/)

> **Live Site:** <https://kriegsata.github.io/Tulips2lips/>

## Key Features

- **Custom 3D ASCII Z-Buffer Renderer (`220×90` grid):** Software-projects 3D geometry with reusable vertex pools, two-sided lighting, rim highlights, velvet crimson-plum shadow tinting, and ambient occlusion, rasterized via a watertight barycentric triangle rasterizer into monospace ASCII density ramps.
- **Parametric 3D Tulip Model:** Includes a curved stem cylinder, 3 golden-green calyx/sepals, 2 arching leaves, a glowing golden stamen/pistil core with warm bounce-light onto inner petal bases, and 3 concentric whorls (9 overlapping petals total) with cupping, curled edges, vertical ribbing veins, and gentle breathing motion.
- **13-Second Seamless Animation Loop:**
  1. **Intro Title Hold & Dissolve:** Displays an aspect-corrected serif ASCII mask (`"I love you"` / `"Badet"`) with diagonal shimmer, then pulls and dissolves it inward toward the emerging bud.
  2. **Blooming Tulip:** Smoothly unfurls from bud to full bloom with gentle camera rotation and tilt.
  3. **Wind & Dust Crumble:** Snapshots the full-bloom ASCII frame into individual particles that fracture along organic noise ribbons, drift rightward with velocity-aligned wind streaks, and progressively erode across character ramps.
  4. **Outro Coalesce:** Sweeps stardust particles back into the serif title to wrap seamlessly into the next loop.
  5. **Ambient Motes:** 44 twinkling pollen/stardust motes drift across empty background space with loop-seamless wrap speeds and a subtle wind gust boost.
- **Fast Glyph Atlas & Bilinear Bloom:** Pre-bakes drawable ASCII glyphs into sparse sprite arrays and blits them straight into a `Uint32Array` `ImageData` buffer (avoiding per-frame `fillText` calls). A two-stage bilinear downscale on offscreen canvases is composited additively (`lighter`) for soft phosphor bloom.
- **Responsive Scaling:** Dynamically fits and centers the monospace grid to the viewport with integer physical pixel cells and `devicePixelRatio` clamped to `2`.

## Tech Stack

- HTML5 (`index.html`)
- CSS3 (`style.css`)
- Vanilla JavaScript (`main.js`)
- HTML5 2D Canvas API (`ImageData`, `Uint32Array`, offscreen canvases)
- No external libraries, frameworks, or build tools

## Project Structure

```text
Tulips2lips/
├── index.html   # Full-viewport stage markup and #ascii-canvas element
├── style.css    # Dark background, viewport centering, and monospace styling
├── main.js      # 3D ASCII pipeline, tulip geometry, particles, title & bloom
├── LICENSE      # MIT License
└── README.md    # Project documentation
```

## Getting Started

1. Open the hosted version at <https://kriegsata.github.io/Tulips2lips/>, **or**
2. Clone the repository and open `index.html` directly in any modern browser:

```bash
git clone https://github.com/KriegSata/Tulips2lips.git
cd Tulips2lips
```

No installation, build step, or local server is required.

## License

MIT License — see [LICENSE](LICENSE).
