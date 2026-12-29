(() => {
  const canvas = document.getElementById("ascii-canvas");
  const ctx = canvas.getContext("2d", { alpha: false });

  // Offscreen glow canvas for soft CRT/phosphor bloom
  const glowCanvas = document.createElement("canvas");
  const glowCtx = glowCanvas.getContext("2d");

  // Grid dimensions (high-resolution 220x90 ASCII grid)
  const COLS = 220;
  const ROWS = 90;

  // ASCII ramps: vertical-ribbed midtones like the reference video
  const PETAL_RAMP = ".,:;-~=+!*|I#%@";
  const LEAF_RAMP = ".,:;-=+*#%@";
  const TITLE_RAMP = ".,:;~+*#%@";
  const DUST_CRUMBLE = ["*", "+", ":", ";", "~", "-", ".", ",", "'"];
  const DUST_FINE = [".", ",", "`", "'", ":", "-"];

  // Color palette
  const PALETTE = {
    base: [142, 32, 78],
    mid: [232, 92, 146],
    tip: [255, 214, 232],
    rim: [255, 250, 254],
    stamen: [255, 214, 72],
    calyx: [224, 206, 78],
    stem: [148, 194, 86],
    leaf: [108, 168, 76],
    title: [244, 232, 254],
    titleAccent: [255, 196, 224],
  };

  // Animation timeline (seconds)
  const LOOP_DURATION = 12.2;
  const T_TITLE_HOLD = 1.05;
  const T_TITLE_END = 1.95;
  const T_BLOOM_START = 1.35;
  const T_WIND_START = 6.2;
  const T_WIND_END = 9.5;
  const T_TITLE_IN_START = 8.2;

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

  // Layout metrics
  let dpr = 1;
  let cellW = 10;
  let cellH = 18;
  let offsetX = 0;
  let offsetY = 0;
  let fontSize = 15;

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

    offsetX = (w - COLS * cellW) * 0.5;
    offsetY = (h - ROWS * cellH) * 0.5;

    glowCanvas.width = Math.max(1, Math.floor(w * 0.35));
    glowCanvas.height = Math.max(1, Math.floor(h * 0.35));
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

  // Project a 3D vertex with normal & color into screen space
  function projectVertex(
    x,
    y,
    z,
    nx,
    ny,
    nz,
    rgb,
    camRotY,
    camRotX,
    scale,
    centerCol,
    centerRow,
    emissive = 0
  ) {
    const cy = Math.cos(camRotY);
    const sy = Math.sin(camRotY);
    const rx = x * cy + z * sy;
    const rz = -x * sy + z * cy;
    const ry = y;

    const rnx = nx * cy + nz * sy;
    const rnz = -nx * sy + nz * cy;
    const rny = ny;

    const cx = Math.cos(camRotX);
    const sx = Math.sin(camRotX);
    const py = ry * cx - rz * sx;
    const pz = ry * sx + rz * cx;

    const pny = rny * cx - rnz * sx;
    const pnz = rny * sx + rnz * cx;

    const camDist = 6.0;
    const invZ = 1 / (camDist - pz);
    if (invZ <= 0) return null;

    const screenX = centerCol + rx * scale * invZ * 1.85;
    const screenY = centerRow - py * scale * invZ;

    const nLen = Math.hypot(rnx, pny, pnz) || 1;
    const nnx = rnx / nLen;
    const nny = pny / nLen;
    const nnz = pnz / nLen;

    // Two-sided lighting + soft rim glow
    const lx = -0.32;
    const ly = 0.62;
    const lz = 0.72;
    const diff = Math.abs(nnx * lx + nny * ly + nnz * lz);
    const rim = Math.pow(1 - Math.abs(nnz), 2.1) * 0.52;
    const spec = Math.pow(Math.max(0, nnx * 0.1 + nny * 0.55 + nnz * 0.82), 7) * 0.38;

    const lum = clamp(0.18 + diff * 0.7 + rim + spec + emissive, 0, 1);
    const hiMix = clamp((lum - 0.66) * 1.65, 0, 0.8);

    return {
      sx: screenX,
      sy: screenY,
      pz,
      lum,
      r: lerp(rgb[0] * (0.45 + 0.65 * lum), 255, hiMix),
      g: lerp(rgb[1] * (0.45 + 0.65 * lum), 248, hiMix),
      b: lerp(rgb[2] * (0.45 + 0.65 * lum), 252, hiMix),
    };
  }

  // Watertight solid triangle rasterizer into the ASCII Z-buffer (zero pinholes)
  function rasterizeTriangle(v0, v1, v2, ramp) {
    if (!v0 || !v1 || !v2) return;

    const area = (v1.sx - v0.sx) * (v2.sy - v0.sy) - (v2.sx - v0.sx) * (v1.sy - v0.sy);
    if (Math.abs(area) < 1e-4) return;
    const invArea = 1 / area;

    const minX = Math.max(0, Math.floor(Math.min(v0.sx, v1.sx, v2.sx)));
    const maxX = Math.min(COLS - 1, Math.ceil(Math.max(v0.sx, v1.sx, v2.sx)));
    const minY = Math.max(0, Math.floor(Math.min(v0.sy, v1.sy, v2.sy)));
    const maxY = Math.min(ROWS - 1, Math.ceil(Math.max(v0.sy, v1.sy, v2.sy)));

    const rampMax = ramp.length - 1;

    for (let row = minY; row <= maxY; row++) {
      const py = row + 0.5;
      for (let col = minX; col <= maxX; col++) {
        const px = col + 0.5;

        const w0 = ((v1.sx - px) * (v2.sy - py) - (v2.sx - px) * (v1.sy - py)) * invArea;
        if (w0 < -1e-4) continue;
        const w1 = ((v2.sx - px) * (v0.sy - py) - (v0.sx - px) * (v2.sy - py)) * invArea;
        if (w1 < -1e-4) continue;
        const w2 = 1 - w0 - w1;
        if (w2 < -1e-4) continue;

        const pz = w0 * v0.pz + w1 * v1.pz + w2 * v2.pz;
        const idx = row * COLS + col;
        if (pz <= zBuf[idx]) continue;

        const lum = clamp(w0 * v0.lum + w1 * v1.lum + w2 * v2.lum, 0, 1);
        zBuf[idx] = pz;
        charBuf[idx] = ramp[Math.min(rampMax, Math.floor(lum * rampMax))];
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
    const scale = 264 * tulipScale;
    const centerCol = COLS * 0.5;
    const centerRow = ROWS * 0.51;

    const cosT = Math.cos(tiltZ);
    const sinT = Math.sin(tiltZ);

    function toWorld(lx, ly, lz) {
      const tx = lx * cosT - ly * sinT;
      const ty = lx * sinT + ly * cosT;
      return [tx + offsetWorldX, ty + offsetWorldY, lz + offsetWorldZ];
    }

    // 1. Stem (watertight cylinder mesh)
    const stemSteps = 20;
    const stemRadSteps = 12;
    const stemVerts = new Array((stemSteps + 1) * (stemRadSteps + 1));
    for (let i = 0; i <= stemSteps; i++) {
      const v = i / stemSteps;
      const sy = -1.78 + v * 1.24;
      const bendX = Math.sin(v * Math.PI * 0.85) * 0.05 * Math.sin(time * 0.7);
      const radius = lerp(0.085, 0.062, v);
      const col = lerpColor(palette.leaf, palette.stem, v);

      for (let j = 0; j <= stemRadSteps; j++) {
        const a = (j / stemRadSteps) * Math.PI * 2;
        const nx = Math.cos(a);
        const nz = Math.sin(a);
        const [wx, wy, wz] = toWorld(bendX + nx * radius, sy, nz * radius);
        stemVerts[i * (stemRadSteps + 1) + j] = projectVertex(
          wx, wy, wz, nx, 0.1, nz, col, camRotY, camRotX, scale, centerCol, centerRow
        );
      }
    }
    rasterizeGrid(stemVerts, stemSteps, stemRadSteps, LEAF_RAMP);

    // 2. Golden-green calyx/sepals cradling the base of the tulip
    const calyxU = 12;
    const calyxV = 10;
    const calyxVerts = new Array((calyxU + 1) * (calyxV + 1));
    for (let s = 0; s < 3; s++) {
      const a = (s / 3) * Math.PI * 2 + 0.5;
      const cosA = Math.cos(a);
      const sinA = Math.sin(a);
      for (let i = 0; i <= calyxU; i++) {
        const u = i / calyxU;
        const r = 0.07 + Math.sin(u * Math.PI * 0.75) * (0.28 + bloom * 0.14);
        const y = -0.62 + u * 0.34;
        const halfW = Math.sin(Math.pow(u, 0.65) * Math.PI) * 0.24;
        const col = lerpColor(palette.stem, palette.calyx, u * 0.8 + 0.2);
        for (let j = 0; j <= calyxV; j++) {
          const v = (j / calyxV) * 2 - 1;
          const lx = r * cosA - v * halfW * sinA;
          const lz = r * sinA + v * halfW * cosA;
          const [wx, wy, wz] = toWorld(lx, y, lz);
          calyxVerts[i * (calyxV + 1) + j] = projectVertex(
            wx, wy, wz, cosA * 0.7, -0.35, sinA * 0.7, col, camRotY, camRotX, scale, centerCol, centerRow, 0.12
          );
        }
      }
      rasterizeGrid(calyxVerts, calyxU, calyxV, LEAF_RAMP);
    }

    // 3. Two sweeping tulip leaves rising cleanly from the lower stem
    const leafU = 18;
    const leafW = 10;
    const leafVerts = new Array((leafU + 1) * (leafW + 1));
    for (let l = 0; l < 2; l++) {
      const leafAngle = l === 0 ? 0.15 : Math.PI - 0.15;
      const cosA = Math.cos(leafAngle);
      const sinA = Math.sin(leafAngle);

      for (let i = 0; i <= leafU; i++) {
        const u = i / leafU;
        const archR = 0.07 + Math.pow(u, 1.05) * (0.64 + bloom * 0.14);
        const archY = -1.62 + u * 1.44 - Math.pow(u, 2.2) * 0.32;
        const halfWidth = Math.sin(Math.pow(u, 0.7) * Math.PI) * 0.24;
        const col = lerpColor(palette.leaf, palette.stem, u * 0.65 + 0.25);

        for (let j = 0; j <= leafW; j++) {
          const w = (j / leafW) * 2 - 1;
          const cup = (1 - w * w) * 0.06;
          const rad = archR - cup;
          const lx = rad * cosA - w * halfWidth * sinA;
          const lz = rad * sinA + w * halfWidth * cosA;
          const [wx, wy, wz] = toWorld(lx, archY, lz);
          leafVerts[i * (leafW + 1) + j] = projectVertex(
            wx, wy, wz,
            cosA * 0.6 - w * sinA * 0.4, 0.55, sinA * 0.6 + w * cosA * 0.4,
            col, camRotY, camRotX, scale, centerCol, centerRow
          );
        }
      }
      rasterizeGrid(leafVerts, leafU, leafW, LEAF_RAMP);
    }

    // 4. Solid luminous golden-amber tulip heart (pistil & stamens) in the exact center
    const coreStepsY = 14;
    const coreStepsA = 16;
    const coreVerts = new Array((coreStepsY + 1) * (coreStepsA + 1));
    for (let i = 0; i <= coreStepsY; i++) {
      const u = i / coreStepsY;
      const rCore = Math.sin(Math.pow(u, 0.7) * Math.PI) * (0.18 + bloom * 0.12);
      const yCore = -0.52 + u * (0.68 + bloom * 0.14);
      const col = lerpColor(palette.base, palette.stamen, smoothstep(0.1, 0.75, u));
      for (let j = 0; j <= coreStepsA; j++) {
        const a = (j / coreStepsA) * Math.PI * 2;
        const nx = Math.cos(a);
        const nz = Math.sin(a);
        const [wx, wy, wz] = toWorld(nx * rCore, yCore, nz * rCore);
        coreVerts[i * (coreStepsA + 1) + j] = projectVertex(
          wx, wy, wz, nx, 0.5, nz, col, camRotY, camRotX, scale, centerCol, centerRow, 0.22 * bloom
        );
      }
    }
    rasterizeGrid(coreVerts, coreStepsY, coreStepsA, PETAL_RAMP);

    // 5. Three concentric whorls of watertight tulip petals (9 overlapping petals total)
    const whorls = [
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

    const uSteps = 26;
    const vSteps = 20;
    const petalVerts = new Array((uSteps + 1) * (vSteps + 1));

    for (const whorl of whorls) {
      const localBloom = smoothstep(whorl.bloomStart, whorl.bloomEnd, bloom);
      const openFactor = lerp(whorl.openMin, whorl.openMax, localBloom);

      for (let p = 0; p < whorl.count; p++) {
        const angle = whorl.angleOffset + (p / whorl.count) * Math.PI * 2;
        const cosP = Math.cos(angle);
        const sinP = Math.sin(angle);

        for (let i = 0; i <= uSteps; i++) {
          const u = i / uSteps;
          const belly = Math.sin(u * Math.PI * 0.92);
          const flare = Math.pow(u, 1.55) * openFactor;
          const budTuck = (1 - localBloom) * Math.pow(u, 2.1) * 0.24;

          const rCenter =
            whorl.baseR +
            belly * (whorl.bellyScale + localBloom * 0.16) +
            flare * 0.56 -
            budTuck;
          const yCenter = -0.54 + u * whorl.height * lerp(1.0, 0.86, localBloom * 0.55);
          const widthProfile = Math.sin(Math.pow(u, 0.62) * Math.PI) * whorl.width;

          let baseCol;
          if (u < 0.42) {
            baseCol = lerpColor(palette.base, palette.mid, u / 0.42);
          } else {
            baseCol = lerpColor(palette.mid, palette.tip, (u - 0.42) / 0.58);
          }

          for (let j = 0; j <= vSteps; j++) {
            const v = (j / vSteps) * 2 - 1;
            const absV = Math.abs(v);

            const cupDepth = (1 - v * v) * (0.24 + (1 - localBloom) * 0.08) * Math.sin(u * Math.PI);
            const edgeCurl = Math.pow(absV, 2.4) * 0.05 * localBloom * u;
            const vein = Math.cos(v * Math.PI * 6) * 0.008;

            const radial = rCenter + cupDepth - edgeCurl + vein;
            const lateral = v * widthProfile;

            const lx = radial * cosP - lateral * sinP;
            const lz = radial * sinP + lateral * cosP;
            const ly = yCenter - absV * absV * 0.09 * u;

            const nx = cosP * (0.74 - u * 0.22) - sinP * (v * 0.58);
            const nz = sinP * (0.74 - u * 0.22) + cosP * (v * 0.58);
            const ny = 0.28 + u * 0.42 * localBloom - (1 - absV) * 0.1;

            const [wx, wy, wz] = toWorld(lx, ly, lz);

            let col = baseCol;
            if (absV > 0.78 || u > 0.87) {
              const edgeT = Math.max((absV - 0.78) / 0.22, (u - 0.87) / 0.13);
              col = lerpColor(col, palette.rim, clamp(edgeT * 0.78, 0, 0.86));
            }

            petalVerts[i * (vSteps + 1) + j] = projectVertex(
              wx, wy, wz, nx, ny, nz, col, camRotY, camRotX, scale, centerCol, centerRow
            );
          }
        }
        rasterizeGrid(petalVerts, uSteps, vSteps, PETAL_RAMP);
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
      const raw = [];

      for (let row = 0; row < ROWS; row++) {
        for (let col = 0; col < COLS; col++) {
          const a = data[(row * COLS + col) * 4 + 3] / 255;
          if (a < 0.16) continue;
          if (col < minC) minC = col;
          if (col > maxC) maxC = col;
          raw.push({ col, row, a });
        }
      }

      const spanC = Math.max(1, maxC - minC);
      for (const item of raw) {
        const idx = item.row * COLS + item.col;
        cells.push({
          col: item.col,
          row: item.row,
          alpha: item.a,
          lineIdx: line.lineIdx,
          normX: (item.col - minC) / spanC,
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
      const baseColor = c.lineIdx === 1 ? palette.titleAccent : palette.title;

      // Subtle diagonal shimmer gliding across the serif curves (seamless across loop wrap)
      const wave = 0.84 + 0.16 * Math.sin(sheenPhase - c.col * 0.075 + c.row * 0.12);

      if (mode === "hold") {
        const lum = clamp(c.alpha * wave, 0, 1);
        const ch = TITLE_RAMP[Math.min(rampMax, Math.floor(lum * rampMax))];
        plotTitleCell(
          c.col,
          c.row,
          ch,
          baseColor[0] * lum,
          baseColor[1] * lum,
          baseColor[2] * lum,
          lum
        );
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

        const r = lerp(baseColor[0], 255, glint) * lum;
        const g = lerp(baseColor[1], 246, glint) * lum;
        const b = lerp(baseColor[2], 255, glint) * lum;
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

      const r = lerp(baseColor[0], 255, pull * 0.35) * lum;
      const g = lerp(baseColor[1], 210, pull * 0.35) * lum;
      const b = lerp(baseColor[2], 235, pull * 0.35) * lum;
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

  // Snapshot the full-bloom ASCII tulip into persistent individual dust particles
  function captureDustParticles(palette) {
    clearBuffers();
    const bloom = smoothstep(T_BLOOM_START + 0.3, T_WIND_START - 0.5, T_WIND_START);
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
      const entryScale = 0.25 + 0.75 * smoothstep(T_BLOOM_START, T_BLOOM_START + 0.75, t);
      const bloom = smoothstep(T_BLOOM_START + 0.3, T_WIND_START - 0.5, t);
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

    // Paint to main canvas
    const w = canvas.width / dpr;
    const h = canvas.height / dpr;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, w, h);

    ctx.font = `600 ${fontSize}px ui-monospace, "Cascadia Mono", "Fira Code", Consolas, monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    let lastColor = "";
    for (let row = 0; row < ROWS; row++) {
      const py = offsetY + (row + 0.5) * cellH;
      for (let col = 0; col < COLS; col++) {
        const idx = row * COLS + col;
        const ch = charBuf[idx];
        if (!ch) continue;
        const px = offsetX + (col + 0.5) * cellW;
        const color = `rgb(${rBuf[idx]},${gBuf[idx]},${bBuf[idx]})`;
        if (color !== lastColor) {
          ctx.fillStyle = color;
          lastColor = color;
        }
        ctx.fillText(ch, px, py);
      }
    }

    // Soft phosphor bloom pass
    glowCtx.clearRect(0, 0, glowCanvas.width, glowCanvas.height);
    glowCtx.filter = "blur(6px)";
    glowCtx.drawImage(canvas, 0, 0, glowCanvas.width, glowCanvas.height);
    glowCtx.filter = "none";

    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = 0.52;
    ctx.drawImage(glowCanvas, 0, 0, w, h);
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
