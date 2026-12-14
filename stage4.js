/**
 * STAGE 04 — 3D 위에 떠 있는 정보
 *
 *  왼쪽 위: 5*5 · 10*10 · 25*25 · 40*40 (클릭하면 그 격자로 전환, 지금 격자는 연한 회색)
 *  그 아래 큰 글자: Grid 모드면 선택 칸 좌표 P(x, y), RGB Space 모드면 RGB(r, g, b)
 *                   (클릭하면 두 모드 전환)
 *  오른쪽 아래: 아주 큰 N*N — 3D 막대 뒤에 깔려 가려짐
 *  HOME: 첫 화면으로 / Esc: 이전 화면(칸 선택)으로
 *  그 아래: 슬라이더 (Extrusion · Core · Angle · Bar)
 *
 *  sketch.js의 전역(anchorTile, tilesData, GRID_STEPS, gridStepIndex, metricMode,
 *  computeAverageTiles, build3DBars, resetAll …)을 사용합니다.
 */
(() => {
  const el = (id) => document.getElementById(id);
  const tabs = [...document.querySelectorAll("#s4Tabs button")];
  const head = el("s4Head");
  const bigN = el("s4BigN");

  // 슬라이더 묶음(#controls3d)을 BACK 아래로 옮김
  el("s4Sliders").appendChild(el("controls3d"));

  const curN = () => GRID_STEPS[gridStepIndex];
  const isRgb = () => typeof metricMode !== "undefined" && metricMode === "rgb";

  // 기준 칸을 다른 격자 크기로 옮길 때: 칸의 중심 위치가 같은 칸
  function mapCell(row, col, fromN, toN) {
    return {
      row: Math.min(toN - 1, Math.floor(((row + 0.5) / fromN) * toN)),
      col: Math.min(toN - 1, Math.floor(((col + 0.5) / fromN) * toN)),
    };
  }

  function refresh() {
    if (!anchorTile) return;
    const n = curN();
    const t = anchorTile;
    head.textContent = isRgb() ? `RGB(${t.r}, ${t.g}, ${t.b})` : `P(${t.col + 1}, ${t.row + 1})`;
    bigN.textContent = `${n}*${n}`;
    tabs.forEach((b) => b.classList.toggle("is-on", +b.dataset.n === n));
  }

  function switchGrid(n) {
    if (!anchorTile || !is3DMode || n === curN()) return;
    const m = mapCell(anchorTile.row, anchorTile.col, curN(), n);
    gridStepIndex = GRID_STEPS.indexOf(n);
    computeAverageTiles(n);
    anchorTile = tilesData.find((t) => t.row === m.row && t.col === m.col) || tilesData[0];
    updateStageLabel();
    build3DBars(); // → "bars-built" 이벤트로 갱신
  }

  tabs.forEach((b) =>
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      switchGrid(+b.dataset.n);
    }),
  );

  head.addEventListener("click", (e) => {
    e.stopPropagation();
    el(isRgb() ? "btnModeGrid" : "btnModeRgb").click(); // sketch.js가 배치를 다시 계산
    refresh();
    if (cardMesh) showCard(cardMesh);
  });

  // HOME: 첫 화면으로 (칸 선택 화면도 처음 상태로 되돌려 둠)
  el("s4Back").addEventListener("click", (e) => {
    e.stopPropagation();
    resetAll();
    window.dispatchEvent(new Event("go-home"));
  });

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && is3DMode) resetAll();
  });

  // ---------- 클릭한 막대 정보 카드 (막대 끝을 따라다님) ----------
  const card = el("s4Card");
  const HEX = (t) =>
    "#" + [t.r, t.g, t.b].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();
  let cardMesh = null;
  const tip = new THREE.Vector3();

  function showCard(mesh) {
    const t = mesh.userData.tile;
    const m = mesh.userData.metrics || {};
    if (!t) return;
    cardMesh = mesh;
    el("s4CardSwatch").style.background = `rgb(${t.r}, ${t.g}, ${t.b})`;
    el("s4CardP").textContent = `P(${t.col + 1}, ${t.row + 1})`;
    el("s4CardRgb").textContent = `RGB(${t.r}, ${t.g}, ${t.b})`;
    el("s4CardHex").textContent = HEX(t);
    el("s4CardD").textContent = `d = ${(m.gridDist ?? 0).toFixed(2)}`;
    el("s4CardC").textContent = `ΔRGB = ${(m.colorDist ?? 0).toFixed(1)}`;
    el("s4CardL").textContent = `L = ${(m.length ?? 0).toFixed(2)}`;
    card.classList.add("is-on");
    placeCard();
  }

  function hideCard() {
    cardMesh = null;
    card.classList.remove("is-on");
  }

  // 막대의 바깥쪽 끝을 화면 좌표로 바꿔 카드 위치 지정
  function placeCard() {
    if (!cardMesh || !camera) return;
    tip.set(0, 0.5, 0); // 막대 길이 방향(로컬 y)의 끝
    cardMesh.localToWorld(tip);
    tip.project(camera);
    const r = el("stage3d").getBoundingClientRect();
    const x = r.left + ((tip.x + 1) / 2) * r.width;
    const y = r.top + ((1 - tip.y) / 2) * r.height;
    const w = card.offsetWidth;
    const h = card.offsetHeight;
    // 화면 밖으로 나가지 않게
    const cx = Math.min(window.innerWidth - w - 12, Math.max(12, x + 14));
    const cy = Math.min(window.innerHeight - h - 12, Math.max(12, y - h - 14));
    card.style.transform = `translate(${cx}px, ${cy}px)`;
  }

  (function follow() {
    requestAnimationFrame(follow);
    if (cardMesh && is3DMode) placeCard();
  })();

  window.addEventListener("bar-select", (e) => showCard(e.detail));
  window.addEventListener("bar-deselect", hideCard);
  window.addEventListener("stage-reset", hideCard);

  window.addEventListener("bars-built", () => {
    hideCard();
    refresh();
  });
})();
