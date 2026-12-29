(() => {
  const canvas = document.getElementById("ascii-canvas");
  const ctx = canvas.getContext("2d", { alpha: false });

  // Offscreen glow canvases for fast bilinear phosphor bloom (no slow ctx.filter blur)
  const glowCanvasA = document.createElement("canvas");
  const glowCtxA = glowCanvasA.getContext("2d");
  const glowCanvasB = document.createElement("canvas");
  const glowCtxB = glowCanvasB.getContext("2d");
  const gridCanvas = document.createElement("canvas");
  const gridCtx = gridCanvas.getContext("2d", { alpha: false });

  // Grid dimensions (high-resolution 220x90 ASCII grid)
  const COLS = 220;
  const ROWS = 90;

  // ASCII ramps: vertical-ribbed midtones like the reference video
  const PETAL_RAMP = ".,:;-~=+!*|I#%@";
  const LEAF_RAMP = ".,:;-=+*#%@";
  const TITLE_RAMP = ".,:;~+*#%@";
  const DUST_CRUMBLE = ["*", "+", ":", ";", "~", "-", ".", ",", "'"];
  const DUST_FINE = [".", ",", "`", "'", ":", "-"];

  // Collect all unique drawable ASCII characters for the pre-baked glyph atlas
  const ALL_GLYPHS = Array.from(
    new Set([
      ...PETAL_RAMP.split(""),
      ...LEAF_RAMP.split(""),
      ...TITLE_RAMP.split(""),
      ...DUST_CRUMBLE,
      ...DUST_FINE,
    ])
  ).filter((c) => c !== " ");
  const GLYPH_INDEX = Object.create(null);
  ALL_GLYPHS.forEach((c, i) => {
    GLYPH_INDEX[c] = i;
  });

  // Color palette (velvet crimson-plum shadows, vivid rose-coral midtones, pearl-blush rims, molten gold heart)
  const PALETTE = {
    shadow: [88, 14, 62],
    base: [152, 22, 78],
    mid: [248, 76, 138],
    tip: [255, 212, 230],
    rim: [255, 250, 253],
    stamenBase: [238, 140, 26],
    stamen: [255, 226, 96],
    calyx: [212, 224, 96],
    stem: [122, 198, 92],
    leaf: [68, 152, 82],
    title: [244, 236, 255],
    titleAccentLow: [255, 152, 202],
    titleAccentHigh: [255, 236, 222],
  };

  // Animation timeline (seconds) — generous readable hold on "I love you / Badet"
  const LOOP_DURATION = 13.0;
  const T_TITLE_HOLD = 1.65;
  const T_TITLE_END = 2.55;
  const T_BLOOM_START = 1.95;
  const T_WIND_START = 6.8;
  const T_WIND_END = 10.1;
  const T_TITLE_IN_START = 8.8;

  let animTime = 0;
  let lastTs = 0;
  let dustParticles = null;

  // Buffers for ASCII rasterization
  const size = COLS * ROWS;
  const zBuf = new Float32Array(size);
  const charBuf = new Array(size);
  const rBuf = new Uint8ClampedArray(size);
  const gBuf = new Uint8ClampedArray(size);
  const bBuf = new Uint8ClampedArray(size);
  const brightBuf = new Float32Array(size);

  // Deterministic pseudo-random per cell for wind turbulence & title shimmer
  const cellRandA = new Float32Array(size);
  const cellRandB = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    const s1 = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
    const s2 = Math.sin(i * 93.9898 + 67.345) * 24634.6345;
    cellRandA[i] = s1 - Math.floor(s1);
    cellRandB[i] = s2 - Math.floor(s2);
  }

  // Layout metrics & pre-baked glyph atlas buffers
  let dpr = 1;
  let cellW = 10;
  let cellH = 18;
  let cellWpx = 6;
  let cellHpx = 10;
  let offsetX = 0;
  let offsetY = 0;
  let fontSize = 15;
  let gridWpx = 1;
  let gridHpx = 1;
  let gridImageData = null;
  let gridPixels = null; // Uint32Array view (0xAABBGGRR on little-endian)
  let glyphSprites = []; // Per-glyph compact sparse arrays of { dx, dy, a } (0..255)
  let glyphSpritesFlat = []; // Packed Uint16/Uint8 typed arrays for cache-friendly blitting

  function buildGlyphAtlas(gw, gh, fSize) {
    const tmp = document.createElement("canvas");
    tmp.width = gw;
    tmp.height = gh;
    const tctx = tmp.getContext("2d", { willReadFrequently: true });
    tctx.font = `600 ${fSize}px ui-monospace, "Cascadia Mono", "Fira Code", Consolas, monospace`;
    tctx.textAlign = "center";
    tctx.textBaseline = "middle";

    const cx = gw * 0.5;
    const cy = gh * 0.52;

    glyphSprites = new Array(ALL_GLYPHS.length);
    glyphSpritesFlat = new Array(ALL_GLYPHS.length);

    for (let gi = 0; gi < ALL_GLYPHS.length; gi++) {
      const ch = ALL_GLYPHS[gi];
      tctx.clearRect(0, 0, gw, gh);
      tctx.fillStyle = "#fff";
      tctx.fillText(ch, cx, cy);
      const data = tctx.getImageData(0, 0, gw, gh).data;

      const xs = [];
      const ys = [];
      const as = [];
      for (let y = 0; y < gh; y++) {
        const rowOff = y * gw * 4;
        for (let x = 0; x < gw; x++) {
          const a = data[rowOff + x * 4 + 3];
          if (a > 12) {
            xs.push(x);
            ys.push(y);
            as.push(a);
          }
        }
      }
      const n = xs.length;
      glyphSprites[gi] = n;
      glyphSpritesFlat[gi] = {
        dx: Uint8Array.from(xs),
        dy: Uint8Array.from(ys),
        a: Float32Array.from(as, (v) => v / 255),
        len: n,
      };
    }
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;

    // Fit grid cleanly with margin
    const padX = w * 0.04;
    const padY = h * 0.05;
    const availW = w - padX * 2;
    const availH = h - padY * 2;

    // Monospace aspect ratio ~ 0.56
    const maxCellW = availW / COLS;
    const maxCellH = availH / ROWS;
    cellH = Math.min(maxCellH, maxCellW / 0.56);
    cellW = cellH * 0.56;
    fontSize = Math.max(5, cellH * 0.94);

    // Integer physical pixel cell size for sharp, zero-subpixel-blur glyph blitting
    cellWpx = Math.max(3, Math.round(cellW * dpr));
    cellHpx = Math.max(5, Math.round(cellH * dpr));
    gridWpx = COLS * cellWpx;
    gridHpx = ROWS * cellHpx;

    // Clamp grid canvas to fit inside physical canvas while staying centered
    gridCanvas.width = gridWpx;
    gridCanvas.height = gridHpx;
    gridImageData = gridCtx.createImageData(gridWpx, gridHpx);
    gridPixels = new Uint32Array(gridImageData.data.buffer);

    const drawW = gridWpx / dpr;
    const drawH = gridHpx / dpr;
    offsetX = Math.floor((w - drawW) * 0.5);
    offsetY = Math.floor((h - drawH) * 0.5);

    buildGlyphAtlas(cellWpx, cellHpx, fontSize * dpr);

    // Multi-step downscale bloom buffers (fast GPU bilinear filtering, no CPU Gaussian blur)
    glowCanvasA.width = Math.max(1, Math.floor(gridWpx * 0.25));
    glowCanvasA.height = Math.max(1, Math.floor(gridHpx * 0.25));
    glowCanvasB.width = Math.max(1, Math.floor(gridWpx * 0.125));
    glowCanvasB.height = Math.max(1, Math.floor(gridHpx * 0.125));
  }

  window.addEventListener("resize", resize);
  resize();

  // Math helpers
  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function smoothstep(edge0, edge1, x) {
    const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function lerpColor(c1, c2, t) {
    return [
      lerp(c1[0], c2[0], t),
      lerp(c1[1], c2[1], t),
      lerp(c1[2], c2[2], t),
    ];
  }

  function clearBuffers() {
    zBuf.fill(-1e9);
    charBuf.fill("");
    brightBuf.fill(0);
  }

  // Precomputed per-frame camera trig to avoid repeating sin/cos thousands of times
  let camCosY = 1;
  let camSinY = 0;
  let camCosX = 1;
  let camSinX = 0;

  function setCameraTrig(camRotY, camRotX) {
    camCosY = Math.cos(camRotY);
    camSinY = Math.sin(camRotY);
    camCosX = Math.cos(camRotX);
    camSinX = Math.sin(camRotX);
  }

  // Project a 3D vertex directly into a reusable vertex object (zero per-vertex allocation)
  function projectVertexInto(
    out,
    x,
    y,
    z,
    nx,
    ny,
    nz,
    r0,
    g0,
    b0,
    scale,
    centerCol,
    centerRow,
    emissive = 0,
    subsurface = false,
    ao = 1
  ) {
    const rx = x * camCosY + z * camSinY;
    const rz = -x * camSinY + z * camCosY;

    const rnx = nx * camCosY + nz * camSinY;
    const rnz = -nx * camSinY + nz * camCosY;

    const py = y * camCosX - rz * camSinX;
    const pz = y * camSinX + rz * camCosX;

    const pny = ny * camCosX - rnz * camSinX;
    const pnz = ny * camSinX + rnz * camCosX;

    const denom = 6.0 - pz;
    if (denom <= 0.001) {
      out.valid = false;
      return;
    }
    const invZ = 1 / denom;

    out.valid = true;
    out.sx = centerCol + rx * scale * invZ * 1.85;
    out.sy = centerRow - py * scale * invZ;
    out.pz = pz;

    const invLen = 1 / (Math.sqrt(rnx * rnx + pny * pny + pnz * pnz) || 1);
    const nnx = rnx * invLen;
    const nny = pny * invLen;
    const nnz = pnz * invLen;

    // Two-sided lighting + soft rim glow + subtle subsurface wrap + ambient occlusion
    const dotL = nnx * -0.32 + nny * 0.62 + nnz * 0.72;
    const diff = dotL < 0 ? -dotL : dotL;
    const absZ = nnz < 0 ? -nnz : nnz;
    const rim = Math.pow(1 - absZ, 2.0) * 0.54;
    const dotH = nnx * 0.1 + nny * 0.55 + nnz * 0.82;
    const spec = dotH > 0 ? Math.pow(dotH, 7) * 0.4 : 0;

    let lum = (0.16 + diff * 0.72 + rim + spec) * ao + emissive;
    if (lum < 0) lum = 0;
    else if (lum > 1) lum = 1;
    out.lum = lum;

    let hiMix = (lum - 0.64) * 1.7;
    if (hiMix < 0) hiMix = 0;
    else if (hiMix > 0.82) hiMix = 0.82;
    const shade = 0.4 + 0.72 * lum;
    const invHi = 1 - hiMix;

    let sr = r0 * shade;
    let sg = g0 * shade;
    let sb = b0 * shade;

    // Shift deep petal shadows toward rich velvet crimson-plum instead of flat muddy maroon
    if (subsurface && lum < 0.58) {
      const sMix = (0.58 - lum) * 0.88;
      sr = lerp(sr, PALETTE.shadow[0] * (0.65 + 0.7 * lum), sMix);
      sg = lerp(sg, PALETTE.shadow[1] * (0.65 + 0.7 * lum), sMix);
      sb = lerp(sb, PALETTE.shadow[2] * (0.65 + 0.7 * lum), sMix);
    }

    out.r = sr * invHi + 255 * hiMix;
    out.g = sg * invHi + 247 * hiMix;
    out.b = sb * invHi + 252 * hiMix;
  }

  function makeVertexPool(count) {
    const pool = new Array(count);
    for (let i = 0; i < count; i++) {
      pool[i] = { valid: false, sx: 0, sy: 0, pz: 0, lum: 0, r: 0, g: 0, b: 0 };
    }
    return pool;
  }

  // Watertight solid triangle rasterizer into the ASCII Z-buffer (zero pinholes)
  function rasterizeTriangle(v0, v1, v2, ramp) {
    if (!v0.valid || !v1.valid || !v2.valid) return;

    const area = (v1.sx - v0.sx) * (v2.sy - v0.sy) - (v2.sx - v0.sx) * (v1.sy - v0.sy);
    if (area < 1e-4 && area > -1e-4) return;
    const invArea = 1 / area;

    let minX = Math.floor(Math.min(v0.sx, v1.sx, v2.sx));
    let maxX = Math.ceil(Math.max(v0.sx, v1.sx, v2.sx));
    let minY = Math.floor(Math.min(v0.sy, v1.sy, v2.sy));
    let maxY = Math.ceil(Math.max(v0.sy, v1.sy, v2.sy));
    if (minX < 0) minX = 0;
    if (maxX >= COLS) maxX = COLS - 1;
    if (minY < 0) minY = 0;
    if (maxY >= ROWS) maxY = ROWS - 1;

    const rampMax = ramp.length - 1;
    const d12x = v1.sx - v2.sx;
    const d21y = v2.sy - v1.sy;
    const d20x = v2.sx - v0.sx;
    const d02y = v0.sy - v2.sy;

    for (let row = minY; row <= maxY; row++) {
      const py = row + 0.5;
      const rowOff = row * COLS;
      for (let col = minX; col <= maxX; col++) {
        const px = col + 0.5;

        const w0 = ((v1.sx - px) * (v2.sy - py) - (v2.sx - px) * (v1.sy - py)) * invArea;
        if (w0 < -1e-4) continue;
        const w1 = ((v2.sx - px) * (v0.sy - py) - (v0.sx - px) * (v2.sy - py)) * invArea;
        if (w1 < -1e-4) continue;
        const w2 = 1 - w0 - w1;
        if (w2 < -1e-4) continue;

        const pz = w0 * v0.pz + w1 * v1.pz + w2 * v2.pz;
        const idx = rowOff + col;
        if (pz <= zBuf[idx]) continue;

        let lum = w0 * v0.lum + w1 * v1.lum + w2 * v2.lum;
        if (lum < 0) lum = 0;
        else if (lum > 1) lum = 1;
        const ci = Math.floor(lum * rampMax);
        zBuf[idx] = pz;
        charBuf[idx] = ramp[ci > rampMax ? rampMax : ci];
        brightBuf[idx] = lum;
        rBuf[idx] = w0 * v0.r + w1 * v1.r + w2 * v2.r;
        gBuf[idx] = w0 * v0.g + w1 * v1.g + w2 * v2.g;
        bBuf[idx] = w0 * v0.b + w1 * v1.b + w2 * v2.b;
      }
    }
  }

  function rasterizeGrid(verts, uCount, vCount, ramp) {
    const stride = vCount + 1;
    for (let i = 0; i < uCount; i++) {
      const rowOff = i * stride;
      const nextOff = (i + 1) * stride;
      for (let j = 0; j < vCount; j++) {
        const v00 = verts[rowOff + j];
        const v01 = verts[rowOff + j + 1];
        const v10 = verts[nextOff + j];
        const v11 = verts[nextOff + j + 1];
        rasterizeTriangle(v00, v10, v11, ramp);
        rasterizeTriangle(v00, v11, v01, ramp);
      }
    }
  }

  // Reusable mesh vertex pools (allocated once, zero GC churn during animation)
  const STEM_STEPS = 20;
  const STEM_RAD_STEPS = 12;
  const stemVerts = makeVertexPool((STEM_STEPS + 1) * (STEM_RAD_STEPS + 1));

  const CALYX_U = 12;
  const CALYX_V = 10;
  const calyxVerts = makeVertexPool((CALYX_U + 1) * (CALYX_V + 1));

  const LEAF_U = 18;
  const LEAF_W = 10;
  const leafVerts = makeVertexPool((LEAF_U + 1) * (LEAF_W + 1));

  const CORE_STEPS_Y = 14;
  const CORE_STEPS_A = 16;
  const coreVerts = makeVertexPool((CORE_STEPS_Y + 1) * (CORE_STEPS_A + 1));

  const PETAL_U = 26;
  const PETAL_V = 20;
  const petalVerts = makeVertexPool((PETAL_U + 1) * (PETAL_V + 1));

  const TULIP_WHORLS = [
    {
      count: 3,
      angleOffset: 0.35,
      baseR: 0.06,
      height: 1.24,
      width: 0.64,
      openMin: 0.08,
      openMax: 0.34,
      bloomStart: 0.2,
      bloomEnd: 1.0,
      bellyScale: 0.32,
    },
    {
      count: 3,
      angleOffset: 0.35 + Math.PI / 3,
      baseR: 0.11,
      height: 1.38,
      width: 0.78,
      openMin: 0.12,
      openMax: 0.62,
      bloomStart: 0.08,
      bloomEnd: 0.96,
      bellyScale: 0.42,
    },
    {
      count: 3,
      angleOffset: 0.35 + (Math.PI * 2) / 9,
      baseR: 0.16,
      height: 1.44,
      width: 0.88,
      openMin: 0.15,
      openMax: 0.92,
      bloomStart: 0.0,
      bloomEnd: 0.88,
      bellyScale: 0.48,
    },
  ];

  // Render a single watertight 3D parametric tulip
  function renderTulip(
    bloom,
    time,
    palette,
    offsetWorldX,
    offsetWorldY,
    offsetWorldZ,
    tiltZ,
    tulipScale,
    camRotY,
    camRotX
  ) {
    setCameraTrig(camRotY, camRotX);
    const scale = 264 * tulipScale;
    const centerCol = COLS * 0.5;
    const centerRow = ROWS * 0.51;

    const cosT = Math.cos(tiltZ);
    const sinT = Math.sin(tiltZ);
    const sway = 0.05 * Math.sin(time * 0.7);

    // 1. Stem (watertight cylinder mesh)
    for (let i = 0; i <= STEM_STEPS; i++) {
      const v = i / STEM_STEPS;
      const sy = -1.78 + v * 1.24;
      const bendX = Math.sin(v * Math.PI * 0.85) * sway;
      const radius = lerp(0.085, 0.062, v);
      const cr = lerp(palette.leaf[0], palette.stem[0], v);
      const cg = lerp(palette.leaf[1], palette.stem[1], v);
      const cb = lerp(palette.leaf[2], palette.stem[2], v);

      const rowOff = i * (STEM_RAD_STEPS + 1);
      for (let j = 0; j <= STEM_RAD_STEPS; j++) {
        const a = (j / STEM_RAD_STEPS) * Math.PI * 2;
        const nx = Math.cos(a);
        const nz = Math.sin(a);
        const lx = bendX + nx * radius;
        const wx = lx * cosT - sy * sinT + offsetWorldX;
        const wy = lx * sinT + sy * cosT + offsetWorldY;
        const wz = nz * radius + offsetWorldZ;
        projectVertexInto(
          stemVerts[rowOff + j],
          wx, wy, wz, nx, 0.1, nz, cr, cg, cb, scale, centerCol, centerRow
        );
      }
    }
    rasterizeGrid(stemVerts, STEM_STEPS, STEM_RAD_STEPS, LEAF_RAMP);

    // 2. Golden-green calyx/sepals cradling the base of the tulip
    for (let s = 0; s < 3; s++) {
      const a = (s / 3) * Math.PI * 2 + 0.5;
      const cosA = Math.cos(a);
      const sinA = Math.sin(a);
      for (let i = 0; i <= CALYX_U; i++) {
        const u = i / CALYX_U;
        const r = 0.07 + Math.sin(u * Math.PI * 0.75) * (0.28 + bloom * 0.14);
        const y = -0.62 + u * 0.34;
        const halfW = Math.sin(Math.pow(u, 0.65) * Math.PI) * 0.24;
        const ct = u * 0.8 + 0.2;
        const cr = lerp(palette.stem[0], palette.calyx[0], ct);
        const cg = lerp(palette.stem[1], palette.calyx[1], ct);
        const cb = lerp(palette.stem[2], palette.calyx[2], ct);
        const rowOff = i * (CALYX_V + 1);
        for (let j = 0; j <= CALYX_V; j++) {
          const v = (j / CALYX_V) * 2 - 1;
          const lx = r * cosA - v * halfW * sinA;
          const lz = r * sinA + v * halfW * cosA;
          const wx = lx * cosT - y * sinT + offsetWorldX;
          const wy = lx * sinT + y * cosT + offsetWorldY;
          const wz = lz + offsetWorldZ;
          projectVertexInto(
            calyxVerts[rowOff + j],
            wx, wy, wz, cosA * 0.7, -0.35, sinA * 0.7, cr, cg, cb, scale, centerCol, centerRow, 0.12
          );
        }
      }
      rasterizeGrid(calyxVerts, CALYX_U, CALYX_V, LEAF_RAMP);
    }

    // 3. Two sweeping tulip leaves rising cleanly from the lower stem
    for (let l = 0; l < 2; l++) {
      const leafAngle = l === 0 ? 0.15 : Math.PI - 0.15;
      const cosA = Math.cos(leafAngle);
      const sinA = Math.sin(leafAngle);

      for (let i = 0; i <= LEAF_U; i++) {
        const u = i / LEAF_U;
        const archR = 0.07 + Math.pow(u, 1.05) * (0.64 + bloom * 0.14);
        const archY = -1.62 + u * 1.44 - Math.pow(u, 2.2) * 0.32;
        const halfWidth = Math.sin(Math.pow(u, 0.7) * Math.PI) * 0.24;
        const ct = u * 0.65 + 0.25;
        const cr = lerp(palette.leaf[0], palette.stem[0], ct);
        const cg = lerp(palette.leaf[1], palette.stem[1], ct);
        const cb = lerp(palette.leaf[2], palette.stem[2], ct);
        const rowOff = i * (LEAF_W + 1);

        for (let j = 0; j <= LEAF_W; j++) {
          const w = (j / LEAF_W) * 2 - 1;
          const cup = (1 - w * w) * 0.06;
          const rad = archR - cup;
          const lx = rad * cosA - w * halfWidth * sinA;
          const lz = rad * sinA + w * halfWidth * cosA;
          const wx = lx * cosT - archY * sinT + offsetWorldX;
          const wy = lx * sinT + archY * cosT + offsetWorldY;
          const wz = lz + offsetWorldZ;
          projectVertexInto(
            leafVerts[rowOff + j],
            wx, wy, wz,
            cosA * 0.6 - w * sinA * 0.4, 0.55, sinA * 0.6 + w * cosA * 0.4,
            cr, cg, cb, scale, centerCol, centerRow
          );
        }
      }
      rasterizeGrid(leafVerts, LEAF_U, LEAF_W, LEAF_RAMP);
    }

    // 4. Solid luminous molten-gold & amber tulip heart (pistil & stamens) in the exact center
    for (let i = 0; i <= CORE_STEPS_Y; i++) {
      const u = i / CORE_STEPS_Y;
      const rCore = Math.sin(Math.pow(u, 0.7) * Math.PI) * (0.18 + bloom * 0.12);
      const yCore = -0.52 + u * (0.68 + bloom * 0.14);
      const ct = smoothstep(0.08, 0.82, u);
      const cr = lerp(palette.stamenBase[0], palette.stamen[0], ct);
      const cg = lerp(palette.stamenBase[1], palette.stamen[1], ct);
      const cb = lerp(palette.stamenBase[2], palette.stamen[2], ct);
      const rowOff = i * (CORE_STEPS_A + 1);
      for (let j = 0; j <= CORE_STEPS_A; j++) {
        const a = (j / CORE_STEPS_A) * Math.PI * 2;
        const nx = Math.cos(a);
        const nz = Math.sin(a);
        const lx = nx * rCore;
        const wx = lx * cosT - yCore * sinT + offsetWorldX;
        const wy = lx * sinT + yCore * cosT + offsetWorldY;
        const wz = nz * rCore + offsetWorldZ;
        projectVertexInto(
          coreVerts[rowOff + j],
          wx, wy, wz, nx, 0.55, nz, cr, cg, cb, scale, centerCol, centerRow, 0.28 * bloom, false
        );
      }
    }
    rasterizeGrid(coreVerts, CORE_STEPS_Y, CORE_STEPS_A, PETAL_RAMP);

    // 5. Three concentric whorls of watertight tulip petals (9 overlapping petals total)
    const breathWave = Math.sin(time * 1.45) * 0.028 * bloom;
    for (let wi = 0; wi < TULIP_WHORLS.length; wi++) {
      const whorl = TULIP_WHORLS[wi];
      const localBloom = smoothstep(whorl.bloomStart, whorl.bloomEnd, bloom);
      const baseOpen = lerp(whorl.openMin, whorl.openMax, localBloom);
      const heightScale = whorl.height * lerp(1.0, 0.86, localBloom * 0.55);
      const cupBase = 0.24 + (1 - localBloom) * 0.08;
      const bellyAmp = whorl.bellyScale + localBloom * 0.16;
      // Subtle whorl-level ambient occlusion separates inner, middle, and outer petal layers
      const whorlAO = 0.86 + wi * 0.07;

      for (let p = 0; p < whorl.count; p++) {
        const petalSeed = wi * 3.7 + p * 2.13;
        const asymAngle = Math.sin(petalSeed * 1.9) * 0.055;
        const asymHeight = 1 + Math.cos(petalSeed * 2.3) * 0.035;
        const asymCurl = 1 + Math.sin(petalSeed * 1.4) * 0.22;
        const petalBreath = breathWave * (0.7 + 0.5 * Math.sin(time * 1.1 + petalSeed));
        const openFactor = baseOpen + petalBreath + Math.sin(petalSeed * 3.1) * 0.03 * localBloom;

        const angle = whorl.angleOffset + (p / whorl.count) * Math.PI * 2 + asymAngle;
        const cosP = Math.cos(angle);
        const sinP = Math.sin(angle);

        for (let i = 0; i <= PETAL_U; i++) {
          const u = i / PETAL_U;
          const sinU = Math.sin(u * Math.PI);
          const belly = Math.sin(u * Math.PI * 0.92);
          const flare = Math.pow(u, 1.55) * openFactor;
          const budTuck = (1 - localBloom) * Math.pow(u, 2.1) * 0.24;

          const rCenter = whorl.baseR + belly * bellyAmp + flare * 0.56 - budTuck;
          const yCenter = -0.54 + u * heightScale * asymHeight;
          const widthProfile = Math.sin(Math.pow(u, 0.62) * Math.PI) * whorl.width;
          const cupAmp = cupBase * sinU;
          const curlAmp = 0.055 * localBloom * u * asymCurl;
          const nBase = 0.74 - u * 0.22;
          const nyBase = 0.28 + u * 0.42 * localBloom;
          // Deep cup crevices are darker; upper petal crests catch full light
          const verticalAO = lerp(0.56, 1.04, smoothstep(0.0, 0.72, u));

          let br, bg, bb;
          if (u < 0.42) {
            const ct = u / 0.42;
            br = lerp(palette.base[0], palette.mid[0], ct);
            bg = lerp(palette.base[1], palette.mid[1], ct);
            bb = lerp(palette.base[2], palette.mid[2], ct);
          } else {
            const ct = (u - 0.42) / 0.58;
            br = lerp(palette.mid[0], palette.tip[0], ct);
            bg = lerp(palette.mid[1], palette.tip[1], ct);
            bb = lerp(palette.mid[2], palette.tip[2], ct);
          }

          const rowOff = i * (PETAL_V + 1);
          for (let j = 0; j <= PETAL_V; j++) {
            const v = (j / PETAL_V) * 2 - 1;
            const absV = v < 0 ? -v : v;

            const cupDepth = (1 - v * v) * cupAmp;
            const edgeCurl = Math.pow(absV, 2.4) * curlAmp;
            const veinPhase = v * Math.PI * 6;
            const vein = Math.cos(veinPhase) * 0.009;
            // Subtle normal perturbation along veins for crisp vertical-ribbed ASCII shading
            const veinTilt = Math.sin(veinPhase) * 0.085 * sinU;

            const radial = rCenter + cupDepth - edgeCurl + vein;
            const lateral = v * widthProfile;

            const lx = radial * cosP - lateral * sinP;
            const lz = radial * sinP + lateral * cosP;
            const ly = yCenter - absV * absV * 0.095 * u;

            const nx = cosP * nBase - sinP * (v * 0.58 + veinTilt);
            const nz = sinP * nBase + cosP * (v * 0.58 + veinTilt);
            const ny = nyBase - (1 - absV) * 0.1;

            const wx = lx * cosT - ly * sinT + offsetWorldX;
            const wy = lx * sinT + ly * cosT + offsetWorldY;
            const wz = lz + offsetWorldZ;

            let cr = br;
            let cg = bg;
            let cb = bb;
            // Warm golden bounce-light from the heart onto the innermost petal bases
            if (wi === 0 && u < 0.42 && bloom > 0.2) {
              const goldBounce = (1 - u / 0.42) * (1 - absV * 0.5) * 0.34 * bloom;
              cr = lerp(cr, palette.stamen[0], goldBounce);
              cg = lerp(cg, palette.stamen[1], goldBounce);
              cb = lerp(cb, palette.stamen[2], goldBounce);
            }
            if (absV > 0.78 || u > 0.87) {
              const e1 = (absV - 0.78) / 0.22;
              const e2 = (u - 0.87) / 0.13;
              let rimT = (e1 > e2 ? e1 : e2) * 0.78;
              if (rimT > 0.86) rimT = 0.86;
              cr = lerp(cr, palette.rim[0], rimT);
              cg = lerp(cg, palette.rim[1], rimT);
              cb = lerp(cb, palette.rim[2], rimT);
            }

            // Combine whorl & crevice AO while letting outer petal rims stay luminous
            const edgeLift = absV > 0.72 ? (absV - 0.72) * 0.35 : 0;
            const petalAO = clamp(whorlAO * verticalAO + edgeLift, 0.45, 1.08);

            projectVertexInto(
              petalVerts[rowOff + j],
              wx, wy, wz, nx, ny, nz, cr, cg, cb, scale, centerCol, centerRow, 0, true, petalAO
            );
          }
        }
        rasterizeGrid(petalVerts, PETAL_U, PETAL_V, PETAL_RAMP);
      }
    }
  }

  // Build an aspect-corrected high-res serif typography particle mask for "I love you / Badet"
  function buildTitleCells() {
    const maskCanvas = document.createElement("canvas");
    maskCanvas.width = COLS;
    maskCanvas.height = ROWS;
    const mctx = maskCanvas.getContext("2d");

    const cellAspect = 0.56;
    const logicalW = COLS * cellAspect;
    const centerX = logicalW * 0.5;

    const lines = [
      {
        text: "I love you",
        y: ROWS * 0.39,
        font: 'italic 600 18px "Palatino Linotype", "Book Antiqua", Georgia, serif',
        lineIdx: 0,
      },
      {
        text: "Badet",
        y: ROWS * 0.65,
        font: 'italic 700 26px "Palatino Linotype", "Book Antiqua", Georgia, serif',
        lineIdx: 1,
      },
    ];

    const cells = [];

    for (const line of lines) {
      mctx.setTransform(1, 0, 0, 1, 0, 0);
      mctx.clearRect(0, 0, COLS, ROWS);
      mctx.setTransform(1 / cellAspect, 0, 0, 1, 0, 0);
      mctx.fillStyle = "#fff";
      mctx.font = line.font;
      mctx.textAlign = "center";
      mctx.textBaseline = "middle";
      mctx.fillText(line.text, centerX, line.y);

      const data = mctx.getImageData(0, 0, COLS, ROWS).data;
      let minC = COLS;
      let maxC = 0;
      let minR = ROWS;
      let maxR = 0;
      const raw = [];

      for (let row = 0; row < ROWS; row++) {
        for (let col = 0; col < COLS; col++) {
          const a = data[(row * COLS + col) * 4 + 3] / 255;
          if (a < 0.16) continue;
          if (col < minC) minC = col;
          if (col > maxC) maxC = col;
          if (row < minR) minR = row;
          if (row > maxR) maxR = row;
          raw.push({ col, row, a });
        }
      }

      const spanC = Math.max(1, maxC - minC);
      const spanR = Math.max(1, maxR - minR);
      for (const item of raw) {
        const idx = item.row * COLS + item.col;
        cells.push({
          col: item.col,
          row: item.row,
          alpha: item.a,
          lineIdx: line.lineIdx,
          normX: (item.col - minC) / spanC,
          normY: (item.row - minR) / spanR,
          randA: cellRandA[idx],
          randB: cellRandB[idx],
        });
      }
    }

    return cells;
  }

  const titleCells = buildTitleCells();

  // Render glowing serif ASCII title ("I love you / Badet") with stardust-coalesce reveal & inward dissolve
  function renderTitle(mode, progress, time, palette) {
    // mode: "in" (coalesce from stardust), "hold" (settled gleaming), "out" (dissolve gently into the bud)
    const sheenPhase = (time / LOOP_DURATION) * Math.PI * 4;
    const rampMax = TITLE_RAMP.length - 1;

    const plotTitleCell = (col, row, ch, r, g, b, bright) => {
      if (col < 0 || col >= COLS || row < 0 || row >= ROWS || bright <= 0.03) return;
      const idx = row * COLS + col;
      if (bright >= brightBuf[idx]) {
        charBuf[idx] = ch;
        rBuf[idx] = r;
        gBuf[idx] = g;
        bBuf[idx] = b;
        brightBuf[idx] = bright;
      }
    };

    for (let i = 0; i < titleCells.length; i++) {
      const c = titleCells[i];
      let br, bg, bb;
      if (c.lineIdx === 1) {
        // Warm rose-pink to pearl-gold diagonal gradient across "Badet"
        const gradT = clamp((1 - c.normY) * 0.65 + c.normX * 0.35, 0, 1);
        br = lerp(palette.titleAccentLow[0], palette.titleAccentHigh[0], gradT);
        bg = lerp(palette.titleAccentLow[1], palette.titleAccentHigh[1], gradT);
        bb = lerp(palette.titleAccentLow[2], palette.titleAccentHigh[2], gradT);
      } else {
        br = palette.title[0];
        bg = palette.title[1];
        bb = palette.title[2];
      }

      // Subtle diagonal shimmer gliding across the serif curves (seamless across loop wrap)
      const wave = 0.84 + 0.16 * Math.sin(sheenPhase - c.col * 0.075 + c.row * 0.12);

      if (mode === "hold") {
        const lum = clamp(c.alpha * wave, 0, 1);
        const ch = TITLE_RAMP[Math.min(rampMax, Math.floor(lum * rampMax))];
        plotTitleCell(c.col, c.row, ch, br * lum, bg * lum, bb * lum, lum);
        continue;
      }

      if (mode === "in") {
        // Line 0 ("I love you") coalesces left-to-right first; Line 1 ("Badet") follows with a gentle stagger
        const lineOffset = c.lineIdx === 0 ? 0.0 : 0.24;
        const startAt = lineOffset + c.normX * 0.42 + c.randA * 0.1;
        const localT = clamp((progress - startAt) / 0.26, 0, 1);
        if (localT <= 0.01) continue;

        // Smooth ease-out landing from swirling stardust specks
        const ease = 1 - Math.pow(1 - localT, 3);
        const scatter = 1 - ease;

        // Drift in gently from left/below along a soft curve
        const driftX = -scatter * (16 + c.randA * 18) + Math.sin(localT * 6 + c.randB * 6.28) * scatter * 3.5;
        const driftY = scatter * (5 + (c.randB - 0.5) * 14);

        const col = Math.round(c.col + driftX);
        const row = Math.round(c.row + driftY);

        // Luminous catch-light glint as each grain locks into the letterform
        const glint = Math.sin(localT * Math.PI) * 0.45 * (0.4 + 0.6 * c.randB);
        const lum = clamp((c.alpha * ease * wave + glint * c.alpha) * smoothstep(0, 0.25, localT), 0, 1);

        let ch;
        if (localT < 0.38) {
          ch = DUST_FINE[Math.floor(c.randA * DUST_FINE.length)];
        } else if (localT < 0.72) {
          ch = DUST_CRUMBLE[Math.floor((1 - localT) * DUST_CRUMBLE.length)];
        } else {
          ch = TITLE_RAMP[Math.min(rampMax, Math.floor(lum * rampMax))];
        }

        const r = lerp(br, 255, glint) * lum;
        const g = lerp(bg, 246, glint) * lum;
        const b = lerp(bb, 255, glint) * lum;
        plotTitleCell(col, row, ch, r, g, b, lum);
        continue;
      }

      // mode === "out": gently gather & dissolve into shimmering light toward the blooming bud center
      const distFromEdge = 1 - Math.abs(c.normX - 0.5) * 2;
      const startAt = (1 - distFromEdge) * 0.22 + c.randA * 0.14;
      const localT = clamp((progress - startAt) / 0.62, 0, 1);
      if (localT >= 1) continue;

      const pull = Math.pow(localT, 1.8);
      const col = Math.round(lerp(c.col, COLS * 0.5, pull * 0.42) + (c.randA - 0.5) * pull * 8);
      const row = Math.round(lerp(c.row, ROWS * 0.51, pull * 0.42) + (c.randB - 0.5) * pull * 6);

      const fade = Math.pow(1 - localT, 1.35);
      const spark = Math.sin(localT * Math.PI) * 0.25 * c.randB;
      const lum = clamp((c.alpha * wave + spark) * fade, 0, 1);
      if (lum <= 0.04) continue;

      const ch =
        localT > 0.55
          ? DUST_FINE[Math.floor(c.randB * DUST_FINE.length)]
          : localT > 0.22
          ? DUST_CRUMBLE[Math.floor(localT * DUST_CRUMBLE.length)]
          : TITLE_RAMP[Math.min(rampMax, Math.floor(lum * rampMax))];

      const r = lerp(br, 255, pull * 0.35) * lum;
      const g = lerp(bg, 210, pull * 0.35) * lum;
      const b = lerp(bb, 235, pull * 0.35) * lum;
      plotTitleCell(col, row, ch, r, g, b, lum);
    }
  }

  // Smooth organic 2D noise for fracture ribbons and swirling wind currents
  function organicNoise(x, y) {
    const n1 = Math.sin(x * 0.085 + y * 0.06) * Math.cos(y * 0.095 - x * 0.04);
    const n2 = Math.sin(x * 0.19 - y * 0.14 + 1.7) * 0.5;
    const n3 = Math.cos(x * 0.31 + y * 0.27 - 0.8) * 0.25;
    return clamp((n1 + n2 + n3) * 0.4 + 0.5, 0, 1);
  }

  // Camera pose helper (smoothly eases into poise right before crumbling to dust)
  function getCameraPose(t) {
    const u = Math.min(t, T_WIND_START) - T_BLOOM_START;
    const damp = 1 - smoothstep(T_WIND_START - 0.85, T_WIND_START, t) * 0.35;
    const camRotY = Math.sin(u * 0.65) * 0.42 + u * 0.16 * damp;
    const camRotX = 0.84 + Math.sin(Math.min(t, T_WIND_START) * 0.4) * 0.06;
    return { camRotY, camRotX };
  }

  // Expressive bloom curve: delicate slow bud unfurl -> lush crescendo -> poised breathing hover
  function expressiveBloom(t) {
    const raw = smoothstep(T_BLOOM_START + 0.35, T_WIND_START - 0.7, t);
    return Math.pow(raw, 1.18);
  }

  // Drifting ambient stardust / pollen motes (loop-seamless across LOOP_DURATION)
  const AMBIENT_MOTES = [];
  for (let i = 0; i < 44; i++) {
    const s1 = Math.sin(i * 41.73 + 3.17) * 43758.5453;
    const s2 = Math.sin(i * 91.19 + 17.43) * 24634.6345;
    const s3 = Math.sin(i * 17.89 + 51.11) * 19372.8123;
    const r1 = s1 - Math.floor(s1);
    const r2 = s2 - Math.floor(s2);
    const r3 = s3 - Math.floor(s3);
    AMBIENT_MOTES.push({
      x0: r1 * COLS,
      y0: r2 * ROWS,
      // Integer wrap speeds over LOOP_DURATION for 100% seamless looping
      vx: (1 + Math.floor(r3 * 2)) * (COLS / LOOP_DURATION) * 0.14,
      vy: -(r1 > 0.5 ? 1 : 0.5) * (ROWS / LOOP_DURATION) * 0.12,
      phase: r2 * Math.PI * 2,
      twinkleCycles: 2 + Math.floor(r3 * 3),
      gold: r3 > 0.68,
      ch: r1 > 0.8 ? "*" : r1 > 0.45 ? "." : ",",
    });
  }

  function renderAmbientMotes(t, palette) {
    // Subtle rightward breeze boost when the wind gust sweeps the flower
    const windBoost =
      t >= T_WIND_START && t <= T_WIND_END
        ? Math.sin(((t - T_WIND_START) / (T_WIND_END - T_WIND_START)) * Math.PI) * 18
        : 0;
    const loopPhase = (t / LOOP_DURATION) * Math.PI * 2;

    for (let i = 0; i < AMBIENT_MOTES.length; i++) {
      const m = AMBIENT_MOTES[i];
      const fx = (((m.x0 + m.vx * t + windBoost * (0.6 + (i % 5) * 0.15)) % COLS) + COLS) % COLS;
      const fy = (((m.y0 + m.vy * t + Math.sin(loopPhase * 2 + m.phase) * 1.8) % ROWS) + ROWS) % ROWS;
      const col = Math.floor(fx);
      const row = Math.floor(fy);
      if (col < 0 || col >= COLS || row < 0 || row >= ROWS) continue;

      const idx = row * COLS + col;
      if (charBuf[idx]) continue;

      const twinkle = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(loopPhase * m.twinkleCycles + m.phase));
      const lum = (0.18 + 0.26 * twinkle) * (windBoost > 1 ? 1.25 : 1);
      const colRGB = m.gold ? palette.stamen : palette.titleAccentHigh;

      charBuf[idx] = m.ch;
      brightBuf[idx] = lum;
      rBuf[idx] = colRGB[0] * lum;
      gBuf[idx] = colRGB[1] * lum;
      bBuf[idx] = colRGB[2] * lum;
    }
  }

  // Snapshot the full-bloom ASCII tulip into persistent individual dust particles
  function captureDustParticles(palette) {
    clearBuffers();
    const bloom = expressiveBloom(T_WIND_START);
    const { camRotY, camRotX } = getCameraPose(T_WIND_START);
    renderTulip(bloom, T_WIND_START, palette, 0, -0.05, 0, 0, 1.08, camRotY, camRotX);

    const particles = [];
    for (let row = 0; row < ROWS; row++) {
      for (let col = 0; col < COLS; col++) {
        const idx = row * COLS + col;
        const ch = charBuf[idx];
        if (!ch) continue;

        const normX = col / COLS;
        const normY = row / ROWS;
        const rA = cellRandA[idx];
        const rB = cellRandB[idx];
        const cloud = organicNoise(col, row);

        // Edge cells crumble slightly earlier than dense interior cells
        const isEdge =
          col === 0 ||
          col === COLS - 1 ||
          row === 0 ||
          row === ROWS - 1 ||
          !charBuf[idx - 1] ||
          !charBuf[idx + 1] ||
          !charBuf[idx - COLS] ||
          !charBuf[idx + COLS];

        // Organic left-to-right + slight top-down fracture delay in [0 .. 0.44]
        const detachDelay = clamp(
          normX * 0.26 +
            (1 - normY) * 0.05 +
            cloud * 0.14 +
            rA * 0.05 -
            (isEdge ? 0.04 : 0),
          0,
          0.44
        );

        particles.push({
          col,
          row,
          ch,
          r: rBuf[idx],
          g: gBuf[idx],
          b: bBuf[idx],
          lum: brightBuf[idx],
          delay: detachDelay,
          speed: 0.78 + rA * 0.78 + (isEdge ? 0.22 : 0),
          lift: -0.35 - rB * 0.65 + (normY - 0.5) * 0.35,
          swirl: (rB - 0.5) * 6.28,
          randA: rA,
          randB: rB,
        });
      }
    }
    return particles;
  }

  // Render the flower crumbling into glowing dust and blowing away in swirling wind ribbons
  function renderDustBlowAway(windProgress, time, particles) {
    clearBuffers();

    const plotCell = (col, row, ch, r, g, b, bright, forceFront = false) => {
      if (col < 0 || col >= COLS || row < 0 || row >= ROWS || bright <= 0.03) return;
      const idx = row * COLS + col;
      if (forceFront ? bright >= brightBuf[idx] * 0.55 : bright >= brightBuf[idx]) {
        charBuf[idx] = ch;
        rBuf[idx] = r;
        gBuf[idx] = g;
        bBuf[idx] = b;
        brightBuf[idx] = bright;
      }
    };

    // Pass 1: Still-intact flower cells (with pre-fracture edge shimmer)
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      const elapsed = windProgress - p.delay;
      if (elapsed > 0) continue;

      const preT = clamp(1 + elapsed / 0.08, 0, 1);
      const flash = preT > 0 ? preT * preT * 0.32 * (0.4 + 0.6 * p.randA) : 0;
      const r = lerp(p.r, 255, flash);
      const g = lerp(p.g, 242, flash);
      const b = lerp(p.b, 250, flash);
      plotCell(p.col, p.row, p.ch, r, g, b, p.lum + flash, false);
    }

    // Pass 2: Crumbling & wind-blown dust particles (drawn on top so ribbons stream across intact petals)
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      const elapsed = windProgress - p.delay;
      if (elapsed <= 0) continue;

      // Generous flight lifetime so dust sweeps all the way off the right side of the canvas
      const life = clamp(elapsed / (0.56 + p.randB * 0.22), 0, 1);
      if (life >= 1) continue;

      // Stage 1: Fracture & crumble into glowing dust (0 .. 0.16), Stage 2: strong sweeping wind gust
      const crumblePhase = smoothstep(0, 0.16, life);
      const flight = Math.max(0, (life - 0.06) / 0.94);
      const gustCurve = Math.pow(flight, 1.45) * p.speed;

      // Long sweeping rightward trajectory + coherent swirling wind ribbons
      const dx = gustCurve * 245;
      const baseX = p.col + dx;
      const ribbonWave =
        Math.sin(p.row * 0.095 + time * 3.2 - baseX * 0.022) * 8.5 +
        Math.cos(p.col * 0.06 - time * 2.4 + p.swirl) * 3.8;

      const tremorX = (p.randA - 0.5) * 1.8 * crumblePhase * (1 - flight);
      const tremorY = (p.randB - 0.5) * 1.5 * crumblePhase * (1 - flight);

      const x = baseX + tremorX;
      const y =
        p.row +
        tremorY +
        Math.pow(flight, 1.25) * p.lift * 34 +
        ribbonWave * smoothstep(0.04, 0.42, flight);

      // Stay luminous through the crumble & main wind sweep, then fade softly at the tail
      const tailFade = 1 - smoothstep(0.58, 1.0, life);
      const sparkle =
        smoothstep(0, 0.2, life) *
        (1 - smoothstep(0.25, 0.8, life)) *
        0.35 *
        (0.4 + 0.6 * Math.sin(time * 18 + p.swirl * 3));
      const bright = clamp((p.lum * 1.05 + sparkle) * tailFade, 0, 1);
      if (bright <= 0.04) continue;

      // Subtle luminous blush/gold-ash shift as dust catches light in the wind
      const dustTint = smoothstep(0.1, 0.65, life) * 0.45;
      const cr = lerp(p.r, 255, dustTint) * tailFade;
      const cg = lerp(p.g, 226, dustTint) * tailFade;
      const cb = lerp(p.b, 240, dustTint) * tailFade;

      // Character progressively erodes: solid petal -> sparkling crumble -> fine airborne dust
      let dustCh = p.ch;
      if (life > 0.46) {
        const fi = Math.min(
          DUST_FINE.length - 1,
          Math.floor(((life - 0.46) / 0.54) * DUST_FINE.length + p.randA * 1.6) % DUST_FINE.length
        );
        dustCh = DUST_FINE[fi];
      } else if (life > 0.12) {
        const ci = Math.min(
          DUST_CRUMBLE.length - 1,
          Math.floor(((life - 0.12) / 0.34) * DUST_CRUMBLE.length)
        );
        dustCh = DUST_CRUMBLE[ci];
      }

      const tx = Math.round(x);
      const ty = Math.round(y);
      plotCell(tx, ty, dustCh, cr, cg, cb, bright, true);

      // Sweeping velocity-aligned wind streaks / dust trails behind fast grains
      if (flight > 0.1 && tailFade > 0.18) {
        const step = Math.min(7, 2 + Math.floor(gustCurve * 4.5));
        const t1 = 0.58;
        plotCell(
          tx - step,
          Math.round(y - p.lift * 0.9),
          p.randB > 0.45 ? "-" : ".",
          cr * t1,
          cg * t1,
          cb * t1,
          bright * t1,
          true
        );
        if (flight > 0.22 && p.randA > 0.25) {
          const t2 = 0.32;
          plotCell(
            tx - step * 2,
            Math.round(y - p.lift * 1.8),
            p.randA > 0.6 ? "~" : ".",
            cr * t2,
            cg * t2,
            cb * t2,
            bright * t2,
            true
          );
        }
        if (flight > 0.38 && p.randA > 0.55) {
          const t3 = 0.16;
          plotCell(
            tx - step * 3,
            Math.round(y - p.lift * 2.5),
            ".",
            cr * t3,
            cg * t3,
            cb * t3,
            bright * t3,
            true
          );
        }
      }
    }
  }

  function drawFrame(t) {
    const palette = PALETTE;
    clearBuffers();

    // Reset snapshot on new loop before wind phase
    if (t < T_WIND_START && dustParticles !== null) {
      dustParticles = null;
    }

    // 1. Intro Title Hold -> Dissolve inward into the emerging tulip bud (0 .. T_TITLE_END)
    if (t < T_TITLE_HOLD) {
      renderTitle("hold", 1, t, palette);
    } else if (t < T_TITLE_END) {
      const outProgress = clamp((t - T_TITLE_HOLD) / (T_TITLE_END - T_TITLE_HOLD), 0, 1);
      renderTitle("out", outProgress, t, palette);
    }

    // 2. Blooming 3D Tulip (T_BLOOM_START .. T_WIND_START)
    if (t >= T_BLOOM_START && t < T_WIND_START) {
      const entryScale = 0.25 + 0.75 * smoothstep(T_BLOOM_START, T_BLOOM_START + 0.8, t);
      const bloom = expressiveBloom(t);
      const { camRotY, camRotX } = getCameraPose(t);

      renderTulip(bloom, t, palette, 0, -0.05, 0, 0, 1.08 * entryScale, camRotY, camRotX);
    }

    // 3. Crumble into Dust & Blow Away (T_WIND_START .. T_WIND_END)
    if (t >= T_WIND_START && t < T_WIND_END + 0.2) {
      if (!dustParticles) {
        dustParticles = captureDustParticles(palette);
      }
      const windProgress = clamp((t - T_WIND_START) / (T_WIND_END - T_WIND_START), 0, 1);
      renderDustBlowAway(windProgress, t, dustParticles);
    }

    // 4. Outro Title Coalesce from Stardust -> Hold seamlessly into loop wrap
    if (t >= T_TITLE_IN_START) {
      const inProgress = clamp((t - T_TITLE_IN_START) / 2.6, 0, 1);
      renderTitle(inProgress < 1 ? "in" : "hold", inProgress, t, palette);
    }

    // 5. Drifting ambient stardust / pollen motes in empty dark space (zero overlap over flower/title)
    renderAmbientMotes(t, palette);

    // Fast direct Uint32Array glyph blitting (zero fillText calls, zero string allocations)
    gridPixels.fill(0xff000000);
    const gw = cellWpx;
    const gh = cellHpx;
    const stride = gridWpx;

    for (let row = 0; row < ROWS; row++) {
      const baseRow = row * COLS;
      const py0 = row * gh;
      for (let col = 0; col < COLS; col++) {
        const idx = baseRow + col;
        const ch = charBuf[idx];
        if (!ch) continue;
        const gi = GLYPH_INDEX[ch];
        if (gi === undefined) continue;
        const sprite = glyphSpritesFlat[gi];
        const n = sprite.len;
        if (n === 0) continue;

        const dxArr = sprite.dx;
        const dyArr = sprite.dy;
        const aArr = sprite.a;
        const cr = rBuf[idx];
        const cg = gBuf[idx];
        const cb = bBuf[idx];
        const px0 = col * gw;

        for (let k = 0; k < n; k++) {
          const a = aArr[k];
          const r = (cr * a) | 0;
          const g = (cg * a) | 0;
          const b = (cb * a) | 0;
          gridPixels[(py0 + dyArr[k]) * stride + px0 + dxArr[k]] =
            0xff000000 | (b << 16) | (g << 8) | r;
        }
      }
    }
    gridCtx.putImageData(gridImageData, 0, 0);

    // Paint crisp frame + fast bilinear phosphor bloom (no slow ctx.filter Gaussian blur)
    const w = canvas.width / dpr;
    const h = canvas.height / dpr;
    const drawW = gridWpx / dpr;
    const drawH = gridHpx / dpr;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(gridCanvas, offsetX, offsetY, drawW, drawH);

    // Two-stage hardware bilinear downscale produces a smooth soft glow at minimal cost
    glowCtxA.imageSmoothingEnabled = true;
    glowCtxA.clearRect(0, 0, glowCanvasA.width, glowCanvasA.height);
    glowCtxA.drawImage(gridCanvas, 0, 0, glowCanvasA.width, glowCanvasA.height);

    glowCtxB.imageSmoothingEnabled = true;
    glowCtxB.clearRect(0, 0, glowCanvasB.width, glowCanvasB.height);
    glowCtxB.drawImage(glowCanvasA, 0, 0, glowCanvasB.width, glowCanvasB.height);

    ctx.imageSmoothingEnabled = true;
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = 0.38;
    ctx.drawImage(glowCanvasA, offsetX, offsetY, drawW, drawH);
    ctx.globalAlpha = 0.48;
    ctx.drawImage(glowCanvasB, offsetX, offsetY, drawW, drawH);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.restore();
  }

  function tick(ts) {
    if (!lastTs) lastTs = ts;
    const dt = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;

    animTime = (animTime + dt) % LOOP_DURATION;

    drawFrame(animTime);
    requestAnimationFrame(tick);
  }

  requestAnimationFrame(tick);
})();
