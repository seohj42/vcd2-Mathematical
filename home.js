/**
 * HOME — 배경에서 회전하는 "외곽선만 보이는" 바 큐브
 *
 * 렌더링 방식 (카툰 렌더링의 실루엣 라인만 추출):
 *  1) 바 큐브를 흰색 단색으로 마스크 텍스처에 렌더링 (겹침/음영 없음 → 평면)
 *  2) Jump Flooding으로 마스크 바깥 각 픽셀의 "실루엣까지 거리"를 계산
 *  3) 거리값을 3개의 띠로 나눠 서로 다른 색의 굵은 외곽선 3겹을 칠함
 *  → 3D로 돌아가도 안쪽은 하얀 평면, 바깥 실루엣에만 굵은 선이 생깁니다.
 */
(() => {
  // ---- 디자인 파라미터 (여기만 바꾸면 됩니다) ----
  const OUTLINE_COLORS = ["#FF2D55", "#00C853", "#2962FF"]; // 안쪽 → 바깥쪽
  const OUTLINE_WIDTH = 14; // 한 겹 두께 (CSS px)
  const FILL_COLOR = "#FFFFFF"; // 큐브 안쪽
  // 외곽선 바깥 하프톤 점
  const HALFTONE_COLOR = "#2962FF"; // 바깥쪽 파란 외곽선과 같은 색
  const HALFTONE_MAX = 0.56; // 가장 큰 점 반지름 (칸 크기 대비) — 작을수록 얇아짐
  const HALFTONE_HOLE_FROM = 0.34; // 반지름이 이 값(칸 대비)보다 크면 안에 하얀 점
  const HALFTONE_HOLE = 0.38; // 하얀 점 반지름 (파란 점 대비)
  const HALFTONE_OFFSET = [7, 7]; // 그림자 방향 (오른쪽, 아래) CSS px
  const HALFTONE_CELL = 16; // 점 간격 (CSS px)
  const HALFTONE_REACH = 90; // 외곽선에서 점이 사라지기까지 거리 (CSS px)
  // 배경 · 글자 배치는 style.css의 #home / .home-room / .home-word 에서 조절
  const GRID_STEPS_HOME = [5, 10]; // 클릭할 때마다 N × N 바뀜 (순환)
  let gridStepIdx = 0; // 처음엔 5 × 5
  const ROT_SPEED = 0.13; // 자동 회전 속도 (rad / 초)

  // ---- 성능 (노트북 발열 줄이기) ----
  const RENDER_SCALE = 1; // 1 = CSS 픽셀 해상도 (레티나 2배 대신). 더 낮추려면 0.75
  const MAX_FPS = 30; // 초당 렌더링 횟수 상한

  // 화면 배치 (1728 × 1117 시안 기준 px) — 큐브 중심 위치와 크기
  const DESIGN = [1728, 1117]; // 시안 크기 — 화면에 비율 그대로 맞춤 (style.css의 --u와 같음)
  const CUBE_CENTER = [930, 420]; // 시안에서 큐브 중심 (막대가 모이는 곳)
  const CAMERA_DIST = 39; // 시안 크기에서의 카메라 거리 (작을수록 큐브가 커짐)

  const home = document.getElementById("home");
  const mount = document.getElementById("homeCanvas");
  const btnEnter = document.getElementById("btnEnter");
  const btnHome = document.getElementById("btnHome");

  let running = true;
  let tiles = [];
  let sourceCanvas = null;

  // ---------- Three.js 기본 세팅 ----------
  const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, RENDER_SCALE));
  renderer.setSize(window.innerWidth, window.innerHeight);
  mount.appendChild(renderer.domElement);

  const isWebGL2 = renderer.capabilities.isWebGL2;
  const hasFloat =
    isWebGL2 && !!renderer.extensions.get("EXT_color_buffer_float");

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    34,
    window.innerWidth / window.innerHeight,
    0.1,
    500,
  );

  const pivot = new THREE.Group();
  scene.add(pivot);

  const maskMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  let bars = null;

  // ---------- 렌더 타겟 ----------
  const bufSize = new THREE.Vector2();
  let maskRT, seedA, seedB;

  function makeTargets() {
    renderer.getDrawingBufferSize(bufSize);
    const w = bufSize.x;
    const h = bufSize.y;
    [maskRT, seedA, seedB].forEach((rt) => rt && rt.dispose());

    const maskOpts = {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
    };
    maskRT =
      isWebGL2 && THREE.WebGLMultisampleRenderTarget
        ? new THREE.WebGLMultisampleRenderTarget(w, h, maskOpts)
        : new THREE.WebGLRenderTarget(w, h, maskOpts);

    // 좌표가 2048px 이하면 HalfFloat로 충분 (메모리 대역폭 절반)
    const floatType =
      hasFloat && Math.max(w, h) > 2048 ? THREE.FloatType : THREE.HalfFloatType;
    const seedOpts = {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      format: THREE.RGBAFormat,
      type: floatType,
      depthBuffer: false,
    };
    seedA = new THREE.WebGLRenderTarget(w, h, seedOpts);
    seedB = new THREE.WebGLRenderTarget(w, h, seedOpts);
  }

  // ---------- 풀스크린 셰이더 패스 ----------
  const quadScene = new THREE.Scene();
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  quadScene.add(quad);

  const vert = `void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }`;

  const seedMat = new THREE.ShaderMaterial({
    uniforms: { tMask: { value: null }, res: { value: new THREE.Vector2() } },
    vertexShader: vert,
    fragmentShader: `
      uniform sampler2D tMask; uniform vec2 res;
      void main(){
        float m = texture2D(tMask, gl_FragCoord.xy / res).r;
        gl_FragColor = m > 0.5 ? vec4(gl_FragCoord.xy, 0.0, 1.0) : vec4(-1.0, -1.0, 0.0, 0.0);
      }`,
  });

  const jfaMat = new THREE.ShaderMaterial({
    uniforms: {
      tSeed: { value: null },
      res: { value: new THREE.Vector2() },
      stepSize: { value: 1 },
    },
    vertexShader: vert,
    fragmentShader: `
      uniform sampler2D tSeed; uniform vec2 res; uniform float stepSize;
      void main(){
        vec2 p = gl_FragCoord.xy;
        vec4 best = vec4(-1.0, -1.0, 0.0, 0.0);
        float bd = 1e10;
        for (int y = -1; y <= 1; y++) {
          for (int x = -1; x <= 1; x++) {
            vec2 q = p + vec2(float(x), float(y)) * stepSize;
            if (q.x < 0.0 || q.y < 0.0 || q.x >= res.x || q.y >= res.y) continue;
            vec4 s = texture2D(tSeed, q / res);
            if (s.w > 0.5) {
              float d = distance(s.xy, p);
              if (d < bd) { bd = d; best = s; }
            }
          }
        }
        gl_FragColor = best;
      }`,
  });

  const toVec3 = (hex) => {
    const c = new THREE.Color(hex);
    return new THREE.Vector3(c.r, c.g, c.b);
  };

  const compositeMat = new THREE.ShaderMaterial({
    uniforms: {
      tSeed: { value: null },
      tMask: { value: null },
      res: { value: new THREE.Vector2() },
      edges: { value: new THREE.Vector3() },
      c1: { value: toVec3(OUTLINE_COLORS[0]) },
      c2: { value: toVec3(OUTLINE_COLORS[1]) },
      c3: { value: toVec3(OUTLINE_COLORS[2]) },
      fill: { value: toVec3(FILL_COLOR) },
      htCol: { value: toVec3(HALFTONE_COLOR) },
      htCell: { value: 16 },
      htReach: { value: 120 },
      htOffset: { value: new THREE.Vector2() },
      htMax: { value: HALFTONE_MAX },
      htHoleFrom: { value: HALFTONE_HOLE_FROM },
      htHole: { value: HALFTONE_HOLE },
    },
    vertexShader: vert,
    fragmentShader: `
      uniform sampler2D tSeed; uniform sampler2D tMask;
      uniform vec2 res; uniform vec3 edges;
      uniform vec3 c1; uniform vec3 c2; uniform vec3 c3;
      uniform vec3 fill;
      uniform vec3 htCol; uniform float htCell; uniform float htReach;
      uniform vec2 htOffset;
      uniform float htMax; uniform float htHoleFrom; uniform float htHole;

      float distAt(vec2 q){
        vec4 s = texture2D(tSeed, q / res);
        return s.w > 0.5 ? distance(s.xy, q) : 1e5;
      }

      void main(){
        vec2 p = gl_FragCoord.xy;
        vec2 uv = p / res;
        vec4 s = texture2D(tSeed, uv);
        float d = s.w > 0.5 ? distance(s.xy, p) : 1e5;
        float aa = 0.8;
        float a3 = 1.0 - smoothstep(edges.z - aa, edges.z + aa, d);
        float a2 = 1.0 - smoothstep(edges.y - aa, edges.y + aa, d);
        float a1 = 1.0 - smoothstep(edges.x - aa, edges.x + aa, d);
        float m = texture2D(tMask, uv).r;
        vec3 col = c3;
        col = mix(col, c2, a2);
        col = mix(col, c1, a1);
        col = mix(col, fill, m);
        float alpha = max(a3, m);

        // 하프톤: 화면에 고정된 격자의 각 칸 중심에서 실루엣까지 거리를 재고,
        // 가까울수록 큰 원 / 멀수록 작은 원 → 외곽을 따라 점점 흩어짐
        vec2 rel = p - res * 0.5;
        vec2 cellId = floor(rel / htCell);
        vec2 center = (cellId + 0.5) * htCell + res * 0.5;
        float dc = distAt(center - htOffset); // 그림자처럼 살짝 비껴서 따라감
        float t = clamp((dc - edges.z) / htReach, 0.0, 1.0);
        float radius = htCell * htMax * pow(1.0 - t, 1.25);
        float dp = distance(p, center);
        float dotA = 1.0 - smoothstep(radius - 0.7, radius + 0.7, dp);
        dotA *= step(0.6, radius);
        // 큰 점은 가운데에 작은 하얀 점
        float holeR = radius * htHole;
        float holeA = (1.0 - smoothstep(holeR - 0.7, holeR + 0.7, dp))
                    * step(htCell * htHoleFrom, radius);
        vec3 dotCol = mix(htCol, vec3(1.0), holeA);

        // 바깥은 투명 → CSS 배경이 비침 (premultiplied alpha)
        vec3 outCol = col * alpha + dotCol * dotA * (1.0 - alpha);
        float outA = alpha + dotA * (1.0 - alpha);
        gl_FragColor = vec4(outCol, outA);
      }`,
  });

  function runPass(material, target) {
    quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(quadScene, quadCam);
  }

  function renderOutline() {
    const w = bufSize.x;
    const h = bufSize.y;
    const px = OUTLINE_WIDTH * renderer.getPixelRatio();
    const dpr = renderer.getPixelRatio();
    const htCell = HALFTONE_CELL * dpr;
    const htReach = HALFTONE_REACH * dpr;
    const maxDist = px * 3 + htReach + htCell + 2;

    // 1) 마스크
    renderer.setClearColor(0x000000, 1);
    renderer.setRenderTarget(maskRT);
    renderer.clear();
    renderer.render(scene, camera);

    // 2) JFA 시드
    seedMat.uniforms.tMask.value = maskRT.texture;
    seedMat.uniforms.res.value.set(w, h);
    runPass(seedMat, seedA);

    // 3) JFA 전파 (필요한 거리까지만)
    let stepSize = 1;
    while (stepSize * 2 < maxDist) stepSize *= 2;
    let src = seedA;
    let dst = seedB;
    jfaMat.uniforms.res.value.set(w, h);
    const steps = [];
    for (let s = stepSize; s >= 1; s /= 2) steps.push(s);
    steps.push(1); // JFA+1 정확도 보정
    for (const s of steps) {
      jfaMat.uniforms.tSeed.value = src.texture;
      jfaMat.uniforms.stepSize.value = s;
      runPass(jfaMat, dst);
      [src, dst] = [dst, src];
    }

    // 4) 합성 → 화면
    compositeMat.uniforms.tSeed.value = src.texture;
    compositeMat.uniforms.tMask.value = maskRT.texture;
    compositeMat.uniforms.res.value.set(w, h);
    compositeMat.uniforms.edges.value.set(px, px * 2, px * 3);
    compositeMat.uniforms.htCell.value = htCell;
    compositeMat.uniforms.htReach.value = htReach;
    // gl 좌표는 y가 위로 증가 → 아래쪽 그림자는 y를 음수로
    compositeMat.uniforms.htOffset.value.set(
      HALFTONE_OFFSET[0] * dpr,
      -HALFTONE_OFFSET[1] * dpr,
    );
    runPass(compositeMat, null);
  }

  // ---------- 사진 → 바 큐브 형태 ----------
  function computeTiles(srcCanvas, N) {
    const side = srcCanvas.width;
    const ctx = srcCanvas.getContext("2d");
    const data = ctx.getImageData(0, 0, side, side).data;
    const cell = side / N;
    const out = [];
    for (let row = 0; row < N; row++) {
      for (let col = 0; col < N; col++) {
        const x0 = Math.floor(col * cell);
        const y0 = Math.floor(row * cell);
        const x1 = Math.max(x0 + 1, Math.floor((col + 1) * cell));
        const y1 = Math.max(y0 + 1, Math.floor((row + 1) * cell));
        const step = Math.max(1, Math.floor((x1 - x0) / 6));
        let r = 0,
          g = 0,
          b = 0,
          n = 0;
        for (let y = y0; y < y1; y += step) {
          for (let x = x0; x < x1; x += step) {
            const i = (y * side + x) * 4;
            r += data[i];
            g += data[i + 1];
            b += data[i + 2];
            n++;
          }
        }
        out.push({ row, col, r: r / n, g: g / n, b: b / n });
      }
    }
    return out;
  }

  const FACES = [
    [new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0)],
    [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0)],
    [new THREE.Vector3(0, 0, -1), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0)],
    [new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0)],
    [new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, -1)],
    [new THREE.Vector3(0, -1, 0), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1)],
  ];

  function buildBars() {
    if (bars) {
      pivot.remove(bars);
      bars.dispose();
    }
    const N = GRID_STEPS_HOME[gridStepIdx];
    const anchorIdx = Math.floor(N / 2) * N + Math.floor(N / 2);
    const anchor = tiles[anchorIdx];

    // STAGE 04 GRID DISTANCE 모드와 같은 배치 규칙 (k=1, spread=1, radial=0.25, thick=0.9)
    const coreSize = 6.0;
    const half = coreSize / 2;
    const radial = 0.25;
    const faceDim = Math.max(2, Math.ceil(Math.sqrt((N * N) / 6)));
    const barW = (coreSize / faceDim) * 0.5; // 더 얇게
    const offset = Math.floor((faceDim * faceDim) / 2);
    const up = new THREE.Vector3(0, 1, 0);

    let maxD = 0.0001;
    tiles.forEach((t) => {
      maxD = Math.max(maxD, Math.hypot(t.col - anchor.col, t.row - anchor.row));
    });

    bars = new THREE.InstancedMesh(boxGeo, maskMaterial, tiles.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3();

    tiles.forEach((t, idx) => {
      const nd = Math.hypot(t.col - anchor.col, t.row - anchor.row) / maxD;
      const shifted = (idx - anchorIdx + offset + tiles.length) % tiles.length;
      const per = faceDim * faceDim;
      const [normal, uAx, vAx] = FACES[Math.min(5, Math.floor(shifted / per))];
      const local = shifted % per;
      const u = (((local % faceDim) + 0.5) / faceDim - 0.5) * coreSize;
      const v = (0.5 - (Math.floor(local / faceDim) + 0.5) / faceDim) * coreSize;

      const base = new THREE.Vector3()
        .addScaledVector(normal, half)
        .addScaledVector(uAx, u)
        .addScaledVector(vAx, v);
      const dir = normal.clone().lerp(base.clone().normalize(), radial).normalize();
      const len = barW + Math.pow(nd, 0.75) * 11.5;

      pos.copy(base).addScaledVector(dir, (len - barW) * 0.5);
      q.setFromUnitVectors(up, dir);
      scl.set(barW, len, barW);
      m.compose(pos, q, scl);
      bars.setMatrixAt(idx, m);
    });
    bars.instanceMatrix.needsUpdate = true;
    pivot.add(bars);

  }

  // ---------- 카메라 / 크기 ----------
  function layout() {
    renderer.setSize(window.innerWidth, window.innerHeight);
    fitCamera();
    makeTargets();
  }

  function fitCamera() {
    const W = window.innerWidth;
    const H = window.innerHeight;
    camera.aspect = W / H;
    // 시안 비율 그대로 맞춘 배치 (CSS와 같은 계산)
    const u = Math.min(W / DESIGN[0], H / DESIGN[1]);
    const cx = (W - DESIGN[0] * u) / 2 + CUBE_CENTER[0] * u;
    const cy = (H - DESIGN[1] * u) / 2 + CUBE_CENTER[1] * u;
    camera.setViewOffset(W, H, W / 2 - cx, H / 2 - cy, W, H);
    camera.updateProjectionMatrix();

    // 화면에 비례한 거리 → 큐브도 시안 비율대로 커지고 작아짐
    const D = (CAMERA_DIST * H) / (DESIGN[1] * u);
    camera.position.set(0, 0, D);
    camera.lookAt(0, 0, 0);
  }

  // ---------- 인터랙션: 마우스 위치로 아주 살짝 기울기 ----------
  const TILT_X = 0.12; // 위아래 기울기 최대 (rad) — 키우면 더 많이 기울어짐
  const TILT_Y = 0.2; // 좌우 기울기 최대 (rad)
  const tilt = { x: 0, y: 0, tx: 0, ty: 0 };
  window.addEventListener("pointermove", (e) => {
    tilt.tx = (e.clientY / window.innerHeight - 0.5) * TILT_X;
    tilt.ty = (e.clientX / window.innerWidth - 0.5) * TILT_Y;
  });

  // ---------- 타이틀: 마우스를 올리면 글자가 쫘르르 바뀌다 원래대로 ----------
  const SCRAMBLE_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ#%&@$*+=";
  const SCRAMBLE_MS = 700; // 전체 길이
  const SCRAMBLE_TICK = 45; // 글자 바뀌는 간격
  const words = [...document.querySelectorAll("#home .scramble")].map((el) => {
    const text = el.textContent.trim();
    el.textContent = "";
    const chars = [...text].map((ch) => {
      const sp = document.createElement("span");
      sp.className = "sc-char";
      sp.textContent = ch === " " ? "\u00A0" : ch;
      sp.dataset.ch = ch === " " ? "\u00A0" : ch;
      if (ch === " ") sp.dataset.space = "1";
      el.appendChild(sp);
      return sp;
    });
    const w = { el, chars, busy: false };
    el.addEventListener("pointerenter", () => scramble(w));
    return w;
  });
  function lockCharWidths() {
    // 글자 폭 고정 → 바뀌는 동안 단어가 흔들리지 않게 (세로 글자는 높이)
    words.forEach(({ el, chars }) => {
      const vertical = getComputedStyle(el).writingMode.startsWith("vertical");
      chars.forEach((sp) => {
        sp.style.inlineSize = "";
        sp.textContent = sp.dataset.ch;
      });
      chars.forEach((sp) => {
        const r = sp.getBoundingClientRect();
        sp.style.inlineSize = (vertical ? r.height : r.width) + "px";
      });
    });
  }
  function scramble(w) {
    if (w.busy) return;
    w.busy = true;
    const start = performance.now();
    const n = w.chars.length;
    const timer = setInterval(() => {
      const k = (performance.now() - start) / SCRAMBLE_MS; // 0 → 1
      w.chars.forEach((sp, i) => {
        // 앞 글자부터 차례로 원래 글자로 돌아옴
        const settleAt = 0.35 + (0.65 * (i + 1)) / n;
        sp.textContent =
          k >= settleAt || sp.dataset.space
            ? sp.dataset.ch
            : SCRAMBLE_CHARS[Math.floor(Math.random() * SCRAMBLE_CHARS.length)];
      });
      if (k >= 1) {
        clearInterval(timer);
        w.chars.forEach((sp) => (sp.textContent = sp.dataset.ch));
        w.busy = false;
      }
    }, SCRAMBLE_TICK);
  }
  if (document.fonts) document.fonts.ready.then(lockCharWidths);
  else lockCharWidths();

  let theta = 0.6;
  const t0 = performance.now();
  let last = t0;
  const minFrameMs = 1000 / MAX_FPS - 1;

  function frame(now) {
    requestAnimationFrame(frame);
    if (!running || !bars) return;
    if (now - last < minFrameMs) return; // FPS 상한
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;

    theta += ROT_SPEED * dt;
    const ease = 1 - Math.pow(0.95, dt * 60); // 부드럽게 따라감
    tilt.x += (tilt.tx - tilt.x) * ease;
    tilt.y += (tilt.ty - tilt.y) * ease;
    const time = (now - t0) / 1000;

    pivot.rotation.set(
      0.42 + Math.sin(time * 0.21) * 0.18 + tilt.x,
      theta + tilt.y,
      Math.sin(time * 0.13) * 0.08,
    );

    renderOutline();
  }

  function rebuild() {
    if (!sourceCanvas) return;
    tiles = computeTiles(sourceCanvas, GRID_STEPS_HOME[gridStepIdx]);
    buildBars();
  }

  // ---------- 화면 전환 ----------
  function showHome() {
    running = true;
    home.classList.remove("is-hidden");
    document.body.classList.add("on-home");
  }

  function hideHome() {
    home.classList.add("is-hidden");
    document.body.classList.remove("on-home");
    // 페이드가 끝나면 렌더링 중지 (GPU 절약)
    setTimeout(() => {
      if (home.classList.contains("is-hidden")) running = false;
    }, 700);
  }

  // ---------- PLAY: 다음 화면 조각이 적힌 정사각형들이 위에서부터 한 줄씩 뒤집히며 펼쳐짐 ----------
  const FLIP_COLS = 16; // 가로 타일 개수 (정사각형 크기 = 화면 폭 / 16)
  const FLIP_MS = 420; // 한 줄이 뒤집히는 시간
  const FLIP_ROW_DELAY = 70; // 아랫줄로 내려갈 때마다 늦어지는 시간
  let flipping = false;

  // 다음 화면(칸 선택 화면)을 그림 한 장으로 — 타일 뒷면에 쓸 것
  function snapshotPicker() {
    const W = window.innerWidth;
    const H = window.innerHeight;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const c = document.createElement("canvas");
    c.width = Math.round(W * dpr);
    c.height = Math.round(H * dpr);
    const ctx = c.getContext("2d");
    ctx.scale(dpr, dpr);
    const picker = document.getElementById("picker");
    ctx.fillStyle = getComputedStyle(picker).backgroundColor || "#fff";
    if (ctx.fillStyle === "rgba(0, 0, 0, 0)") ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, W, H);
    // 사진 정사각형
    const pc = document.getElementById("pickerCanvas");
    if (pc && pc.width) {
      const r = pc.getBoundingClientRect();
      ctx.drawImage(pc, r.left, r.top, r.width, r.height);
    }
    // 글자 (N*N 라벨, BACK)
    const drawText = (el) => {
      const st = getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden" || +st.opacity === 0) return;
      const r = el.getBoundingClientRect();
      ctx.font = `${st.fontWeight} ${st.fontSize} ${st.fontFamily}`;
      ctx.fillStyle = st.color;
      const m = ctx.measureText("Hg");
      const asc = m.fontBoundingBoxAscent;
      const desc = m.fontBoundingBoxDescent;
      const lh = parseFloat(st.lineHeight) || asc + desc;
      ctx.textBaseline = "alphabetic";
      const x = r.left + parseFloat(st.paddingLeft || 0);
      const y = r.top + parseFloat(st.paddingTop || 0) + (lh - (asc + desc)) / 2 + asc;
      // 자간은 직접 한 글자씩 적용 (브라우저마다 canvas letterSpacing 지원이 달라
      // 전환 직후 그림과 실제 화면의 글자 폭이 달라 보이던 문제)
      const ls = parseFloat(st.letterSpacing) || 0;
      const text = el.textContent.trim();
      if ("letterSpacing" in ctx) ctx.letterSpacing = "0px";
      let cx = x;
      for (let i = 0; i < text.length; i++) {
        ctx.fillText(text[i], cx, y);
        // 다음 글자 위치 = 앞부분 전체 폭(커닝 포함) + 자간 누적
        cx = x + ctx.measureText(text.slice(0, i + 1)).width + ls * (i + 1);
      }
    };
    document.querySelectorAll("#pickerLabels > *").forEach(drawText);
    const back = document.getElementById("btnBack");
    if (back) {
      const st = getComputedStyle(back);
      if (st.display !== "none" && st.visibility !== "hidden") {
        const r = back.getBoundingClientRect();
        ctx.fillStyle = st.backgroundColor;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(r.left, r.top, r.width, r.height, r.height / 2);
        else ctx.rect(r.left, r.top, r.width, r.height);
        ctx.fill();
        ctx.font = `${st.fontWeight} ${st.fontSize} ${st.fontFamily}`;
        ctx.fillStyle = st.color;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(back.textContent.trim(), r.left + r.width / 2, r.top + r.height / 2);
        ctx.textAlign = "start";
      }
    }
    return new Promise((res) => c.toBlob((b) => res(URL.createObjectURL(b))));
  }

  async function flipTransition(onDone) {
    if (flipping) return;
    flipping = true;
    const W = window.innerWidth;
    const H = window.innerHeight;
    const url = await snapshotPicker();
    const size = Math.ceil(W / FLIP_COLS);
    const rows = Math.ceil(H / size);
    const layer = document.createElement("div");
    layer.className = "flip-layer";
    const anims = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < FLIP_COLS; c++) {
        const t = document.createElement("div");
        t.className = "flip-tile";
        t.style.cssText =
          `left:${c * size}px;top:${r * size}px;width:${size}px;height:${size}px;` +
          `background-image:url(${url});background-size:${W}px ${H}px;` +
          `background-position:${-c * size}px ${-r * size}px`;
        layer.appendChild(t);
        anims.push(
          t.animate(
            [
              { transform: `perspective(${size * 4}px) rotateX(90deg)` },
              { transform: `perspective(${size * 4}px) rotateX(0deg)` },
            ],
            {
              duration: FLIP_MS,
              delay: r * FLIP_ROW_DELAY, // 같은 줄은 동시에
              easing: "cubic-bezier(0.25, 0.8, 0.35, 1)",
              fill: "both",
            },
          ).finished,
        );
      }
    }
    document.body.appendChild(layer);
    await Promise.all(anims);
    // 다 펼쳐지면 실제 화면으로 바꾸고 타일 제거
    onDone();
    // 실제 화면이 그려진 다음 프레임에 타일 제거
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        layer.remove();
        URL.revokeObjectURL(url);
        flipping = false;
      }),
    );
  }

  btnEnter.addEventListener("click", (e) => {
    e.stopPropagation();
    flipTransition(() => {
      // 페이드 없이 즉시 숨김: 스타일을 바로 적용(reflow)한 뒤에 transition을 되돌려야
      // 남은 0.6초 페이드가 타일이 사라진 뒤에 비치지 않음
      home.style.transition = "none";
      hideHome();
      void home.offsetWidth;
      home.style.transition = "";
    });
  });

  // 홈 아무 곳이나 클릭 → 5×5 ↔ 10×10 전환
  home.addEventListener("click", () => {
    gridStepIdx = (gridStepIdx + 1) % GRID_STEPS_HOME.length;
    rebuild();
  });
  if (btnHome) btnHome.addEventListener("click", showHome);
  window.addEventListener("go-home", showHome); // picker의 BACK 버튼

  window.addEventListener("resize", () => {
    layout();
    lockCharWidths();
  });

  // sketch.js가 사진을 1:1로 자른 뒤 알려줌
  window.addEventListener("source-ready", (e) => {
    sourceCanvas = e.detail.canvas;
    rebuild();
  });

  layout();
  document.body.classList.add("on-home");
  requestAnimationFrame(frame);
})();
