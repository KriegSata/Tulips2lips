<div align="center">
  <img src="docs/icon.svg" alt="Tulips2lips Icon" width="96" />

  <h1>Tulips2lips</h1>

  <p><strong>A zero-dependency 3D ASCII blooming tulip animation rendered directly on an HTML5 <code>&lt;canvas&gt;</code>, looping seamlessly from a glowing serif title reveal to phosphor bloom and wind-blown stardust.</strong></p>

  <p>
    <img src="https://img.shields.io/badge/HTML5-Canvas_2D-C41E3A?style=for-the-badge&amp;logo=html5&amp;logoColor=E8E6F0&amp;labelColor=12060B" alt="HTML5 Canvas 2D" />
    <img src="https://img.shields.io/badge/CSS3-Styling-FF4D79?style=for-the-badge&amp;logo=css3&amp;logoColor=E8E6F0&amp;labelColor=12060B" alt="CSS3" />
    <img src="https://img.shields.io/badge/JavaScript-Vanilla-FFD166?style=for-the-badge&amp;logo=javascript&amp;logoColor=FFD166&amp;labelColor=12060B" alt="Vanilla JavaScript" />
    <img src="https://img.shields.io/badge/Dependencies-Zero-E8E6F0?style=for-the-badge&amp;labelColor=12060B" alt="Zero Dependencies" />
    <img src="https://img.shields.io/badge/License-MIT-C41E3A?style=for-the-badge&amp;labelColor=12060B" alt="MIT License" />
  </p>

  <p>
    <a href="https://kriegsata.github.io/Tulips2lips/">
      <img src="docs/cta-button.svg" alt="Open Live Demo — Interactive 3D ASCII Tulip" width="320" />
    </a>
  </p>

  <p><sub><strong>Live Site:</strong> <a href="https://kriegsata.github.io/Tulips2lips/">https://kriegsata.github.io/Tulips2lips/</a></sub></p>

  <p>
    <a href="#key-features"><img src="https://img.shields.io/badge/Key_Features-FF4D79?style=for-the-badge&amp;labelColor=12060B" alt="Key Features" /></a>
    <a href="#animation-timeline"><img src="https://img.shields.io/badge/Timeline-FFD166?style=for-the-badge&amp;labelColor=12060B" alt="Animation Timeline" /></a>
    <a href="#tech-stack"><img src="https://img.shields.io/badge/Tech_Stack-C41E3A?style=for-the-badge&amp;labelColor=12060B" alt="Tech Stack" /></a>
    <a href="#project-structure"><img src="https://img.shields.io/badge/Structure-E8E6F0?style=for-the-badge&amp;labelColor=12060B" alt="Project Structure" /></a>
    <a href="#getting-started"><img src="https://img.shields.io/badge/Getting_Started-FF4D79?style=for-the-badge&amp;labelColor=12060B" alt="Getting Started" /></a>
    <a href="#license"><img src="https://img.shields.io/badge/License-C41E3A?style=for-the-badge&amp;labelColor=12060B" alt="License" /></a>
  </p>

  <br />
  <img src="docs/preview-banner.svg" alt="Tulips2lips Preview Banner: glowing crimson, rose, and gold 3D ASCII tulip silhouette with wind dust dissolve and 13-second loop timeline" width="100%" />
</div>

---

## Key Features

- **Custom 3D ASCII Z-Buffer Renderer (`220×90` grid):** Software-projects 3D geometry with reusable vertex pools, two-sided lighting, rim highlights, velvet crimson-plum shadow tinting, and ambient occlusion, rasterized via a watertight barycentric triangle rasterizer into monospace ASCII density ramps.
- **Parametric 3D Tulip Model:** Includes a curved stem cylinder, 3 golden-green calyx/sepals, 2 arching leaves, a glowing golden stamen/pistil core with warm bounce-light onto inner petal bases, and 3 concentric whorls (9 overlapping petals total) with cupping, curled edges, vertical ribbing veins, and gentle breathing motion.
- **13-Second Seamless Animation Loop:** Transitions smoothly between a glowing serif ASCII title mask (`"I love you"` / `"Badet"`), a blooming 3D tulip with gentle camera rotation and tilt, a noise-ribbon wind and dust particle dissolve, and an outro stardust coalesce back into the title — layered with 44 ambient twinkling pollen/stardust motes across empty background space.
- **Fast Glyph Atlas & Bilinear Bloom:** Pre-bakes drawable ASCII glyphs into sparse sprite arrays and blits them straight into a `Uint32Array` `ImageData` buffer (avoiding per-frame `fillText` calls). A two-stage bilinear downscale on offscreen canvases is composited additively (`lighter`) for soft phosphor bloom.
- **Responsive Scaling:** Dynamically fits and centers the monospace grid to the viewport with integer physical pixel cells and `devicePixelRatio` clamped to `2`.

---

## Animation Timeline

The scene runs continuously on a `13.0s` seamless loop with overlapping crossfades between phases:

| Phase | Window (`s`) | Visual Behavior |
| :--- | :--- | :--- |
| **1. Title (Hold & Dissolve)** | `0.00 – 2.55` | Displays an aspect-corrected serif ASCII mask (`"I love you"` / `"Badet"`) with diagonal shimmer, holding until `1.65s` before pulling and dissolving inward toward the emerging bud. |
| **2. Bloom** | `1.95 – 6.80` | Smoothly unfurls from bud to full bloom across 3 concentric whorls (9 petals) with gentle camera rotation, tilt, and warm stamen bounce-light. |
| **3. Wind Dust** | `6.80 – 10.10` | Snapshots the full-bloom ASCII frame into individual particles that fracture along organic noise ribbons, drift rightward with velocity-aligned wind streaks, and progressively erode across character ramps. |
| **4. Coalesce** | `8.80 – 13.00` | Sweeps stardust particles back into the serif title to wrap seamlessly into the next loop. |
| **Ambient Motes (Continuous)** | `0.00 – 13.00` | 44 twinkling pollen/stardust motes drift across empty background space with loop-seamless wrap speeds and a subtle wind gust boost. |

```mermaid
flowchart LR
  A["1. Title (0.0s - 2.55s)"] --> B["2. Bloom (1.95s - 6.8s)"]
  B --> C["3. Wind Dust (6.8s - 10.1s)"]
  C --> D["4. Coalesce (8.8s - 13.0s)"]
  D --> A
```

---

## Tech Stack

| Component | Details |
| :--- | :--- |
| **Markup** | HTML5 (`index.html`) |
| **Styling** | CSS3 (`style.css`) — dark `#000` background, viewport centering, monospace font stack |
| **Renderer & Logic** | Vanilla JavaScript (`main.js`) — custom 3D software pipeline, glyph atlas, particles & loop |
| **Graphics API** | HTML5 2D Canvas API (`ImageData`, `Uint32Array`, offscreen canvases, additive `lighter` bloom) |
| **Dependencies** | None — zero external libraries, frameworks, or build tools |

---

## Project Structure

```text
Tulips2lips/
├── docs/
│   ├── icon.svg             # Glowing crimson/gold ASCII tulip app icon
│   ├── cta-button.svg       # Live demo pill CTA button
│   └── preview-banner.svg   # CRT stage preview banner & 13s loop timeline
├── index.html               # Full-viewport stage markup and #ascii-canvas element
├── style.css                # Dark background, viewport centering, and monospace styling
├── main.js                  # 3D ASCII pipeline, tulip geometry, particles, title & bloom
├── LICENSE                  # MIT License
└── README.md                # Project documentation
```

---

## Getting Started

1. Open the hosted version at <https://kriegsata.github.io/Tulips2lips/>, **or**
2. Clone the repository and open `index.html` directly in any modern browser:

```bash
git clone https://github.com/KriegSata/Tulips2lips.git
cd Tulips2lips
```

No installation, build step, or local server is required.

---

## License

MIT License — see [LICENSE](LICENSE).
