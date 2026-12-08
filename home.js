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
  const HALFTONE_COLOR = "#1B3FB8"; // 파란 외곽선보다 살짝 어두운 파랑 → 그림자처럼
  const HALFTONE_OFFSET = [7, 7]; // 그림자 방향 (오른쪽, 아래) CSS px
  const HALFTONE_CELL = 16; // 점 간격 (CSS px)
  const HALFTONE_REACH = 120; // 외곽선에서 점이 사라지기까지 거리 (CSS px)
  // 배경색 · + 격자 · 배경 타이틀은 style.css의 #home / .home-title 에서 조절
  const GRID_STEPS_HOME = [5, 10]; // 클릭할 때마다 N × N 바뀜 (순환)
  let gridStepIdx = 0; // 처음엔 5 × 5
  const ROT_SPEED = 0.13; // 자동 회전 속도 (rad / 초)

  // ---- 성능 (노트북 발열 줄이기) ----
  const RENDER_SCALE = 1; // 1 = CSS 픽셀 해상도 (레티나 2배 대신). 더 낮추려면 0.75
  const MAX_FPS = 30; // 초당 렌더링 횟수 상한

  // 타이틀 색수차: 채널이 좌우로 어긋나는 폭 (글자 크기 대비 비율)
  const CA_SHIFT = 0.016;
  const caLeft = document.getElementById("caLeft");
  const caRight = document.getElementById("caRight");
  const caText = document.querySelector(".ca-text");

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
    },
    vertexShader: vert,
    fragmentShader: `
      uniform sampler2D tSeed; uniform sampler2D tMask;
      uniform vec2 res; uniform vec3 edges;
      uniform vec3 c1; uniform vec3 c2; uniform vec3 c3;
      uniform vec3 fill;
      uniform vec3 htCol; uniform float htCell; uniform float htReach;
      uniform vec2 htOffset;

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
        // 외곽선 바로 옆은 원이 서로 겹쳐(반지름 > 칸의 0.71배) 꽉 찬 면 → 파란 외곽선과 이어짐
        float radius = htCell * 0.78 * pow(1.0 - t, 1.25);
        float dotA = 1.0 - smoothstep(radius - 0.7, radius + 0.7, distance(p, center));
        dotA *= step(0.6, radius);

        // 바깥은 투명 → CSS 배경(격자·타이틀)이 비침 (premultiplied alpha)
        vec3 outCol = col * alpha + htCol * dotA * (1.0 - alpha);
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
    const barW = (coreSize / faceDim) * 0.9;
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
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    // 화면이 세로로 좁을수록 멀리서 봄
    const fit = Math.max(1, 1.25 / camera.aspect);
    // 값이 작을수록 큐브가 커짐 (위아래가 살짝 잘리는 정도)
    camera.position.set(0, 0, 36 * fit);
    camera.lookAt(0, 0, 0);
    makeTargets();
    if (caText && caLeft && caRight) {
      const d = parseFloat(getComputedStyle(caText).fontSize) * CA_SHIFT;
      caLeft.setAttribute("dx", (-d).toFixed(2));
      caRight.setAttribute("dx", d.toFixed(2));
    }
  }

  // ---------- 인터랙션 (포인터 방향으로 살짝 기울기) ----------
  const tilt = { x: 0, y: 0, tx: 0, ty: 0 };
  window.addEventListener("pointermove", (e) => {
    // 마우스 위치에 따른 회전량 (rad) — 숫자를 키우면 더 많이 돎
    tilt.tx = (e.clientY / window.innerHeight - 0.5) * 1.6;
    tilt.ty = (e.clientX / window.innerWidth - 0.5) * 2.8;
  });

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
    const ease = 1 - Math.pow(0.96, dt * 60); // 프레임 수와 무관한 부드러운 추적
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

  btnEnter.addEventListener("click", (e) => {
    e.stopPropagation();
    hideHome();
  });

  // 홈 아무 곳이나 클릭 → 5×5 ↔ 10×10 전환
  home.addEventListener("click", () => {
    gridStepIdx = (gridStepIdx + 1) % GRID_STEPS_HOME.length;
    rebuild();
  });
  if (btnHome) btnHome.addEventListener("click", showHome);
  window.addEventListener("go-home", showHome); // picker의 BACK 버튼

  window.addEventListener("resize", layout);

  // sketch.js가 사진을 1:1로 자른 뒤 알려줌
  window.addEventListener("source-ready", (e) => {
    sourceCanvas = e.detail.canvas;
    rebuild();
  });

  layout();
  document.body.classList.add("on-home");
  requestAnimationFrame(frame);
})();
