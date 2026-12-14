/**
 * 같은 폴더에 있는 원본 사진 파일명(예: "./source.jpg")을 넣으면
 * 아래쪽을 기준으로 위쪽을 잘라 1:1 정사각형으로 자동 크롭합니다.
 */
const LOCAL_IMAGE_PATH = "./source.jpg";

const FALLBACK_IMAGE_SRC = (() => {
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="600" height="800" viewBox="0 0 600 800">
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#1e62c8"/>
          <stop offset="100%" stop-color="#6fa8f5"/>
        </linearGradient>
      </defs>
      <rect width="600" height="800" fill="url(#sky)"/>
      <rect x="0" y="60" width="115" height="460" fill="#7c96b2"/>
      <g fill="#2b3d52">
        <rect x="15" y="90" width="80" height="18"/><rect x="15" y="130" width="80" height="18"/>
        <rect x="15" y="170" width="80" height="18"/><rect x="15" y="210" width="80" height="18"/>
        <rect x="15" y="250" width="80" height="18"/><rect x="15" y="290" width="80" height="18"/>
      </g>
      <rect x="260" y="210" width="120" height="350" fill="#eef2f6"/>
      <rect x="355" y="240" width="45" height="220" fill="#d9a7c7"/>
      <polygon points="430,0 600,0 600,560 430,520" fill="#3a6b7c"/>
      <polygon points="0,560 320,560 260,800 0,800" fill="#b8bec6"/>
      <polygon points="320,560 600,560 600,800 260,800" fill="#3c424a"/>
      <polygon points="145,560 175,560 110,800 75,800" fill="#d8b658"/>
      <polygon points="310,690 420,690 400,720 295,720" fill="#f5f7fa"/>
      <polygon points="290,740 440,740 420,775 275,775" fill="#f5f7fa"/>
      <rect x="55" y="405" width="185" height="20" fill="#1e2226"/>
      <rect x="65" y="425" width="150" height="175" fill="#14181c"/>
      <rect x="285" y="485" width="145" height="155" rx="14" fill="#1ea83c"/>
      <rect x="298" y="502" width="119" height="68" rx="6" fill="#1a242b"/>
      <rect x="342" y="618" width="32" height="12" fill="#f2c94c"/>
      <rect x="550" y="385" width="45" height="18" fill="#181818"/>
      <circle cx="578" cy="394" r="6" fill="#ff2a2a"/>
    </svg>`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
})();

// State Management
const GRID_STEPS = [1, 5, 10, 25, 40];
let gridStepIndex = 0;
let isMosaicMode = false;
let is3DMode = false;
let metricMode = "grid"; // "grid" | "rgb"
let showEmptyRgb = true; // RGB 전체 격자(존재하지 않는 색 영역) 표시 여부

let croppedSquareCanvas = document.createElement("canvas");
let croppedSquareCtx = croppedSquareCanvas.getContext("2d", {
  willReadFrequently: true,
});

let tilesData = [];
let anchorTile = null;
let hoveredTile = null;
let selected3DMesh = null;

// DOM References
const stage2d = document.getElementById("stage2d");
const canvas2d = document.getElementById("canvas2d");
const ctx2d = canvas2d.getContext("2d", { willReadFrequently: true });
const stage3d = document.getElementById("stage3d");
const stageLabel = document.getElementById("stageLabel");
const eyedropper = document.getElementById("eyedropper");
const eyedropperSwatch = document.getElementById("eyedropper-swatch");
const eyedropperText = document.getElementById("eyedropper-text");
const controls3d = document.getElementById("controls3d");

const btnToggleEmpty = document.getElementById("btnToggleEmpty");
const btnUpload = document.getElementById("btnUpload");
const btnReset = document.getElementById("btnReset");
const fileInput = document.getElementById("fileInput");

const btnModeGrid = document.getElementById("btnModeGrid");
const btnModeRgb = document.getElementById("btnModeRgb");
const sliderExtrusion = document.getElementById("sliderExtrusion");
const sliderCoreSpread = document.getElementById("sliderCoreSpread");
const sliderRadial = document.getElementById("sliderRadial");
const sliderThickness = document.getElementById("sliderThickness");

const valExtrusion = document.getElementById("valExtrusion");
const valCoreSpread = document.getElementById("valCoreSpread");
const valRadial = document.getElementById("valRadial");
const valThickness = document.getElementById("valThickness");

// Side Inspector DOM
const inspectorPanel = document.getElementById("inspectorPanel");
const inspAnchorSwatch = document.getElementById("inspAnchorSwatch");
const inspAnchorText = document.getElementById("inspAnchorText");
const inspSelSwatch = document.getElementById("inspSelSwatch");
const inspSelText = document.getElementById("inspSelText");
const inspGridDist = document.getElementById("inspGridDist");
const inspRgbDist = document.getElementById("inspRgbDist");

/**
 * 이미지를 아래(Bottom) 기준으로 위쪽을 잘라 1:1 정사각형으로 만듭니다.
 */
function cropImageBottomSquare(img) {
  const w = img.width;
  const h = img.height;
  const side = Math.min(w, h);

  // 가로가 길면 중앙, 세로가 길면 아래쪽(h - side) 기준 크롭
  const sx = Math.floor((w - side) / 2);
  const sy = Math.max(0, h - side);

  croppedSquareCanvas.width = side;
  croppedSquareCanvas.height = side;
  croppedSquareCtx.clearRect(0, 0, side, side);
  croppedSquareCtx.drawImage(img, sx, sy, side, side, 0, 0, side, side);
}

function loadSourceImage(src, fallbackSrc = null) {
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.onload = () => {
    cropImageBottomSquare(img);
    resetAll();
    // 홈 화면(home.js)이 같은 사진으로 큐브를 다시 만들도록 알림
    window.dispatchEvent(
      new CustomEvent("source-ready", {
        detail: { canvas: croppedSquareCanvas },
      }),
    );
  };
  img.onerror = () => {
    if (fallbackSrc && src !== fallbackSrc) {
      loadSourceImage(fallbackSrc);
    }
  };
  img.src = src;
}

function updateStageLabel() {
  const N = GRID_STEPS[gridStepIndex];
  if (!isMosaicMode && !is3DMode) {
    stageLabel.textContent =
      N === 1 ? "STAGE 01 · ORIGINAL (1:1)" : `STAGE 02 · GRID ${N} × ${N}`;
  } else if (isMosaicMode && !is3DMode) {
    stageLabel.textContent = `STAGE 03 · MOSAIC ${N} × ${N}`;
  } else {
    const modeTag = metricMode === "grid" ? "GRID DISTANCE" : "RGB SPACE";
    stageLabel.textContent = `STAGE 04 · 3D CUBE (${modeTag})`;
  }

  if (is3DMode && metricMode === "rgb") {
    btnToggleEmpty.classList.remove("hidden");
  } else {
    btnToggleEmpty.classList.add("hidden");
  }
}

function fit2DCanvas() {
  if (!croppedSquareCanvas.width) return;
  const side = Math.round(
    Math.min(window.innerWidth * 0.68, window.innerHeight * 0.68, 540),
  );
  canvas2d.width = side;
  canvas2d.height = side;
  render2D();
}

function computeAverageTiles(N) {
  const side = croppedSquareCanvas.width;
  const imgData = croppedSquareCtx.getImageData(0, 0, side, side).data;
  const cell = side / N;
  const result = [];

  for (let row = 0; row < N; row++) {
    for (let col = 0; col < N; col++) {
      const x0 = Math.floor(col * cell);
      const y0 = Math.floor(row * cell);
      const x1 = Math.max(x0 + 1, Math.floor((col + 1) * cell));
      const y1 = Math.max(y0 + 1, Math.floor((row + 1) * cell));

      let rSum = 0,
        gSum = 0,
        bSum = 0,
        count = 0;
      const step = Math.max(1, Math.floor((x1 - x0) / 8));

      for (let y = y0; y < y1; y += step) {
        for (let x = x0; x < x1; x += step) {
          const idx = (y * side + x) * 4;
          rSum += imgData[idx];
          gSum += imgData[idx + 1];
          bSum += imgData[idx + 2];
          count++;
        }
      }

      result.push({
        row,
        col,
        r: Math.round(rSum / count),
        g: Math.round(gSum / count),
        b: Math.round(bSum / count),
      });
    }
  }
  tilesData = result;
}

function render2D() {
  const side = canvas2d.width;
  const N = GRID_STEPS[gridStepIndex];

  ctx2d.clearRect(0, 0, side, side);

  if (!isMosaicMode) {
    ctx2d.drawImage(croppedSquareCanvas, 0, 0, side, side);
  } else {
    const cell = side / N;
    for (let i = 0; i < tilesData.length; i++) {
      const t = tilesData[i];
      ctx2d.fillStyle = `rgb(${t.r}, ${t.g}, ${t.b})`;
      ctx2d.fillRect(
        Math.floor(t.col * cell),
        Math.floor(t.row * cell),
        Math.ceil(cell),
        Math.ceil(cell),
      );
    }
  }

  if (N > 1) {
    ctx2d.strokeStyle = isMosaicMode
      ? "rgba(0, 0, 0, 0.25)"
      : "rgba(0, 0, 0, 0.65)";
    ctx2d.lineWidth = 1;
    ctx2d.beginPath();
    for (let i = 1; i < N; i++) {
      const g = Math.round((side / N) * i) + 0.5;
      ctx2d.moveTo(g, 0);
      ctx2d.lineTo(g, side);
      ctx2d.moveTo(0, g);
      ctx2d.lineTo(side, g);
    }
    ctx2d.stroke();
  }

  if (isMosaicMode && hoveredTile) {
    const cell = side / N;
    ctx2d.strokeStyle = "#000000";
    ctx2d.lineWidth = 2;
    ctx2d.strokeRect(
      hoveredTile.col * cell + 1,
      hoveredTile.row * cell + 1,
      cell - 2,
      cell - 2,
    );
  }
}

// 2D Interaction
stage2d.addEventListener("click", (e) => {
  if (is3DMode) return;
  if (e.target === stage2d) {
    if (isMosaicMode) {
      isMosaicMode = false;
      eyedropper.style.display = "none";
    }
    gridStepIndex = (gridStepIndex + 1) % GRID_STEPS.length;
    if (gridStepIndex === 0) gridStepIndex = 1;
    updateStageLabel();
    render2D();
  }
});

canvas2d.addEventListener("click", (e) => {
  e.stopPropagation();
  if (is3DMode) return;

  if (gridStepIndex === 0) {
    gridStepIndex = 1;
  }
  const N = GRID_STEPS[gridStepIndex];

  if (!isMosaicMode) {
    computeAverageTiles(N);
    isMosaicMode = true;
    updateStageLabel();
    render2D();
    return;
  }

  const rect = canvas2d.getBoundingClientRect();
  const col = Math.min(
    N - 1,
    Math.max(0, Math.floor(((e.clientX - rect.left) / rect.width) * N)),
  );
  const row = Math.min(
    N - 1,
    Math.max(0, Math.floor(((e.clientY - rect.top) / rect.height) * N)),
  );

  anchorTile =
    tilesData.find((t) => t.row === row && t.col === col) || tilesData[0];
  eyedropper.style.display = "none";
  enter3DStage();
});

canvas2d.addEventListener("mousemove", (e) => {
  if (!isMosaicMode || is3DMode) {
    eyedropper.style.display = "none";
    return;
  }

  const N = GRID_STEPS[gridStepIndex];
  const rect = canvas2d.getBoundingClientRect();
  const col = Math.min(
    N - 1,
    Math.max(0, Math.floor(((e.clientX - rect.left) / rect.width) * N)),
  );
  const row = Math.min(
    N - 1,
    Math.max(0, Math.floor(((e.clientY - rect.top) / rect.height) * N)),
  );

  const tile = tilesData.find((t) => t.row === row && t.col === col);
  if (tile) {
    hoveredTile = tile;
    eyedropper.style.display = "flex";
    eyedropper.style.left = `${e.clientX + 14}px`;
    eyedropper.style.top = `${e.clientY + 14}px`;
    eyedropperSwatch.style.backgroundColor = `rgb(${tile.r}, ${tile.g}, ${tile.b})`;
    eyedropperText.textContent = `P(${tile.col + 1}, ${tile.row + 1}) = (${tile.r}, ${tile.g}, ${tile.b})`;
    render2D();
  }
});

canvas2d.addEventListener("mouseleave", () => {
  hoveredTile = null;
  eyedropper.style.display = "none";
  if (isMosaicMode) render2D();
});

// =========================================================
// THREE.JS 3D ENGINE (STAGE 04)
// =========================================================
let scene, camera, renderer, controls, barGroup, ghostCubeGroup;
let barMeshes = [];
let animProgress = 0;
let anchorHull = null; // 선택한 칸(앵커) 막대를 감싸는 빨간 테두리
const ANCHOR_OUTLINE_COLOR = 0xff2d55;
const ANCHOR_OUTLINE_WIDTH = 0.1; // 테두리 두께 (3D 단위)

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let pointerDownPos = { x: 0, y: 0 };

function init3D() {
  scene = new THREE.Scene();
  scene.background = null; // 배경은 CSS의 호리존 그라데이션 (#stage3d)

  camera = new THREE.PerspectiveCamera(
    42,
    stage3d.clientWidth / Math.max(1, stage3d.clientHeight),
    0.1,
    1000,
  );
  camera.position.set(16, 14, 19);

  renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    powerPreference: "high-performance",
  });
  renderer.setSize(stage3d.clientWidth, stage3d.clientHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  stage3d.appendChild(renderer.domElement);

  controls = new THREE.OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.minDistance = 6;
  controls.maxDistance = 65;

  const ambientLight = new THREE.AmbientLight(0xffffff, 0.82);
  scene.add(ambientLight);

  const dirLight1 = new THREE.DirectionalLight(0xffffff, 0.42);
  dirLight1.position.set(20, 30, 25);
  scene.add(dirLight1);

  const dirLight2 = new THREE.DirectionalLight(0xffffff, 0.22);
  dirLight2.position.set(-20, -15, -20);
  scene.add(dirLight2);

  ghostCubeGroup = new THREE.Group();
  scene.add(ghostCubeGroup);

  barGroup = new THREE.Group();
  scene.add(barGroup);

  // Raycast click to inspect individual 3D bar
  renderer.domElement.addEventListener("pointerdown", (e) => {
    pointerDownPos = { x: e.clientX, y: e.clientY };
  });

  renderer.domElement.addEventListener("pointerup", (e) => {
    const moveDist = Math.hypot(
      e.clientX - pointerDownPos.x,
      e.clientY - pointerDownPos.y,
    );
    if (moveDist > 5 || !is3DMode) return; // Ignore orbit drags

    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);

    const hits = raycaster.intersectObjects(barMeshes, false);
    if (hits.length > 0) {
      select3DBar(hits[0].object);
    } else if (metricMode === "rgb" && hitsGhostCube()) {
      // RGB 모드: 투명 큐브 안쪽을 클릭하면 큐브 보이기/숨기기
      btnToggleEmpty.click();
    } else if (selected3DMesh) {
      // 빈 곳 클릭 → 선택 해제
      if (selected3DMesh.material) selected3DMesh.material.emissive.setHex(0x000000);
      selected3DMesh = null;
      window.dispatchEvent(new Event("bar-deselect"));
    }
  });

  animate3D();
}

function updateInspectorUI(targetTile = null) {
  if (!anchorTile) return;
  inspAnchorSwatch.style.backgroundColor = `rgb(${anchorTile.r}, ${anchorTile.g}, ${anchorTile.b})`;
  inspAnchorText.textContent = `P(${anchorTile.col + 1},${anchorTile.row + 1}) · (${anchorTile.r},${anchorTile.g},${anchorTile.b})`;

  if (!targetTile) {
    inspSelSwatch.style.backgroundColor = "#ffffff";
    inspSelText.textContent = "CLICK A BAR";
    inspGridDist.textContent = "—";
    inspRgbDist.textContent = "—";
    return;
  }

  const gDist = Math.hypot(
    targetTile.col - anchorTile.col,
    targetTile.row - anchorTile.row,
  );
  const cDist = Math.hypot(
    targetTile.r - anchorTile.r,
    targetTile.g - anchorTile.g,
    targetTile.b - anchorTile.b,
  );

  inspSelSwatch.style.backgroundColor = `rgb(${targetTile.r}, ${targetTile.g}, ${targetTile.b})`;
  inspSelText.textContent = `P(${targetTile.col + 1},${targetTile.row + 1}) · (${targetTile.r},${targetTile.g},${targetTile.b})`;
  inspGridDist.textContent = `${gDist.toFixed(2)} cells`;
  inspRgbDist.textContent = `${cDist.toFixed(1)} / 441.7`;
}

// 클릭한 광선이 RGB 투명 큐브(정육면체 범위)를 지나는지
function hitsGhostCube() {
  const size = ghostCubeGroup && ghostCubeGroup.userData.size;
  if (!size) return false;
  const h = size / 2;
  const box = new THREE.Box3(
    new THREE.Vector3(-h, -h, -h),
    new THREE.Vector3(h, h, h),
  ).applyMatrix4(ghostCubeGroup.matrixWorld);
  return raycaster.ray.intersectsBox(box);
}

function select3DBar(mesh) {
  if (selected3DMesh && selected3DMesh.material) {
    selected3DMesh.material.emissive.setHex(0x000000);
  }
  selected3DMesh = mesh;
  if (selected3DMesh && selected3DMesh.material) {
    selected3DMesh.material.emissive.setHex(0x333333);
  }
  updateInspectorUI(mesh.userData.tile);
  window.dispatchEvent(new CustomEvent("bar-select", { detail: mesh }));
}

/**
 * RGB 전체 정육면체 격자(존재하지 않는 색 영역까지 포함한 3D 와이어프레임 & 빈 복셀) 생성
 */
function buildGhostRgbCube(coreSize, bins) {
  ghostCubeGroup.userData.size = coreSize; // 클릭 판정용 (투명 큐브 켜기/끄기)
  while (ghostCubeGroup.children.length > 0) {
    const child = ghostCubeGroup.children[0];
    if (child.geometry) child.geometry.dispose();
    if (child.material) child.material.dispose();
    ghostCubeGroup.remove(child);
  }

  if (metricMode !== "rgb" || !showEmptyRgb) {
    ghostCubeGroup.visible = false;
    return;
  }
  ghostCubeGroup.visible = true;

  // 1. 외곽 정육면체 프레임 (1px 검은 실선)
  const outerGeo = new THREE.BoxGeometry(coreSize, coreSize, coreSize);
  const outerEdges = new THREE.EdgesGeometry(outerGeo);
  const outerLine = new THREE.LineSegments(
    outerEdges,
    new THREE.LineBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.35,
    }),
  );
  ghostCubeGroup.add(outerLine);

  // 2. 존재하는 RGB 칸 집합 파악
  const occupiedKeys = new Set();
  tilesData.forEach((t) => {
    const bx = Math.min(bins - 1, Math.floor((t.r / 256) * bins));
    const by = Math.min(bins - 1, Math.floor((t.g / 256) * bins));
    const bz = Math.min(bins - 1, Math.floor((t.b / 256) * bins));
    occupiedKeys.add(`${bx},${by},${bz}`);
  });

  // 3. 존재하지 않는 빈 RGB 칸들을 얇은 와이어 큐브(InstancedMesh)로 표시
  const displayBins = Math.min(bins, 12); // 시각적 가독성과 성능을 위한 격자 밀도
  const stepSize = coreSize / displayBins;
  const ghostGeo = new THREE.BoxGeometry(
    stepSize * 0.92,
    stepSize * 0.92,
    stepSize * 0.92,
  );
  const ghostMat = new THREE.MeshBasicMaterial({
    color: 0xe8e8e8,
    wireframe: true,
    transparent: true,
    opacity: 0.32,
  });

  const totalSlots = displayBins * displayBins * displayBins;
  const instMesh = new THREE.InstancedMesh(ghostGeo, ghostMat, totalSlots);
  const dummy = new THREE.Object3D();
  let idx = 0;

  for (let x = 0; x < displayBins; x++) {
    for (let y = 0; y < displayBins; y++) {
      for (let z = 0; z < displayBins; z++) {
        const px = ((x + 0.5) / displayBins - 0.5) * coreSize;
        const py = ((y + 0.5) / displayBins - 0.5) * coreSize;
        const pz = ((z + 0.5) / displayBins - 0.5) * coreSize;
        dummy.position.set(px, py, pz);
        dummy.updateMatrix();
        instMesh.setMatrixAt(idx++, dummy.matrix);
      }
    }
  }
  instMesh.instanceMatrix.needsUpdate = true;
  ghostCubeGroup.add(instMesh);
}

function build3DBars() {
  while (barGroup.children.length > 0) {
    const child = barGroup.children[0];
    child.geometry.dispose();
    child.material.dispose();
    barGroup.remove(child);
  }
  barMeshes = [];
  selected3DMesh = null;
  if (anchorHull) {
    anchorHull.material.dispose();
    anchorHull = null;
  }

  const baseGeo = new THREE.BoxGeometry(1, 1, 1);

  tilesData.forEach((tile) => {
    const mat = new THREE.MeshLambertMaterial({
      color: new THREE.Color(tile.r / 255, tile.g / 255, tile.b / 255),
    });
    const mesh = new THREE.Mesh(baseGeo, mat);

    mesh.userData = {
      tile,
      scatterPos: new THREE.Vector3(
        (Math.random() - 0.5) * 26,
        (Math.random() - 0.5) * 26,
        (Math.random() - 0.5) * 26,
      ),
      scatterRot: new THREE.Euler(
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI * 2,
      ),
      targetPos: new THREE.Vector3(),
      targetQuat: new THREE.Quaternion(),
      targetScale: new THREE.Vector3(1, 1, 1),
    };

    mesh.position.copy(mesh.userData.scatterPos);
    mesh.rotation.copy(mesh.userData.scatterRot);
    barGroup.add(mesh);
    barMeshes.push(mesh);

    // 선택한 칸: 뒷면만 그리는 살짝 큰 빨간 상자로 바깥 테두리 강조
    // 다른 막대에 묻혀도 보이도록 앵커와 테두리는 항상 맨 위에 그림
    if (tile === anchorTile) {
      anchorHull = new THREE.Mesh(
        baseGeo,
        new THREE.MeshBasicMaterial({
          color: ANCHOR_OUTLINE_COLOR,
          side: THREE.BackSide,
          depthTest: false,
          depthWrite: false,
        }),
      );
      anchorHull.renderOrder = 998;
      mat.depthTest = false;
      mesh.renderOrder = 999;
      mesh.add(anchorHull);
    }
  });

  updateInspectorUI(null);
  animProgress = 0;
  computeTargetTransforms();
  window.dispatchEvent(new Event("bars-built"));
}

function computeTargetTransforms() {
  if (!barMeshes.length || !anchorTile) return;

  const N = GRID_STEPS[gridStepIndex];
  const kExtrude = parseFloat(sliderExtrusion.value);
  const coreSpread = parseFloat(sliderCoreSpread.value);
  const radialAngle = parseFloat(sliderRadial.value);
  const thicknessFactor = parseFloat(sliderThickness.value);

  const coreSize = 6.0 * coreSpread;
  const halfCore = coreSize / 2;
  const upVec = new THREE.Vector3(0, 1, 0);

  // 실제 최대 거리 동적 계산
  let actualMaxGridDist = 0.0001;
  let actualMaxColorDist = 0.0001;

  for (let i = 0; i < barMeshes.length; i++) {
    const t = barMeshes[i].userData.tile;
    const gd = Math.hypot(t.col - anchorTile.col, t.row - anchorTile.row);
    if (gd > actualMaxGridDist) actualMaxGridDist = gd;

    const cd = Math.hypot(
      t.r - anchorTile.r,
      t.g - anchorTile.g,
      t.b - anchorTile.b,
    );
    if (cd > actualMaxColorDist) actualMaxColorDist = cd;
  }

  if (metricMode === "grid") {
    ghostCubeGroup.visible = false;

    const faceDim = Math.max(2, Math.ceil(Math.sqrt((N * N) / 6)));
    const cellPitch = coreSize / faceDim;
    const barWidth = cellPitch * thicknessFactor;

    const faces = [
      {
        normal: new THREE.Vector3(0, 0, 1),
        uAxis: new THREE.Vector3(1, 0, 0),
        vAxis: new THREE.Vector3(0, 1, 0),
      },
      {
        normal: new THREE.Vector3(1, 0, 0),
        uAxis: new THREE.Vector3(0, 0, -1),
        vAxis: new THREE.Vector3(0, 1, 0),
      },
      {
        normal: new THREE.Vector3(0, 0, -1),
        uAxis: new THREE.Vector3(-1, 0, 0),
        vAxis: new THREE.Vector3(0, 1, 0),
      },
      {
        normal: new THREE.Vector3(-1, 0, 0),
        uAxis: new THREE.Vector3(0, 0, 1),
        vAxis: new THREE.Vector3(0, 1, 0),
      },
      {
        normal: new THREE.Vector3(0, 1, 0),
        uAxis: new THREE.Vector3(1, 0, 0),
        vAxis: new THREE.Vector3(0, 0, -1),
      },
      {
        normal: new THREE.Vector3(0, -1, 0),
        uAxis: new THREE.Vector3(1, 0, 0),
        vAxis: new THREE.Vector3(0, 0, 1),
      },
    ];

    // 앵커 타일이 앞면(+Z) 중앙에 오도록 순환 정렬
    const anchorIndex = tilesData.indexOf(anchorTile);
    const frontCenterOffset = Math.floor((faceDim * faceDim) / 2);

    barMeshes.forEach((mesh, idx) => {
      const t = mesh.userData.tile;

      const gridDist = Math.hypot(
        t.col - anchorTile.col,
        t.row - anchorTile.row,
      );
      const normDist = gridDist / actualMaxGridDist;

      const shiftedIdx =
        (idx - anchorIndex + frontCenterOffset + barMeshes.length) %
        barMeshes.length;
      const slotsPerFace = faceDim * faceDim;
      const faceIdx = Math.min(5, Math.floor(shiftedIdx / slotsPerFace));
      const localIdx = shiftedIdx % slotsPerFace;
      const fRow = Math.floor(localIdx / faceDim);
      const fCol = localIdx % faceDim;

      const u = ((fCol + 0.5) / faceDim - 0.5) * coreSize;
      const v = (0.5 - (fRow + 0.5) / faceDim) * coreSize;

      const f = faces[faceIdx];
      const basePos = new THREE.Vector3()
        .addScaledVector(f.normal, halfCore)
        .addScaledVector(f.uAxis, u)
        .addScaledVector(f.vAxis, v);

      const radialDir = basePos.clone().normalize();
      const extrudeDir = f.normal
        .clone()
        .lerp(radialDir, radialAngle)
        .normalize();

      // 규칙 1) 이미지 안에서의 위치 거리 → 막대 길이
      const barLen = barWidth + Math.pow(normDist, 0.75) * 11.5 * kExtrude;
      // 참고값) 선택한 칸과의 RGB 차이 (패널 표시용)
      const colorDist = Math.hypot(
        t.r - anchorTile.r,
        t.g - anchorTile.g,
        t.b - anchorTile.b,
      );
      const barHeight = barWidth; // 정사각형 단면
      // 규칙 3) 각 칸의 평균색 → 막대 색 (build3DBars에서 지정)
      const centerPos = basePos
        .clone()
        .addScaledVector(extrudeDir, (barLen - barWidth) * 0.5);

      mesh.userData.targetPos.copy(centerPos);
      mesh.userData.targetQuat.setFromUnitVectors(upVec, extrudeDir);
      mesh.userData.targetScale.set(barWidth, barLen, barHeight);
      mesh.userData.metrics = {
        gridDist,
        colorDist,
        length: barLen,
        height: barHeight,
      };
    });
  } else {
    // RGB SPACE: 앵커 색상(R0, G0, B0)이 정육면체 중심(0,0,0)이 되도록 모듈로 순환 정렬
    const bins = Math.max(6, Math.min(40, N));
    const voxelPitch = coreSize / bins;
    const voxelSize = voxelPitch * thicknessFactor;

    buildGhostRgbCube(coreSize, bins);

    barMeshes.forEach((mesh) => {
      const t = mesh.userData.tile;

      // 앵커 색상 C0가 중심(0.5, 0.5, 0.5)에 오도록 모듈로 이동
      // 실제 색 차이 (R−R0)를 그대로 좌표로: −255 ~ +255 → 0 ~ 1, 기준 색 C0는 중심(0.5)
      const toNorm = (d) => (d + 255) / 510;
      const normR = toNorm(t.r - anchorTile.r);
      const normG = toNorm(t.g - anchorTile.g);
      const normB = toNorm(t.b - anchorTile.b);

      const bx = Math.min(bins - 1, Math.floor(normR * bins));
      const by = Math.min(bins - 1, Math.floor(normG * bins));
      const bz = Math.min(bins - 1, Math.floor(normB * bins));

      const px = ((bx + 0.5) / bins - 0.5) * coreSize;
      const py = ((by + 0.5) / bins - 0.5) * coreSize;
      const pz = ((bz + 0.5) / bins - 0.5) * coreSize;

      const basePos = new THREE.Vector3(px, py, pz);

      const absX = Math.abs(px);
      const absY = Math.abs(py);
      const absZ = Math.abs(pz);
      const faceNormal = new THREE.Vector3(0, 1, 0);

      if (absX >= absY && absX >= absZ) {
        faceNormal.set(px >= 0 ? 1 : -1, 0, 0);
      } else if (absY >= absX && absY >= absZ) {
        faceNormal.set(0, py >= 0 ? 1 : -1, 0);
      } else {
        faceNormal.set(0, 0, pz >= 0 ? 1 : -1);
      }

      const radialDir =
        basePos.lengthSq() > 0.0001
          ? basePos.clone().normalize()
          : faceNormal.clone();

      const extrudeDir = faceNormal
        .clone()
        .lerp(radialDir, radialAngle)
        .normalize();

      const colorDist = Math.hypot(
        t.r - anchorTile.r,
        t.g - anchorTile.g,
        t.b - anchorTile.b,
      );
      const normColorDist = colorDist / actualMaxColorDist;

      const barLen =
        voxelSize + Math.pow(normColorDist, 0.75) * 11.5 * kExtrude;
      const centerPos = basePos
        .clone()
        .addScaledVector(extrudeDir, (barLen - voxelSize) * 0.5);

      mesh.userData.targetPos.copy(centerPos);
      mesh.userData.targetQuat.setFromUnitVectors(upVec, extrudeDir);
      mesh.userData.targetScale.set(voxelSize, barLen, voxelSize);
      mesh.userData.metrics = {
        gridDist: Math.hypot(t.col - anchorTile.col, t.row - anchorTile.row),
        colorDist,
        length: barLen,
        height: voxelSize,
      };
      mesh.userData.binKey = `${bx},${by},${bz}`;
    });

    // 같은 칸(bin)에 들어간 막대들은 시작점·방향이 같아 면이 정확히 겹침
    // → 확대하면 지글거리는 노이즈(z-fighting). 짧은 막대일수록 아주 조금 굵게 해서
    //   면이 겹치지 않게 함 (긴 막대가 짧은 막대 안쪽으로 들어감)
    const byBin = new Map();
    barMeshes.forEach((m) => {
      const k = m.userData.binKey;
      if (!byBin.has(k)) byBin.set(k, []);
      byBin.get(k).push(m);
    });
    byBin.forEach((list) => {
      if (list.length < 2) return;
      list.sort((a, b) => b.userData.targetScale.y - a.userData.targetScale.y);
      list.forEach((m, rank) => {
        const w = voxelSize * (1 + rank * 0.012);
        const sc = m.userData.targetScale;
        const dir = new THREE.Vector3(0, 1, 0).applyQuaternion(m.userData.targetQuat);
        // 시작면도 살짝 안쪽으로 밀어 끝면끼리도 겹치지 않게
        m.userData.targetPos.addScaledVector(dir, -rank * voxelSize * 0.006);
        sc.set(w, sc.y + rank * voxelSize * 0.012, w);
      });
    });
  }
}

function enter3DStage() {
  is3DMode = true;
  document.body.classList.add("in-3d");
  updateStageLabel();
  stage2d.classList.add("fade-out");
  stage3d.classList.add("active");
  controls3d.classList.add("visible");
  inspectorPanel.classList.add("visible");

  if (!renderer) {
    init3D();
  }
  build3DBars();
}

function resetAll() {
  is3DMode = false;
  document.body.classList.remove("in-3d");
  isMosaicMode = false;
  gridStepIndex = 0;
  hoveredTile = null;
  anchorTile = null;
  selected3DMesh = null;

  eyedropper.style.display = "none";
  stage3d.classList.remove("active");
  controls3d.classList.remove("visible");
  inspectorPanel.classList.remove("visible");
  stage2d.classList.remove("fade-out");

  updateStageLabel();
  fit2DCanvas();
  // picker.js가 처음 화면(사진 + 5*5)으로 돌아가도록 알림
  window.dispatchEvent(new Event("stage-reset"));
}

function animate3D() {
  requestAnimationFrame(animate3D);
  if (!is3DMode) return;

  if (animProgress < 1) {
    animProgress = Math.min(1, animProgress + 0.024);
  }
  const ease = 1 - Math.pow(1 - animProgress, 3);

  for (let i = 0; i < barMeshes.length; i++) {
    const m = barMeshes[i];
    const u = m.userData;

    if (animProgress < 1) {
      m.position.lerpVectors(u.scatterPos, u.targetPos, ease);
      const scatterQuat = new THREE.Quaternion().setFromEuler(u.scatterRot);
      m.quaternion.slerpQuaternions(scatterQuat, u.targetQuat, ease);
      m.scale.lerpVectors(
        new THREE.Vector3(0.4, 0.4, 0.4),
        u.targetScale,
        ease,
      );
    } else {
      m.position.lerp(u.targetPos, 0.16);
      m.quaternion.slerp(u.targetQuat, 0.16);
      m.scale.lerp(u.targetScale, 0.16);
    }
  }

  // 부모 막대가 늘어나도 테두리 두께는 일정하게
  if (anchorHull && anchorHull.parent) {
    const ps = anchorHull.parent.scale;
    const w = ANCHOR_OUTLINE_WIDTH * 2;
    anchorHull.scale.set(
      1 + w / Math.max(ps.x, 0.001),
      1 + w / Math.max(ps.y, 0.001),
      1 + w / Math.max(ps.z, 0.001),
    );
  }

  controls.update();
  renderer.render(scene, camera);
}

// Controls & UI Events
btnReset.addEventListener("click", resetAll);

btnToggleEmpty.addEventListener("click", () => {
  showEmptyRgb = !showEmptyRgb;
  btnToggleEmpty.textContent = showEmptyRgb
    ? "EMPTY RGB: ON"
    : "EMPTY RGB: OFF";
  computeTargetTransforms();
});

btnUpload.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (ev) => loadSourceImage(ev.target.result);
  reader.readAsDataURL(file);
});

btnModeGrid.addEventListener("click", () => {
  metricMode = "grid";
  btnModeGrid.classList.add("active");
  btnModeRgb.classList.remove("active");
  updateStageLabel();
  computeTargetTransforms();
});

btnModeRgb.addEventListener("click", () => {
  metricMode = "rgb";
  btnModeRgb.classList.add("active");
  btnModeGrid.classList.remove("active");
  updateStageLabel();
  computeTargetTransforms();
});

sliderExtrusion.addEventListener("input", () => {
  valExtrusion.textContent = parseFloat(sliderExtrusion.value).toFixed(2);
  computeTargetTransforms();
});

sliderCoreSpread.addEventListener("input", () => {
  valCoreSpread.textContent = parseFloat(sliderCoreSpread.value).toFixed(2);
  computeTargetTransforms();
});

sliderRadial.addEventListener("input", () => {
  valRadial.textContent = parseFloat(sliderRadial.value).toFixed(2);
  computeTargetTransforms();
});

sliderThickness.addEventListener("input", () => {
  valThickness.textContent = parseFloat(sliderThickness.value).toFixed(2);
  computeTargetTransforms();
});

window.addEventListener("resize", () => {
  if (!is3DMode) {
    fit2DCanvas();
  }
  if (renderer && camera) {
    camera.aspect = stage3d.clientWidth / Math.max(1, stage3d.clientHeight);
    camera.updateProjectionMatrix();
    renderer.setSize(stage3d.clientWidth, stage3d.clientHeight);
  }
});

// Boot
loadSourceImage(LOCAL_IMAGE_PATH, FALLBACK_IMAGE_SRC);
