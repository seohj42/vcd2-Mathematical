/**
 * STAGE 04 — 정보 패널
 *
 *  왼쪽: 원본 이미지(선택 칸 표시, 클릭하면 이전 화면으로)
 *        + 5×5 · 10×10 · 25×25 · 40×40 모자이크 비교 2×2 (클릭하면 그 격자로 전환)
 *  오른쪽: 선택한 칸 좌표·RGB·격자 / 규칙 수식과 비교 값 / 회전·확대 / 슬라이더
 *
 *  sketch.js의 전역(anchorTile, tilesData, GRID_STEPS, gridStepIndex,
 *  computeAverageTiles, build3DBars, camera, controls …)을 사용합니다.
 */
(() => {
  const SIZES = [5, 10, 25, 40];
  const ACCENT = "#ff2d55";
  const MAX_RGB = 441.7; // √(255² × 3)

  const srcCanvas = document.getElementById("s4Source");
  const srcCtx = srcCanvas.getContext("2d");
  const thumbs = [...document.querySelectorAll("#s4Strip .s4-thumb")];
  const el = (id) => document.getElementById(id);
  const coordEl = el("s4Coord");
  const swatchEl = el("s4Swatch");
  const rgbEl = el("s4Rgb");
  const hexEl = el("s4Hex");
  const ruleLen = el("s4RuleLen");
  const ruleHeight = el("s4RuleHeight");
  const ruleColor = el("s4RuleColor");
  const compareEl = el("s4Compare");
  const thetaEl = el("s4Theta");
  const phiEl = el("s4Phi");
  const zoomEl = el("s4Zoom");

  // 기존 슬라이더 묶음(#controls3d)을 오른쪽 패널 안으로 옮김
  el("s4Sliders").appendChild(document.getElementById("controls3d"));

  const curN = () => GRID_STEPS[gridStepIndex];
  const P = (t) => `P(${t.col + 1}, ${t.row + 1})`;
  const RGB = (t) => `RGB(${t.r}, ${t.g}, ${t.b})`;
  const css = (t) => `rgb(${t.r}, ${t.g}, ${t.b})`;
  const HEX = (t) => "#" + [t.r, t.g, t.b].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();
  const isRgb = () => typeof metricMode !== "undefined" && metricMode === "rgb";

  // ---------- 격자별 평균색 (썸네일용, 사진이 바뀌기 전까지 캐시) ----------
  let cache = {};
  function tilesFor(n) {
    if (cache[n]) return cache[n];
    const size = croppedSquareCanvas.width;
    if (!size) return [];
    const data = croppedSquareCtx.getImageData(0, 0, size, size).data;
    const cell = size / n;
    const out = [];
    for (let row = 0; row < n; row++) {
      for (let col = 0; col < n; col++) {
        const x0 = Math.floor(col * cell);
        const y0 = Math.floor(row * cell);
        const x1 = Math.max(x0 + 1, Math.floor((col + 1) * cell));
        const y1 = Math.max(y0 + 1, Math.floor((row + 1) * cell));
        const step = Math.max(1, Math.floor((x1 - x0) / 6));
        let r = 0,
          g = 0,
          b = 0,
          c = 0;
        for (let y = y0; y < y1; y += step) {
          for (let x = x0; x < x1; x += step) {
            const i = (y * size + x) * 4;
            r += data[i];
            g += data[i + 1];
            b += data[i + 2];
            c++;
          }
        }
        out.push([r / c, g / c, b / c]);
      }
    }
    cache[n] = out;
    return out;
  }

  // 기준 칸을 다른 격자 크기로 옮길 때: 칸의 중심 위치가 같은 칸
  function mapCell(row, col, fromN, toN) {
    return {
      row: Math.min(toN - 1, Math.floor(((row + 0.5) / fromN) * toN)),
      col: Math.min(toN - 1, Math.floor(((col + 0.5) / fromN) * toN)),
    };
  }

  function fitCanvas(c) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(c.clientWidth * dpr);
    const h = Math.round(c.clientHeight * dpr);
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    return dpr;
  }

  function strokeCell(ctx, row, col, n, W, H, lw) {
    const x0 = (W * col) / n;
    const y0 = (H * row) / n;
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = lw;
    ctx.strokeRect(x0 + lw / 2, y0 + lw / 2, W / n - lw, H / n - lw);
  }

  // ---------- 왼쪽: 원본 + 격자 + 선택 칸 ----------
  function drawSource() {
    if (!anchorTile || !croppedSquareCanvas.width) return;
    const dpr = fitCanvas(srcCanvas);
    const W = srcCanvas.width;
    const H = srcCanvas.height;
    const n = curN();
    srcCtx.drawImage(croppedSquareCanvas, 0, 0, W, H);
    srcCtx.fillStyle = "rgba(255, 255, 255, 0.55)";
    for (let i = 1; i < n; i++) {
      srcCtx.fillRect(Math.round((W * i) / n), 0, Math.max(1, dpr / 2), H);
      srcCtx.fillRect(0, Math.round((H * i) / n), W, Math.max(1, dpr / 2));
    }
    strokeCell(srcCtx, anchorTile.row, anchorTile.col, n, W, H, 2.5 * dpr);
  }

  // ---------- 아래: 격자 크기별 모자이크 비교 ----------
  function drawThumbs() {
    if (!anchorTile || !croppedSquareCanvas.width) return;
    const n0 = curN();
    thumbs.forEach((btn) => {
      const n = +btn.dataset.n;
      const c = btn.querySelector("canvas");
      const ctx = c.getContext("2d");
      const dpr = fitCanvas(c);
      const W = c.width;
      const H = c.height;
      const t = tilesFor(n);
      for (let row = 0; row < n; row++) {
        for (let col = 0; col < n; col++) {
          const [r, g, b] = t[row * n + col];
          ctx.fillStyle = `rgb(${r | 0}, ${g | 0}, ${b | 0})`;
          const x0 = Math.floor((W * col) / n);
          const y0 = Math.floor((H * row) / n);
          ctx.fillRect(x0, y0, Math.floor((W * (col + 1)) / n) - x0, Math.floor((H * (row + 1)) / n) - y0);
        }
      }
      const m = mapCell(anchorTile.row, anchorTile.col, n0, n);
      strokeCell(ctx, m.row, m.col, n, W, H, 2 * dpr);
      btn.classList.toggle("is-on", n === n0);
    });
  }

  // ---------- 오른쪽: 선택한 칸 + 규칙 ----------
  function updateInfo() {
    if (!anchorTile) return;
    coordEl.textContent = P(anchorTile);
    swatchEl.style.background = css(anchorTile);
    rgbEl.textContent = RGB(anchorTile);
    hexEl.textContent = HEX(anchorTile);
    if (isRgb()) {
      ruleLen.textContent = "(R, G, B) − (R₀, G₀, B₀) → (x, y, z)";
      ruleHeight.textContent = "ΔRGB = √(ΔR² + ΔG² + ΔB²) → L";
    } else {
      ruleLen.textContent = "d = √(Δx² + Δy²) → L";
      ruleHeight.textContent = "ΔRGB = √(ΔR² + ΔG² + ΔB²)";
    }
    ruleColor.textContent = "c̄ = mean(cell) → color";
    compareEl.textContent = "";
  }

  function showCompare(mesh) {
    const t = mesh.userData.tile;
    const m = mesh.userData.metrics;
    if (!t || !m) return;
    if (isRgb()) {
      const d = (a, b) => (a - b >= 0 ? "+" : "") + (a - b);
      ruleLen.textContent = `(${d(t.r, anchorTile.r)}, ${d(t.g, anchorTile.g)}, ${d(t.b, anchorTile.b)}) → (x, y, z)`;
      ruleHeight.textContent = `ΔRGB = ${m.colorDist.toFixed(1)} / ${MAX_RGB} → L = ${m.length.toFixed(2)}`;
    } else {
      ruleLen.textContent = `d = ${m.gridDist.toFixed(2)} → L = ${m.length.toFixed(2)}`;
      ruleHeight.textContent = `ΔRGB = ${m.colorDist.toFixed(1)} / ${MAX_RGB}`;
    }
    ruleColor.innerHTML = `c̄ = <span class="s4-dot" style="background:${css(t)}"></span> ${RGB(t)} ${HEX(t)}`;
    compareEl.textContent = `${P(t)} ↔ ${P(anchorTile)}`;
  }

  function refreshAll() {
    updateInfo();
    drawSource();
    drawThumbs();
  }

  // ---------- 격자 크기 / 기준 칸 바꾸기 ----------
  function switchGrid(n) {
    if (!anchorTile || n === curN()) return;
    const m = mapCell(anchorTile.row, anchorTile.col, curN(), n);
    gridStepIndex = GRID_STEPS.indexOf(n);
    computeAverageTiles(n);
    anchorTile = tilesData.find((t) => t.row === m.row && t.col === m.col) || tilesData[0];
    updateStageLabel();
    build3DBars(); // → "bars-built" 이벤트로 패널 갱신
  }


  thumbs.forEach((b) => b.addEventListener("click", () => switchGrid(+b.dataset.n)));

  // 원본 이미지 클릭 → 이전 화면(칸 선택 화면)으로
  srcCanvas.addEventListener("click", () => resetAll());

  window.addEventListener("bars-built", refreshAll);
  ["btnModeGrid", "btnModeRgb"].forEach((id) => el(id).addEventListener("click", updateInfo));
  window.addEventListener("bar-select", (e) => showCompare(e.detail));
  window.addEventListener("source-ready", () => (cache = {}));
  window.addEventListener("resize", () => {
    if (is3DMode) {
      drawSource();
      drawThumbs();
    }
  });

  // ---------- 시점 값 (돌릴 때만 갱신) ----------
  let baseDist = 0;
  let lastView = "";
  function viewLoop() {
    requestAnimationFrame(viewLoop);
    if (!is3DMode || !camera || !controls) return;
    if (!baseDist) baseDist = camera.position.length();
    const deg = (r) => ((r * 180) / Math.PI).toFixed(1);
    const theta = deg(controls.getAzimuthalAngle());
    const phi = deg(controls.getPolarAngle());
    const zoom = (baseDist / camera.position.distanceTo(controls.target)).toFixed(2);
    const key = theta + phi + zoom;
    if (key === lastView) return;
    lastView = key;
    thetaEl.textContent = `θ ${theta}°`;
    phiEl.textContent = `φ ${phi}°`;
    zoomEl.textContent = `×${zoom}`;
  }
  requestAnimationFrame(viewLoop);
})();
