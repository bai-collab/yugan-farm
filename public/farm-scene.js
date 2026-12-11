// 語感農場：Three.js 場景（全部程式生成，不用外部模型或貼圖）
// 左排 1、2、3（由上到下）、右排 4、5、6。
// 這個檔案靜態 import 'three'（importmap 指到 CDN）；CDN 失敗時 app.js 的動態 import 會失敗並改走文字模式。
import * as THREE from 'three';
import { CROPS } from '../shared/action-definitions.mjs';

const PLOT_W = 3.4; // 田的寬（x）
const PLOT_D = 2.5; // 田的深（z）
const COL_X = { left: -2.5, right: 2.5 };
const ROW_Z = [-3.1, 0, 3.1]; // 上、中、下（遠到近）

const COLORS = {
  grass: 0x8fcf6a,
  soilDry: 0xc9a273,
  soilTilled: 0x8a5a36,
  soilWet: 0x5b3a22,
  ridge: 0x6f4527,
  ridgeWet: 0x43291a,
  seed: 0x3b2614,
  leaf: 0x4caf50,
  leafDark: 0x2e8b3a,
  radishRoot: 0xf4f1f1,
  radishTop: 0xe0457b,
  cabbage: 0x9be37a,
  cabbageDark: 0x6dc25a,
  corn: 0xf7d430,
  fence: 0xd9b37a,
  skyDay: 0xbfe6ff,
  skyNight: 0x0d1a33,
};

function plotCenter(id) {
  const col = id <= 3 ? COL_X.left : COL_X.right;
  const row = ROW_Z[(id - 1) % 3];
  return { x: col, z: row };
}

// 編號牌：白底圓牌＋大數字（Canvas 畫成貼圖，這是程式生成，不是外部貼圖）
function makeBadge(text) {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2 - 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 14;
  ctx.strokeStyle = '#2f7d32';
  ctx.stroke();
  ctx.fillStyle = '#1b4d1f';
  ctx.font = 'bold 170px "Microsoft JhengHei", "PingFang TC", "Noto Sans TC", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, size / 2, size / 2 + 8);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true }));
  sprite.renderOrder = 10;
  return sprite;
}

// 區域字牌：「左邊」「右邊」
function makeTag(text) {
  const w = 384;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  const r = 40;
  ctx.beginPath();
  ctx.moveTo(r, 0);
  ctx.arcTo(w, 0, w, h, r);
  ctx.arcTo(w, h, 0, h, r);
  ctx.arcTo(0, h, 0, 0, r);
  ctx.arcTo(0, 0, w, 0, r);
  ctx.fill();
  ctx.fillStyle = '#2f5d34';
  ctx.font = 'bold 84px "Microsoft JhengHei", "PingFang TC", "Noto Sans TC", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2 + 4);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true }));
  sprite.renderOrder = 9;
  return sprite;
}

const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0, ...extra });

export function createFarmScene(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(COLORS.skyDay);

  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
  camera.position.set(0, 13.4, 10.0);
  camera.lookAt(0, 0, 0.6);

  const ambient = new THREE.AmbientLight(0xffffff, 0.75);
  const sun = new THREE.DirectionalLight(0xfff4d6, 1.9);
  sun.position.set(-6, 12, 8);
  scene.add(ambient, sun);

  // 草地與圍欄
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 30), mat(COLORS.grass));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.01;
  scene.add(ground);

  const fenceGroup = new THREE.Group();
  const postGeo = new THREE.BoxGeometry(0.18, 0.7, 0.18);
  const railGeoX = new THREE.BoxGeometry(9.8, 0.1, 0.1);
  const railGeoZ = new THREE.BoxGeometry(0.1, 0.1, 9.6);
  const fenceMat = mat(COLORS.fence);
  const fx = 4.9;
  const fz = 4.8;
  for (const [x, z] of [[-fx, -fz], [fx, -fz], [-fx, fz], [fx, fz], [0, -fz]]) {
    const post = new THREE.Mesh(postGeo, fenceMat);
    post.position.set(x, 0.35, z);
    fenceGroup.add(post);
  }
  for (const z of [-fz, fz]) {
    for (const y of [0.3, 0.55]) {
      const rail = new THREE.Mesh(railGeoX, fenceMat);
      rail.position.set(0, y, z);
      fenceGroup.add(rail);
    }
  }
  for (const x of [-fx, fx]) {
    for (const y of [0.3, 0.55]) {
      const rail = new THREE.Mesh(railGeoZ, fenceMat);
      rail.position.set(x, y, 0);
      fenceGroup.add(rail);
    }
  }
  scene.add(fenceGroup);

  // 共用幾何與材質
  const bedGeo = new THREE.BoxGeometry(PLOT_W, 0.3, PLOT_D);
  const ridgeGeo = new THREE.BoxGeometry(PLOT_W - 0.3, 0.16, 0.34);
  const seedGeo = new THREE.SphereGeometry(0.07, 8, 6);
  const sproutStemGeo = new THREE.CylinderGeometry(0.04, 0.05, 1, 6);
  const leafGeo = new THREE.SphereGeometry(0.16, 8, 6);
  const seedMat = mat(COLORS.seed);
  const leafMat = mat(COLORS.leaf);
  const leafDarkMat = mat(COLORS.leafDark);

  const plotViews = new Map(); // id → { group, bed, ridges, crops, signature, ridgeMat }

  function addTag(text, x, z) {
    const tag = makeTag(text);
    tag.position.set(x, 0.4, z);
    tag.scale.set(2.4, 0.8, 1);
    scene.add(tag);
  }
  addTag('左邊', COL_X.left, -5.5);
  addTag('右邊', COL_X.right, -5.5);

  for (let id = 1; id <= 6; id += 1) {
    const { x, z } = plotCenter(id);
    const group = new THREE.Group();
    group.position.set(x, 0, z);

    const bedMat = mat(COLORS.soilDry);
    const bed = new THREE.Mesh(bedGeo, bedMat);
    bed.position.y = 0.15;
    group.add(bed);

    // 田壟（翻土後出現）
    const ridgeMat = mat(COLORS.ridge);
    const ridges = new THREE.Group();
    for (let i = 0; i < 4; i += 1) {
      const ridge = new THREE.Mesh(ridgeGeo, ridgeMat);
      ridge.position.set(0, 0.36, -PLOT_D / 2 + 0.38 + i * 0.58);
      ridges.add(ridge);
    }
    ridges.visible = false;
    group.add(ridges);

    const crops = new THREE.Group();
    group.add(crops);

    // 編號牌：貼在田前緣上方，大字
    const badge = makeBadge(String(id));
    badge.position.set(-PLOT_W / 2 + 0.45, 1.05, PLOT_D / 2 + 0.05);
    badge.scale.set(1.15, 1.15, 1);
    group.add(badge);

    scene.add(group);
    plotViews.set(id, { group, bed, bedMat, ridges, ridgeMat, crops, signature: '' });
  }

  // ---- 作物造型 ----
  function plotSlots() {
    // 一格田放 4 株，排在田壟上
    const slots = [];
    for (let i = 0; i < 4; i += 1) {
      slots.push({ x: -PLOT_W / 2 + 0.55 + i * ((PLOT_W - 1.1) / 3), z: -PLOT_D / 2 + 0.38 + (i % 2 === 0 ? 0.58 : 1.16) });
    }
    return slots;
  }

  function buildSeeds(crops) {
    for (const s of plotSlots()) {
      for (let k = 0; k < 3; k += 1) {
        const seed = new THREE.Mesh(seedGeo, seedMat);
        seed.position.set(s.x + (k - 1) * 0.16, 0.46, s.z + ((k * 7) % 3 - 1) * 0.08);
        crops.add(seed);
      }
    }
  }

  function buildSprout(crops, progress) {
    // progress 0～1：依天數長高
    const h = 0.25 + 0.6 * progress;
    for (const s of plotSlots()) {
      const stem = new THREE.Mesh(sproutStemGeo, leafMat);
      stem.scale.set(1, h, 1);
      stem.position.set(s.x, 0.44 + h / 2, s.z);
      crops.add(stem);
      for (const dx of [-1, 1]) {
        const leaf = new THREE.Mesh(leafGeo, leafDarkMat);
        const ls = 0.7 + 0.8 * progress;
        leaf.scale.set(ls, 0.4 * ls, ls * 0.7);
        leaf.position.set(s.x + dx * 0.14 * ls, 0.44 + h, s.z);
        crops.add(leaf);
      }
    }
  }

  const radishRootGeo = new THREE.ConeGeometry(0.2, 0.55, 12);
  const radishCapGeo = new THREE.SphereGeometry(0.21, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  const cabbageGeo = new THREE.SphereGeometry(0.36, 14, 10);
  const cabbageLeafGeo = new THREE.SphereGeometry(0.4, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  const cornStalkGeo = new THREE.CylinderGeometry(0.06, 0.08, 1.05, 8);
  const cornCobGeo = new THREE.CylinderGeometry(0.11, 0.09, 0.52, 10);
  const cornLeafGeo = new THREE.BoxGeometry(0.5, 0.04, 0.14);

  function buildRipe(crops, cropId) {
    for (const s of plotSlots()) {
      const g = new THREE.Group();
      g.position.set(s.x, 0.44, s.z);
      if (cropId === 'radish') {
        const root = new THREE.Mesh(radishRootGeo, mat(COLORS.radishRoot));
        root.rotation.x = Math.PI; // 尖端朝下，露出一半
        root.position.y = 0.05;
        const cap = new THREE.Mesh(radishCapGeo, mat(COLORS.radishTop));
        cap.position.y = 0.32;
        g.add(root, cap);
        for (let k = 0; k < 3; k += 1) {
          const leaf = new THREE.Mesh(leafGeo, leafMat);
          leaf.scale.set(0.9, 1.8, 0.4);
          leaf.position.set((k - 1) * 0.1, 0.62, 0);
          leaf.rotation.z = (k - 1) * -0.5;
          g.add(leaf);
        }
      } else if (cropId === 'cabbage') {
        const head = new THREE.Mesh(cabbageGeo, mat(COLORS.cabbage));
        head.scale.y = 0.85;
        head.position.y = 0.3;
        const outer = new THREE.Mesh(cabbageLeafGeo, mat(COLORS.cabbageDark));
        outer.position.y = 0.12;
        outer.scale.set(1.1, 0.7, 1.1);
        g.add(outer, head);
      } else {
        const stalk = new THREE.Mesh(cornStalkGeo, leafMat);
        stalk.position.y = 0.52;
        g.add(stalk);
        const cob = new THREE.Mesh(cornCobGeo, mat(COLORS.corn));
        cob.position.set(0.14, 0.66, 0);
        cob.rotation.z = -0.25;
        g.add(cob);
        for (const [y, side] of [[0.4, 1], [0.7, -1], [0.92, 1]]) {
          const leaf = new THREE.Mesh(cornLeafGeo, leafDarkMat);
          leaf.position.set(side * 0.3, y, 0);
          leaf.rotation.z = side * 0.5;
          g.add(leaf);
        }
      }
      crops.add(g);
    }
  }

  function clearGroup(group) {
    while (group.children.length > 0) group.remove(group.children[0]);
  }

  // ---- 依遊戲狀態更新 ----
  function update(state) {
    for (const plot of state.plots) {
      const view = plotViews.get(plot.id);
      if (!view) continue;
      const days = plot.crop ? plot.grown : 0;
      const signature = `${plot.status}|${plot.crop}|${days}`;
      if (signature === view.signature) continue;
      view.signature = signature;
      clearGroup(view.crops);

      const wet = plot.status === 'growing' || plot.status === 'ripe';
      view.bedMat.color.setHex(plot.status === 'empty' ? COLORS.soilDry : wet ? COLORS.soilWet : COLORS.soilTilled);
      view.ridgeMat.color.setHex(wet ? COLORS.ridgeWet : COLORS.ridge);
      view.ridges.visible = plot.status !== 'empty';

      if (plot.status === 'planted') buildSeeds(view.crops);
      else if (plot.status === 'growing') {
        const need = CROPS[plot.crop].days;
        buildSprout(view.crops, Math.min(1, plot.grown / Math.max(1, need)));
      } else if (plot.status === 'ripe') buildRipe(view.crops, plot.crop);
    }
  }

  // ---- 睡覺：短暫天黑再天亮 ----
  let sleepStart = null;
  const SLEEP_MS = 1700;
  const skyDay = new THREE.Color(COLORS.skyDay);
  const skyNight = new THREE.Color(COLORS.skyNight);

  function playSleep() {
    sleepStart = performance.now();
  }

  function applyDarkness(k) {
    // k：0 白天、1 深夜
    scene.background.copy(skyDay).lerp(skyNight, k);
    ambient.intensity = 0.75 - 0.5 * k;
    sun.intensity = 1.9 - 1.6 * k;
    sun.color.setHex(k > 0.5 ? 0x7f9bff : 0xfff4d6);
  }

  // ---- 尺寸與繪製 ----
  function resize() {
    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // 視野隨比例調整，讓 9.8×9.6 的場地在窄版也完整入鏡
    camera.fov = camera.aspect < 1.3 ? 46 : 34;
    camera.updateProjectionMatrix();
    render();
  }

  function render() {
    renderer.render(scene, camera);
  }

  let rafId = 0;
  function tick(now) {
    rafId = requestAnimationFrame(tick);
    if (sleepStart !== null) {
      const t = (now - sleepStart) / SLEEP_MS;
      if (t >= 1) {
        sleepStart = null;
        applyDarkness(0);
      } else {
        applyDarkness(Math.sin(t * Math.PI)); // 0 → 1 → 0
      }
    }
    render();
  }

  const canvas = renderer.domElement;
  canvas.setAttribute('aria-label', '農田的 3D 畫面');
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.display = 'block';
  container.appendChild(canvas);
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();
  rafId = requestAnimationFrame(tick);

  return {
    update,
    playSleep,
    resize,
    dispose() {
      cancelAnimationFrame(rafId);
      observer.disconnect();
      renderer.dispose();
      canvas.remove();
    },
  };
}
