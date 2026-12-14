/**
 * PICKER — ENTER 후 화면 (기존 STAGE 01~03 대체)
 *
 *  왼쪽: 사진 정사각형 / 오른쪽: 흰 영역 + "N*N" 숫자
 *  - 흰 영역 클릭 → 5 → 10 → 25 → 40 → 5 … (사진은 원본 상태로)
 *  - 사진 클릭   → 격자선이 왼쪽·위부터 촤르륵 내려오며 N×N으로 나뉘고, 칸이 평균색으로 바뀜
 *  - 모자이크 위 → 커서가 올라간 칸만 원래 색, 나머지는 반투명
 *  - 칸 클릭     → 그 칸을 기준점으로 STAGE 04(3D)로 이어짐
 *
 *  sketch.js의 전역(croppedSquareCanvas, GRID_STEPS, computeAverageTiles,
 *  enter3DStage …)을 그대로 사용합니다.
 */
(() => {
  // ---- 디자인 파라미터 ----
  const STEPS = [5, 10, 25, 40];
  // 숫자 크기(pt, 1728×1117 기준)와 세로 위치(0 = 위에 붙음, 1 = 아래에 붙음)
  const LABEL_LAYOUT = {
    5: { pt: 754, f: [1] },
    10: { pt: 520, f: [0, 1] },
    25: { pt: 400, f: [0, 0.65, 1] },
    40: { pt: 256, f: [0.26, 0.67, 0.81, 1] },
  };
  const LINE_MS = 420; // 선 하나가 끝까지 내려오는 시간
  const SPREAD_MS = 520; // 첫 선 ~ 마지막 선 출발 간격 전체
  const FADE_MS = 260; // 모자이크 완성 후 반투명으로 바뀌는 시간
  const DIM_ALPHA = 0.32; // 커서가 없는 칸의 불투명도
  const LINE_COLOR = "#ffffff";
  // 사진 위에 마우스를 올리면 지금 N의 격자가 반투명하게 아래에서 위로 슥 올라옴
  const PREVIEW_ALPHA = 0.5; // 미리보기 격자 불투명도
  const PREVIEW_MS = 380; // 올라오는(내려가는) 시간

  const picker = document.getElementById("picker");
  const square = document.getElementById("pickerSquare");
  const canvas = document.getElementById("pickerCanvas");
  const ctx = canvas.getContext("2d");
  const side = document.getElementById("pickerSide");
  const labels = document.getElementById("pickerLabels");
  const btnBack = document.getElementById("btnBack");

  let stepIdx = 0;
  let mode = "photo"; // "photo" | "animating" | "mosaic"
  let animStart = 0;
  let hover = null; // { row, col }
  let tiles = []; // 현재 N의 평균색
  let rafId = 0;
  let preview = 0; // 0 = 안 보임, 1 = 다 올라옴
  let previewTarget = 0;
  let previewRaf = 0;
  let previewLast = 0;

  const N = () => STEPS[stepIdx];
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);
  const clamp01 = (t) => Math.max(0, Math.min(1, t));

  // ---------- 숫자 라벨 ----------
  function renderLabels() {
    const n = N();
    const { pt, f } = LABEL_LAYOUT[n];
    labels.innerHTML = "";
    f.forEach((pos) => {
      const el = document.createElement("div");
      el.className = "picker-label";
      el.textContent = `${n}*${n}`;
      el.style.setProperty("--pt", pt);
      el.style.setProperty("--f", pos);
      labels.appendChild(el);
    });
    fitLabels();
  }

  // 숫자가 흰 영역 밖으로 잘리거나 서로 겹치면, 맞을 때까지 조금씩 줄임
  // (LABEL_LAYOUT의 pt는 '최대 크기'로 쓰임)
  function fitLabels() {
    const els = [...labels.children];
    if (!els.length) return;
    const box = side.getBoundingClientRect();
    if (!box.width) return;
    const GAP = 6; // 라벨 사이 최소 간격 (px)
    els.forEach((el) => (el.style.fontSize = ""));
    let size = parseFloat(getComputedStyle(els[0]).fontSize);

    for (let i = 0; i < 60; i++) {
      const rects = els.map((el) => el.getBoundingClientRect());
      const tooWide = rects.some((r) => r.right > box.right - 4);
      let overlap = false;
      for (let j = 1; j < rects.length; j++) {
        if (rects[j].top < rects[j - 1].bottom + GAP) overlap = true;
      }
      if (!tooWide && !overlap) break;
      size *= 0.95;
      els.forEach((el) => (el.style.fontSize = `${size}px`));
    }
  }

  // ---------- 평균색 ----------
  function computeTiles(n) {
    const src = croppedSquareCanvas;
    const size = src.width;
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
        const step = Math.max(1, Math.floor((x1 - x0) / 8));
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
        out.push([Math.round(r / c), Math.round(g / c), Math.round(b / c)]);
      }
    }
    return out;
  }

  // ---------- 캔버스 ----------
  function resize() {
    const rect = square.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    draw(performance.now());
  }

  function drawLines(n, t, W, H) {
    const lw = Math.max(1, Math.round(window.devicePixelRatio || 1));
    ctx.fillStyle = LINE_COLOR;
    for (let i = 1; i < n; i++) {
      const delay = (SPREAD_MS * (i - 1)) / Math.max(1, n - 1);
      const p = mode === "animating" ? easeOut(clamp01((t - delay) / LINE_MS)) : 1;
      if (p <= 0) continue;
      const x = Math.round((W * i) / n - lw / 2);
      const y = Math.round((H * i) / n - lw / 2);
      ctx.fillRect(x, 0, lw, H * p); // 세로선: 위 → 아래
      ctx.fillRect(0, y, W * p, lw); // 가로선: 왼쪽 → 오른쪽
    }
  }

  // 미리보기 격자: 아래쪽부터 위로 드러남 (경계는 부드럽게)
  function drawPreview(n, W, H) {
    const p = easeOut(preview);
    const top = H * (1 - p);
    const soft = H * 0.12;
    const lw = Math.max(1, Math.round(window.devicePixelRatio || 1));
    ctx.save();
    const g = ctx.createLinearGradient(0, top - soft, 0, top + soft);
    g.addColorStop(0, "rgba(255,255,255,0)");
    g.addColorStop(1, `rgba(255,255,255,${PREVIEW_ALPHA * p})`);
    ctx.fillStyle = g;
    for (let i = 1; i < n; i++) {
      const x = Math.round((W * i) / n - lw / 2);
      const y = Math.round((H * i) / n - lw / 2);
      const vy = Math.max(0, top - soft);
      ctx.fillRect(x, vy, lw, H - vy); // 세로선
      if (y + lw > top - soft) ctx.fillRect(0, y, W, lw); // 가로선
    }
    ctx.restore();
  }

  function previewLoop(now) {
    const dt = previewLast ? now - previewLast : 16;
    previewLast = now;
    const step = dt / PREVIEW_MS;
    preview =
      previewTarget > preview
        ? Math.min(previewTarget, preview + step)
        : Math.max(previewTarget, preview - step);
    if (mode === "photo") draw(now);
    if (preview !== previewTarget) previewRaf = requestAnimationFrame(previewLoop);
    else {
      previewRaf = 0;
      previewLast = 0;
    }
  }

  function setPreview(on) {
    previewTarget = on ? 1 : 0;
    if (!previewRaf && preview !== previewTarget) previewRaf = requestAnimationFrame(previewLoop);
  }

  function draw(now) {
    const W = canvas.width;
    const H = canvas.height;
    const n = N();
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, W, H);
    if (!croppedSquareCanvas.width) return;

    const t = now - animStart;

    if (mode === "photo" || mode === "animating") {
      ctx.drawImage(croppedSquareCanvas, 0, 0, W, H);
    }

    if (mode === "photo" && preview > 0) drawPreview(n, W, H);

    if (mode === "animating" || mode === "mosaic") {
      const fade =
        mode === "mosaic"
          ? clamp01((t - SPREAD_MS - LINE_MS) / FADE_MS)
          : 0;
      for (let row = 0; row < n; row++) {
        for (let col = 0; col < n; col++) {
          // 칸은 자기 자리의 선이 지나가는 순간 평균색으로 '딱' 바뀜
          if (mode === "animating") {
            const k = Math.max(row, col);
            const reveal = (SPREAD_MS * k) / Math.max(1, n - 1) + LINE_MS * 0.45;
            if (t < reveal) continue;
          }
          const isHover = hover && hover.row === row && hover.col === col;
          const alpha = isHover ? 1 : 1 - (1 - DIM_ALPHA) * fade;
          const [r, g, b] = tiles[row * n + col];
          ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha})`;
          const x0 = Math.floor((W * col) / n);
          const y0 = Math.floor((H * row) / n);
          const x1 = Math.floor((W * (col + 1)) / n);
          const y1 = Math.floor((H * (row + 1)) / n);
          ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
        }
      }
      drawLines(n, t, W, H);
    }
  }

  function loop(now) {
    if (mode === "animating" && now - animStart >= SPREAD_MS + LINE_MS) {
      mode = "mosaic";
    }
    draw(now);
    const done =
      mode === "photo" ||
      (mode === "mosaic" && now - animStart >= SPREAD_MS + LINE_MS + FADE_MS);
    rafId = done ? 0 : requestAnimationFrame(loop);
  }

  function kick() {
    if (!rafId) rafId = requestAnimationFrame(loop);
  }

  // ---------- 상태 전환 ----------
  function toPhoto() {
    mode = "photo";
    hover = null;
    draw(performance.now());
  }

  function startSplit() {
    tiles = computeTiles(N());
    if (!tiles.length) return;
    mode = "animating";
    hover = null;
    preview = 0;
    previewTarget = 0;
    animStart = performance.now();
    kick();
  }

  function cellAt(e) {
    const rect = square.getBoundingClientRect();
    const n = N();
    const col = Math.min(n - 1, Math.max(0, Math.floor(((e.clientX - rect.left) / rect.width) * n)));
    const row = Math.min(n - 1, Math.max(0, Math.floor(((e.clientY - rect.top) / rect.height) * n)));
    return { row, col };
  }

  function showPicker() {
    picker.classList.remove("is-hidden");
    document.body.classList.add("on-picker");
  }

  function hidePicker() {
    picker.classList.add("is-hidden");
    document.body.classList.remove("on-picker");
  }

  function goTo3D(row, col) {
    const n = N();
    gridStepIndex = GRID_STEPS.indexOf(n);
    computeAverageTiles(n);
    isMosaicMode = true;
    anchorTile = tilesData.find((t) => t.row === row && t.col === col) || tilesData[0];
    hidePicker();
    enter3DStage();
  }

  // ---------- 이벤트 ----------
  side.addEventListener("click", () => {
    stepIdx = (stepIdx + 1) % STEPS.length; // 40 다음엔 5로
    renderLabels();
    toPhoto();
  });

  square.addEventListener("click", (e) => {
    if (mode === "photo") startSplit();
    else if (mode === "mosaic") {
      const { row, col } = cellAt(e);
      goTo3D(row, col);
    }
  });

  square.addEventListener("mouseenter", () => setPreview(true));

  square.addEventListener("mousemove", (e) => {
    if (mode === "photo" && previewTarget === 0) setPreview(true);
    if (mode !== "mosaic") return;
    const c = cellAt(e);
    if (!hover || hover.row !== c.row || hover.col !== c.col) {
      hover = c;
      draw(performance.now());
    }
  });

  square.addEventListener("mouseleave", () => {
    setPreview(false);
    if (mode !== "mosaic") return;
    hover = null;
    draw(performance.now());
  });

  btnBack.addEventListener("click", (e) => {
    e.stopPropagation();
    window.dispatchEvent(new Event("go-home"));
  });

  // 사진이 (다시) 로드되거나 3D에서 RESET 하면 처음 상태로
  window.addEventListener("stage-reset", () => {
    stepIdx = 0;
    renderLabels();
    toPhoto();
    showPicker();
  });

  window.addEventListener("resize", () => {
    resize();
    fitLabels();
  });
  // 폰트가 늦게 로드되면 글자 폭이 바뀌므로 다시 맞춤
  if (document.fonts) document.fonts.ready.then(fitLabels);

  renderLabels();
  showPicker();
  resize();
})();
