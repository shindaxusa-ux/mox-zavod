// Отрисовка мира в 3D (three.js + модели Kenney, CC0).
// Камера, клетка под курсором, зум, выбор, призрак постройки, частицы, значки для интерфейса.
// Симуляция про 3D ничего не знает.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as skClone } from 'three/addons/utils/SkeletonUtils.js';
import { DIRS, BAL, POWER } from './data.js';
import { ENG } from './engineer.js';
import { sizeOf, needsPower } from './sim.js';

const FILES = {
  belt: 'conveyor-stripe', drill: 'piston-round', furnace: 'machine-connection-pipe',
  inserter: 'robot-arm-a', chest: 'box-large', hopper: 'hopper-high-square',
  arrow: 'arrow-basic', beltCorner: 'conveyor-stripe-corner',
  door: 'door-wide-closed', boxWide: 'box-wide', boxSmall: 'box-small',
};
// как выглядит руда на земле: подложка-камень и вкрапления цвета металла
const ORE = {
  iron_ore:   { base: '#7b746a', nug: '#6f88aa', metal: 0.45, ground: '#6c7a8c' },
  copper_ore: { base: '#5f8a7c', nug: '#e0783a', metal: 0.35, ground: '#c27a45' },
  coal:       { base: '#3b3a40', nug: '#1c1c21', metal: 0.1, ground: '#2f2f36' },
  stone:      { base: '#c9bda6', nug: '#b0a38b', metal: 0, ground: '#bfb39a' },
};
// предметы на лентах, в руке манипулятора и на значках
const ITEM_LOOK = {
  iron_ore: ['rock', '#6f88aa', 0.4], copper_ore: ['rock', '#e0783a', 0.3], coal: ['rock', '#26262c', 0.1], stone: ['rock', '#c2b59c', 0],
  iron: ['plate', '#aab9cc', 0.35], copper: ['plate', '#e8874a', 0.4], gear: ['gear', '#8e9aab', 0.4], wood: ['log', '#9a6a3c', 0],
};
const SAND = '#e8d6ab';
const TILT = 56 * Math.PI / 180, FOV = 30;
const BELT_Y = 0.43;
const ARM_S = 0.42; // масштаб роборуки
const DRILL_S = 1.55, FURN_S = 1.25; // бур и печь — 2×2 клетки
const ARROW_FIX = Math.PI / 2; // модель стрелки Kenney смотрит вдоль −X; разворот, чтобы смотрела вперёд (+Z)

const ease = t => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
function h2(x, y, s = 0) { let h = (x * 73856093) ^ (y * 19349663) ^ (s * 83492791); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967295; }
const dirAng = d => Math.atan2(DIRS[d][0], DIRS[d][1]); // поворот вокруг Y, чтобы +Z смотрел по направлению d

// Дуга поворота ленты в клетке (центр клетки — 0,0). a — куда ехал предмет на входе, b — куда уедет.
// Центр дуги в углу клетки; t от 0 (вход, середина входной стороны) до 1 (выход).
// Возвращает центр дуги и единичный радиус-вектор к точке t: точка на ленте = центр + радиус · 0.5.
function curveFrame(a, b, t) {
  const [ax, az] = DIRS[a], [bx, bz] = DIRS[b];
  const c = Math.cos(t * Math.PI / 2), s = Math.sin(t * Math.PI / 2);
  return [(bx - ax) * 0.5, (bz - az) * 0.5, -bx * c + ax * s, -bz * c + az * s];
}
export function curvePoint(a, b, t) { const [cx, cz, rx, rz] = curveFrame(a, b, t); return [cx + rx * 0.5, cz + rz * 0.5]; }
// модель поворота Kenney: центр дуги в углу (-0.5, +0.5); ищем разворот, который ставит его в нужный угол
function cornerRot(a, b) {
  const tx = (DIRS[b][0] - DIRS[a][0]) * 0.5, tz = (DIRS[b][1] - DIRS[a][1]) * 0.5;
  for (let k = 0; k < 4; k++) {
    const th = k * Math.PI / 2, x = -0.5 * Math.cos(th) + 0.5 * Math.sin(th), z = 0.5 * Math.sin(th) + 0.5 * Math.cos(th);
    if (Math.abs(x - tx) < 1e-6 && Math.abs(z - tz) < 1e-6) return th;
  }
  return 0;
}

// glTF-JSON с буфером в base64 → двоичный GLB (заголовок, кусок JSON, кусок BIN), без fetch по data:
function toGlb(json) {
  let bin = new Uint8Array(0);
  const b0 = json.buffers?.[0];
  if (b0?.uri?.startsWith('data:')) {
    const s = atob(b0.uri.slice(b0.uri.indexOf(',') + 1));
    bin = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) bin[i] = s.charCodeAt(i);
    delete b0.uri;
  }
  const pad4 = n => (n + 3) & ~3;
  let js = new TextEncoder().encode(JSON.stringify(json));
  const jl = pad4(js.length), bl = pad4(bin.length);
  const total = 12 + 8 + jl + (bin.length ? 8 + bl : 0);
  const out = new Uint8Array(total), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, jl, true); dv.setUint32(16, 0x4e4f534a, true);
  out.fill(0x20, 20, 20 + jl); out.set(js, 20);
  if (bin.length) {
    const o = 20 + jl;
    dv.setUint32(o, bl, true); dv.setUint32(o + 4, 0x004e4942, true);
    out.set(bin, o + 8);
  }
  return out.buffer;
}

function shadows(o, cast = true) { o.traverse(m => { if (m.isMesh) { m.castShadow = cast && !m.userData.noShadow; m.receiveShadow = !m.userData.noShadow; } }); return o; }
const lam = (color, o = {}) => new THREE.MeshLambertMaterial({ color, ...o });

// шестерня: плоский зубчатый диск
function gearGeo(r = 0.12, teeth = 8, depth = 0.05) {
  const s = new THREE.Shape();
  for (let i = 0; i < teeth * 2; i++) {
    const a0 = i / (teeth * 2) * Math.PI * 2, a1 = (i + 1) / (teeth * 2) * Math.PI * 2, rr = i % 2 ? r * 0.78 : r;
    if (i === 0) s.moveTo(Math.cos(a0) * rr, Math.sin(a0) * rr); else s.lineTo(Math.cos(a0) * rr, Math.sin(a0) * rr);
    s.lineTo(Math.cos(a1) * rr, Math.sin(a1) * rr);
  }
  const hole = new THREE.Path(); hole.absarc(0, 0, r * 0.3, 0, Math.PI * 2, true); s.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false });
  g.rotateX(-Math.PI / 2); g.translate(0, 0, 0);
  return g;
}

export class Renderer3D {
  constructor(canvas, world) {
    this.cv = canvas; this.world = world;
    this.cam = { x: world.hub.x + 1.5, y: world.hub.y + 2.5, z: 56 };
    this.W = 1; this.H = 1;
    this.ghost = null; this.sel = null; this.showGrid = false; this.pulse = 0;
    this.eng = null; this.tasks = null; this.game = null;
    this.reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.objs = new Map();     // id сущности → {root, parts}
    this.parts = [];           // частицы
    this.t = 0;
  }

  // ---------- загрузка ----------
  async load(base = 'assets/') {
    const L = new GLTFLoader();
    // Геометрия в файле лежит строкой base64. Загрузчик three.js сам скачал бы её через fetch('data:…'),
    // а просмотрщик Claude такие запросы запрещает. Поэтому раскодируем сами и собираем GLB в памяти.
    const get = async f => {
      const url = base + f + '.gltf.json', dir = url.slice(0, url.lastIndexOf('/') + 1);
      const r = await fetch(url);
      if (!r.ok) throw new Error(url + ': ' + r.status);
      return L.parseAsync(toGlb(await r.json()), dir);
    };
    const keys = Object.keys(FILES);
    const res = await Promise.all([...keys.map(k => get('models/' + FILES[k])), get('chars/character-worker')]);
    this.tpl = {};
    keys.forEach((k, i) => { this.tpl[k] = res[i].scene; });
    this.charGltf = res[keys.length];
    this.setup();
  }

  setup() {
    const R = this.r = new THREE.WebGLRenderer({ canvas: this.cv, antialias: true, powerPreference: 'high-performance' });
    R.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    R.outputColorSpace = THREE.SRGBColorSpace;
    R.shadowMap.enabled = true; R.shadowMap.type = THREE.PCFSoftShadowMap;
    const S = this.scene = new THREE.Scene();
    S.background = new THREE.Color('#d9c696');
    S.fog = new THREE.Fog('#d9c696', 40, 80);
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.5, 200);

    S.add(new THREE.HemisphereLight('#f4f6ff', '#7a6a58', 1.25));
    const sun = this.sun = new THREE.DirectionalLight('#fff4e6', 3.0);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, near: 1, far: 60 });
    sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.02;
    S.add(sun, sun.target);

    this.orangeMat = new THREE.MeshStandardMaterial({ color: '#ff9a3c', roughness: 0.6 });
    this.buildChevrons();
    this.buildGround();
    this.buildTrees();
    this.buildItems();
    this.buildFx();
    this.buildChar();
    this.buildMarker();
  }

  // ---------- шевроны лент: одна текстура на все ленты, бежит со скоростью ленты ----------
  buildChevrons() {
    const c = document.createElement('canvas'); c.width = 64; c.height = 64;
    const g = c.getContext('2d');
    g.strokeStyle = 'rgba(255,214,150,.75)'; g.lineWidth = 7; g.lineCap = 'round'; g.lineJoin = 'round';
    // острие вниз по холсту — после укладки на ленту это направление движения
    g.beginPath(); g.moveTo(16, 22); g.lineTo(32, 40); g.lineTo(48, 22); g.stroke();
    const t = this.chevTex = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping;
    this.chevGeo = new THREE.PlaneGeometry(0.5, 1);
    this.chevMat = new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false });
    this.chevMatCurve = new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    this.curveCache = {};
  }

  // полоса шевронов по дуге поворота: от входа (a — куда ехал предмет) к выходу (b)
  curveGeo(a, b) {
    const key = a + ',' + b;
    if (this.curveCache[key]) return this.curveCache[key];
    const N = 12, pos = [], uv = [], idx = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N, [cx, cz, rx, rz] = curveFrame(a, b, t);
      for (const [r, u] of [[0.25, 0], [0.75, 1]]) { pos.push(cx + rx * r, 0, cz + rz * r); uv.push(u, 1 - t); }
      if (i < N) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    return (this.curveCache[key] = g);
  }

  // ---------- земля, руда, сетка ----------
  buildGround() {
    const w = this.world, P = 16;
    const c = document.createElement('canvas'); c.width = w.w * P; c.height = w.h * P;
    const g = c.getContext('2d');
    g.fillStyle = SAND; g.fillRect(0, 0, c.width, c.height);
    for (let i = 0; i < w.w * w.h * 3; i++) {
      const x = Math.random() * c.width, y = Math.random() * c.height;
      g.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,240,.18)' : 'rgba(150,110,60,.10)';
      g.beginPath(); g.arc(x, y, 1 + Math.random() * 3, 0, 7); g.fill();
    }
    // пятна руды: сплошной слой с размытым краем; под лесом земля чуть зеленее
    const tint = { ...Object.fromEntries(Object.entries(ORE).map(([k, v]) => [k, v.ground])), tree: '#8fae5c' };
    for (const r in tint) {
      const L = document.createElement('canvas'); L.width = c.width; L.height = c.height;
      const lg = L.getContext('2d');
      lg.filter = `blur(${P * (r === 'tree' ? 0.9 : 0.35)}px)`; lg.fillStyle = tint[r];
      for (let y = 0; y < w.h; y++) for (let x = 0; x < w.w; x++) if (w.resAt(x, y) === r) lg.fillRect(x * P - 3, y * P - 3, P + 6, P + 6);
      g.globalAlpha = r === 'tree' ? 0.35 : 0.42; g.drawImage(L, 0, 0); g.globalAlpha = 1;
    }
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(w.w, w.h), new THREE.MeshLambertMaterial({ map: tex }));
    ground.rotation.x = -Math.PI / 2; ground.position.set(w.w / 2, 0, w.h / 2); ground.receiveShadow = true;
    const outer = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshLambertMaterial({ color: '#d9c696' }));
    outer.rotation.x = -Math.PI / 2; outer.position.set(w.w / 2, -0.02, w.h / 2); outer.receiveShadow = true;
    this.scene.add(ground, outer);

    // залежь: в клетке крупный камень-подложка и 4 вкрапления цвета металла; камень — просто валуны
    const baseGeo = new THREE.DodecahedronGeometry(0.2, 0), nugGeo = new THREE.OctahedronGeometry(0.075, 0);
    const per = {};
    for (let y = 0; y < w.h; y++) for (let x = 0; x < w.w; x++) { const r = w.resAt(x, y); if (ORE[r]) (per[r] ||= []).push([x, y]); }
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), s = new THREE.Vector3();
    const col = new THREE.Color();
    for (const r in per) {
      const cells = per[r], o = ORE[r], stone = r === 'stone';
      const bases = new THREE.InstancedMesh(baseGeo, lam('#ffffff', { flatShading: true }), cells.length * (stone ? 2 : 1));
      const nugs = stone ? null : new THREE.InstancedMesh(nugGeo, new THREE.MeshStandardMaterial({ flatShading: true, metalness: o.metal, roughness: r === 'coal' ? 0.3 : 0.5 }), cells.length * 4);
      let bi = 0, ni = 0;
      for (const [x, y] of cells) {
        for (let k = 0; k < (stone ? 2 : 1); k++) {
          const a = h2(x, y, k + 11), b = h2(y, x, k + 13), sc = (stone ? 0.9 : 0.75) + h2(x, y, k + 5) * 0.6;
          v.set(x + 0.3 + a * 0.4, 0.05 * sc, y + 0.3 + b * 0.4);
          e.set(a * 6, b * 6, 0); q.setFromEuler(e); s.set(sc, sc * 0.6, sc);
          bases.setMatrixAt(bi, m4.compose(v, q, s));
          bases.setColorAt(bi, col.set(o.base).offsetHSL(0, 0, (h2(x, y, k) - 0.5) * 0.08)); bi++;
        }
        if (!nugs) continue;
        for (let k = 0; k < 4; k++) {
          const a = h2(x, y, k + 1), b = h2(y, x, k + 3), sc = 0.7 + h2(x, y, k + 9) * 0.7;
          v.set(x + 0.12 + a * 0.76, 0.05 + 0.04 * sc, y + 0.12 + b * 0.76);
          e.set(a * 5, b * 5, a * b * 5); q.setFromEuler(e); s.set(sc, sc, sc);
          nugs.setMatrixAt(ni, m4.compose(v, q, s));
          nugs.setColorAt(ni, col.set(o.nug).offsetHSL(0, 0, (h2(y, x, k) - 0.5) * 0.12)); ni++;
        }
      }
      for (const m of [bases, nugs]) if (m) { m.castShadow = true; m.receiveShadow = true; this.scene.add(m); }
    }

    // сетка, видна, когда в руке постройка
    const pts = [];
    for (let x = 0; x <= w.w; x++) pts.push(x, 0.01, 0, x, 0.01, w.h);
    for (let y = 0; y <= w.h; y++) pts.push(0, 0.01, y, w.w, 0.01, y);
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.grid = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: '#8a6a40', transparent: true, opacity: 0.22 }));
    this.grid.visible = false;
    this.scene.add(this.grid);
  }

  // ---------- деревья: ствол и две кроны, пересобираются, когда дерево срубили ----------
  buildTrees() {
    const w = this.world, N = w.w * w.h;
    let n = 0; for (let i = 0; i < N; i++) if (w.res[i] === 'tree') n++;
    const cap = n + 8;
    this.trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.07, 0.11, 0.7, 6), lam('#6e4a2c', { flatShading: true }), cap);
    this.crowns = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.42, 0), lam('#ffffff', { flatShading: true }), cap * 2);
    for (const m of [this.trunks, this.crowns]) { m.castShadow = true; m.receiveShadow = true; this.scene.add(m); }
    this.treeVer = -1;
    this.updateTrees();
  }
  updateTrees() {
    const w = this.world;
    if (this.treeVer === w.resVer) return;
    this.treeVer = w.resVer;
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), s = new THREE.Vector3(), col = new THREE.Color();
    const greens = ['#5d9a43', '#4c8a3a', '#6aa84d', '#7bb158'];
    let ti = 0, ci = 0;
    for (let y = 0; y < w.h; y++) for (let x = 0; x < w.w; x++) {
      if (w.resAt(x, y) !== 'tree') continue;
      const a = h2(x, y, 21), b = h2(y, x, 23), sc = 0.85 + h2(x, y, 25) * 0.5;
      const px = x + 0.5 + (a - 0.5) * 0.3, pz = y + 0.5 + (b - 0.5) * 0.3;
      q.identity();
      this.trunks.setMatrixAt(ti++, m4.compose(v.set(px, 0.35 * sc, pz), q, s.set(sc, sc, sc)));
      for (let k = 0; k < 2; k++) {
        e.set(a * 3, b * 3 + k, 0); q.setFromEuler(e);
        const k2 = k ? 0.7 : 1;
        this.crowns.setMatrixAt(ci, m4.compose(v.set(px + (k ? 0.05 : 0), (0.85 + k * 0.42) * sc, pz - (k ? 0.04 : 0)), q, s.set(sc * k2 * 1.15, sc * k2, sc * k2 * 1.15)));
        this.crowns.setColorAt(ci++, col.set(greens[Math.floor(h2(x, y, 27 + k) * 4)]));
      }
    }
    this.trunks.count = ti; this.crowns.count = ci;
    this.trunks.instanceMatrix.needsUpdate = true; this.crowns.instanceMatrix.needsUpdate = true;
    if (this.crowns.instanceColor) this.crowns.instanceColor.needsUpdate = true;
  }

  // ---------- модели построек ----------
  make(type, dir = 0, inDir = dir) {
    const T = this.tpl, root = new THREE.Group(), p = {};
    if (type === 'belt' && inDir !== dir) {
      // поворот: своя модель, развёрнута так, чтобы центр дуги встал в нужный угол клетки
      const m = T.beltCorner.clone(); m.scale.set(1, 0.95, 1); m.rotation.y = cornerRot(inDir, dir); root.add(m); p.body = m;
      const ch = new THREE.Mesh(this.curveGeo(inDir, dir), this.chevMatCurve); ch.position.y = 0.45; ch.renderOrder = 2;
      root.add(ch);
    } else if (type === 'belt') {
      const m = T.belt.clone(); m.scale.set(1, 0.95, 1); root.add(m); p.body = m;
      m.rotation.y = dirAng(dir) + Math.PI / 2;
      // бегущие шевроны сверху: видно, куда и что лента везёт
      const hold = new THREE.Group(); hold.rotation.y = dirAng(dir);
      const ch = new THREE.Mesh(this.chevGeo, this.chevMat); ch.rotation.x = -Math.PI / 2; ch.position.y = 0.385;
      hold.add(ch); root.add(hold);
    } else if (type === 'drill') {
      // бур 2×2: станина на все четыре клетки, молот по центру, лоток и стрелка — над клеткой, куда падает руда
      const base = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.16, 1.9), lam('#5a5570'));
      base.position.y = 0.08; root.add(base);
      for (const [cx, cz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const c = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.24, 0.34), this.orangeMat);
        c.position.set(cx * 0.8, 0.12, cz * 0.8); root.add(c);
      }
      const m = T.drill.clone(); m.scale.setScalar(DRILL_S * 0.85); m.position.y = 0.16; root.add(m);
      p.arm = m.getObjectByName('arm'); p.top = m.getObjectByName('top');
      if (p.top) p.top.traverse(o => { if (o.isMesh) o.material = this.orangeMat; });
      const chute = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.1, 0.5), lam('#57536b'));
      chute.position.set(0.5, 0.5, 1.0); root.add(chute);
      const a = T.arrow.clone(); a.scale.setScalar(0.7); a.rotation.y = ARROW_FIX; a.position.set(0.5, 0.02, 1.35); root.add(a); p.dirObj = a;
      root.rotation.y = dirAng(dir);
    } else if (type === 'furnace') {
      // печь 2×2, проём развёрнут к камере, внутри — огонь
      const m = T.furnace.clone(); m.scale.setScalar(FURN_S); m.rotation.y = -Math.PI / 2; root.add(m);
      const k = FURN_S / 0.62;
      const glow = new THREE.Mesh(new THREE.BoxGeometry(0.5 * k, 0.34 * k, 0.06), new THREE.MeshBasicMaterial({ color: '#ff8a3a' }));
      glow.position.set(0, 0.26 * k, 0.22 * k); root.add(glow); p.glow = glow;
    } else if (type === 'inserter') {
      const m = T.inserter.clone(); m.scale.setScalar(ARM_S); root.add(m);
      for (const n of ['element-a', 'element-b', 'element-d', 'element-f', 'claw-a', 'claw-b']) p[n] = m.getObjectByName(n);
      p.base = m;
    } else if (type === 'chest') {
      const m = T.chest.clone(); m.scale.setScalar(0.72); root.add(m);
    } else if (type === 'pole') {
      // деревянный столб с перекладиной и двумя изоляторами, как малый столб в жанре
      const wood = lam('#8a6a48', { flatShading: true });
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 1.6, 6), wood); post.position.y = 0.8;
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.08, 0.08), wood); bar.position.y = 1.45;
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.1, 6), lam('#6b5a48', { flatShading: true })); foot.position.y = 0.05;
      root.add(post, bar, foot);
      for (const x of [-0.26, 0.26]) {
        const ins = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.12, 6), lam('#e9eef2')); ins.position.set(x, 1.55, 0); root.add(ins);
      }
      p.glow = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), new THREE.MeshBasicMaterial({ color: '#4fc3ff' }));
      p.glow.position.y = 1.66; root.add(p.glow);
    } else if (type === 'hub') {
      this.makeHub(root, p);
    }
    return { root: shadows(root, type !== 'belt'), p, type, dir, inDir };
  }

  // склад 3×3: площадка, ангар с оранжевой двускатной крышей и воротами, ящики у входа
  makeHub(root, p) {
    const T = this.tpl;
    const pad = new THREE.Mesh(new THREE.BoxGeometry(3, 0.12, 3), lam('#6a6488')); pad.position.y = 0.06;
    const trim = new THREE.Mesh(new THREE.BoxGeometry(3.08, 0.08, 3.08), lam('#ff9a3c')); trim.position.y = 0.04;
    root.add(pad, trim);
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.5, 1.25, 1.55), lam('#8f89b8')); body.position.set(0, 0.12 + 0.625, -0.62);
    const band = new THREE.Mesh(new THREE.BoxGeometry(2.54, 0.22, 1.59), lam('#57517a')); band.position.set(0, 0.23, -0.62);
    // двускатная крыша: трёхгранная призма вдоль ангара, ребром вверх
    const rg = new THREE.CylinderGeometry(0.98, 0.98, 2.72, 3, 1); rg.rotateZ(Math.PI / 2); rg.rotateX(-Math.PI / 2);
    // профнастил: полосы поперёк ската
    const rc = document.createElement('canvas'); rc.width = 8; rc.height = 64;
    const rx = rc.getContext('2d'); rx.fillStyle = '#e8823a'; rx.fillRect(0, 0, 8, 64);
    for (let i = 0; i < 64; i += 8) { rx.fillStyle = '#c86a2c'; rx.fillRect(0, i, 8, 2); rx.fillStyle = '#f6a35e'; rx.fillRect(0, i + 3, 8, 1); }
    const rt = new THREE.CanvasTexture(rc); rt.colorSpace = THREE.SRGBColorSpace; rt.wrapS = rt.wrapT = THREE.RepeatWrapping; rt.repeat.set(1, 2);
    const roof = new THREE.Mesh(rg, lam('#ffffff', { flatShading: true, map: rt }));
    roof.scale.set(1, 0.55, 0.98); roof.position.set(0, 1.37 + 0.27, -0.62);
    root.add(body, band, roof);
    const door = T.door.clone(); door.scale.set(1.05, 0.95, 1); door.position.set(0, 0.12, 0.17); root.add(door);
    const c1 = T.boxWide.clone(); c1.scale.setScalar(0.62); c1.position.set(-0.95, 0.12, 0.85); c1.rotation.y = 0.2;
    const c2 = T.chest.clone(); c2.scale.setScalar(0.5); c2.position.set(0.95, 0.12, 0.8);
    const c3 = T.boxSmall.clone(); c3.scale.setScalar(0.45); c3.position.set(0.95, 0.4, 0.8); c3.rotation.y = 0.5;
    root.add(c1, c2, c3);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.06, 8, 48), new THREE.MeshBasicMaterial({ color: '#2fd3c4', transparent: true, opacity: 0 }));
    ring.rotation.x = -Math.PI / 2; ring.position.set(0, 2.6, 0); root.add(ring); p.ring = ring; ring.userData.noShadow = true;
  }

  // ---------- предметы ----------
  itemGeo(shape) {
    if (shape === 'plate') return new THREE.BoxGeometry(0.26, 0.07, 0.18);
    if (shape === 'gear') return gearGeo();
    if (shape === 'log') { const g = new THREE.CylinderGeometry(0.06, 0.06, 0.26, 7); g.rotateZ(Math.PI / 2); return g; }
    return new THREE.DodecahedronGeometry(0.11, 0);
  }
  itemMat(shape, col, metal) {
    return shape === 'plate' || shape === 'gear' ? new THREE.MeshStandardMaterial({ color: col, metalness: metal, roughness: 0.4 }) : new THREE.MeshStandardMaterial({ color: col, flatShading: true, metalness: metal, roughness: 0.6 });
  }
  buildItems() {
    this.itemMesh = {};
    for (const k in ITEM_LOOK) {
      const [shape, col, metal] = ITEM_LOOK[k];
      const m = new THREE.InstancedMesh(this.itemGeo(shape), this.itemMat(shape, col, metal), 3000);
      m.count = 0; m.castShadow = true; m.frustumCulled = false;
      this.scene.add(m); this.itemMesh[k] = m;
    }
  }

  // ---------- значки: снимок 3D-модели в картинку, одним стилем с миром ----------
  makeIcons(size = 96) {
    const R = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    R.setSize(size, size); R.setPixelRatio(1); R.outputColorSpace = THREE.SRGBColorSpace;
    const S = new THREE.Scene();
    S.add(new THREE.HemisphereLight('#ffffff', '#8a7a68', 1.6));
    const L = new THREE.DirectionalLight('#fff4e6', 2.6); L.position.set(-3, 6, 4); S.add(L);
    const cam = new THREE.PerspectiveCamera(26, 1, 0.1, 100);
    const out = {}, box = new THREE.Box3(), c = new THREE.Vector3(), sz = new THREE.Vector3();
    const shot = (obj, key) => {
      S.add(obj);
      box.setFromObject(obj); box.getCenter(c); box.getSize(sz);
      const r = Math.max(sz.x, sz.y, sz.z) * 0.62 + 0.05, d = r / Math.tan(13 * Math.PI / 180);
      cam.position.set(c.x + d * 0.45, c.y + d * 0.62, c.z + d * 0.64); cam.lookAt(c);
      R.render(S, cam);
      out[key] = R.domElement.toDataURL();
      S.remove(obj);
    };
    for (const t of ['belt', 'drill', 'inserter', 'furnace', 'chest', 'pole']) {
      const o = this.make(t, t === 'inserter' ? 2 : 1);
      if (t === 'inserter') this.poseArm(o.p, dirAng(2) + 0.9, 0.8, true);
      shot(o.root, t);
    }
    for (const k in ITEM_LOOK) {
      const [shape, col, metal] = ITEM_LOOK[k], g = new THREE.Group();
      const geo = this.itemGeo(shape), mat = this.itemMat(shape, col, metal);
      // кучка из трёх штук читается лучше одной
      [[0, 0, 0, 1], [0.13, 0, 0.08, 0.85], [-0.1, 0.02, 0.1, 0.8]].forEach(([x, y, z, s], i) => {
        const m = new THREE.Mesh(geo, mat); m.position.set(x, y + (shape === 'plate' ? i * 0.07 : 0), z); m.scale.setScalar(s);
        if (shape === 'plate') m.position.set(0, i * 0.075, 0), m.scale.setScalar(1);
        m.rotation.y = i * 0.6; g.add(m);
      });
      shot(g, k);
    }
    R.dispose(); R.forceContextLoss?.();
    return out;
  }

  // ---------- частицы ----------
  buildFx() {
    const N = 400;
    this.fxMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.08, 0), lam('#ffffff', { flatShading: true }), N);
    this.fxMesh.count = 0; this.fxMesh.frustumCulled = false;
    this.fxMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3);
    this.scene.add(this.fxMesh);
    // выделение и наведение
    const ring = (r, col, op = 0.9) => { const m = new THREE.Mesh(new THREE.RingGeometry(r * 0.86, r, 4, 1, Math.PI / 4), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: op, depthWrite: false })); m.rotation.x = -Math.PI / 2; return m; };
    this.selMesh = ring(0.78, '#ffffff'); this.selMesh.visible = false; this.scene.add(this.selMesh);
    this.hovMesh = ring(0.74, '#ffffff', 0.45); this.hovMesh.visible = false; this.scene.add(this.hovMesh);
    // пузырь «нужен уголь»
    this.needTex = this.coalBubble();
    this.powTex = this.boltBubble();
    this.needPool = [];
    // электросеть: провода и синие зоны тока; пересобираются, когда меняется сеть
    this.wireObj = null; this.areaObj = null; this.netSeen = -1;
    this.areaMat = new THREE.MeshBasicMaterial({ color: '#3aa8ff', transparent: true, opacity: 0.16, depthWrite: false });
    this.areaEdge = new THREE.LineBasicMaterial({ color: '#3aa8ff', transparent: true, opacity: 0.7 });
    // круг, докуда инженер дотягивается при стройке
    this.reachRing = new THREE.Mesh(new THREE.RingGeometry(ENG.buildReach - 0.06, ENG.buildReach, 96), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.45, depthWrite: false }));
    this.reachRing.rotation.x = -Math.PI / 2; this.reachRing.visible = false; this.scene.add(this.reachRing);
    this.ghostOk = lam('#5fe09a', { transparent: true, opacity: 0.6, depthWrite: false });
    this.ghostBad = lam('#ff5a5a', { transparent: true, opacity: 0.6, depthWrite: false });
    this.ghostObj = null; this.ghostKey = '';
    this.remMark = ring(0.8, '#ff5a5a'); this.remMark.visible = false; this.scene.add(this.remMark);
  }

  // белый круг с красной каймой и куском угля — над постройкой, у которой кончилось топливо
  coalBubble() {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.strokeStyle = '#e5484d'; g.lineWidth = 9;
    g.beginPath(); g.arc(64, 64, 52, 0, 7); g.fill(); g.stroke();
    g.fillStyle = '#2b2b31';
    g.beginPath(); g.moveTo(36, 72); g.lineTo(48, 44); g.lineTo(74, 38); g.lineTo(94, 58); g.lineTo(84, 86); g.lineTo(50, 90); g.closePath(); g.fill();
    g.fillStyle = '#6b6b78'; g.beginPath(); g.moveTo(50, 50); g.lineTo(72, 45); g.lineTo(66, 60); g.closePath(); g.fill();
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  }

  // белый круг с синей каймой и молнией — над постройкой без тока
  boltBubble() {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.strokeStyle = '#e5484d'; g.lineWidth = 9;
    g.beginPath(); g.arc(64, 64, 52, 0, 7); g.fill(); g.stroke();
    g.fillStyle = '#f5b400'; g.strokeStyle = '#7a5600'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(72, 26); g.lineTo(42, 70); g.lineTo(62, 70); g.lineTo(54, 102); g.lineTo(88, 54); g.lineTo(67, 54); g.closePath(); g.fill(); g.stroke();
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  }

  // Провода между узлами сети (провисают дугой) и синие зоны, где постройки получают ток.
  // Зоны видно, когда в руке постройка, которой нужен ток, или столб, и когда выбран столб или склад.
  drawNet() {
    const w = this.world;
    w.net();
    if (this.netSeen !== w.netVer) {
      this.netSeen = w.netVer;
      if (this.wireObj) this.scene.remove(this.wireObj);
      const pts = [];
      for (const [[ax, az], [bx, bz]] of w.wires) {
        const ha = w.hub && Math.abs(ax - (w.hub.x + 1.5)) < 0.01 && Math.abs(az - (w.hub.y + 1.5)) < 0.01 ? 2.1 : 1.6;
        const N = 10;
        for (let i = 0; i < N; i++) {
          const f = (t) => [ax + (bx - ax) * t, ha + (1.6 - ha) * t - Math.sin(Math.PI * t) * 0.35, az + (bz - az) * t];
          pts.push(new THREE.Vector3(...f(i / N)), new THREE.Vector3(...f((i + 1) / N)));
        }
      }
      this.wireObj = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: '#3b2f28' }));
      this.scene.add(this.wireObj);
      if (this.areaObj) this.scene.remove(this.areaObj);
      this.areaObj = new THREE.Group();
      const nodes = w.hub ? [w.hub, ...[...w.ents.values()].filter(e => e.type === 'pole' && e.pow)] : [];
      for (const n of nodes) this.areaObj.add(this.areaRect(n.x, n.y, n.w, n.type === 'hub' ? POWER.hubArea : POWER.poleArea));
      this.scene.add(this.areaObj);
    }
    const t = this.game?.tool, sel = this.sel;
    this.areaObj.visible = !!(t && (t === 'pole' || needsPower(t))) || !!(sel && (sel.type === 'pole' || sel.type === 'hub'));
  }
  // прямоугольник зоны тока вокруг узла (x, y — угол, s — сторона, a — сколько клеток вокруг)
  areaRect(x, y, s, a) {
    const L = s + a * 2, g = new THREE.Group();
    const pl = new THREE.Mesh(new THREE.PlaneGeometry(L, L), this.areaMat); pl.rotation.x = -Math.PI / 2;
    const h = L / 2, edge = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([[-h, -h], [h, -h], [h, h], [-h, h]].map(([u, v]) => new THREE.Vector3(u, 0, v))), this.areaEdge);
    g.add(pl, edge); g.position.set(x + s / 2, 0.035, y + s / 2); g.renderOrder = 3;
    return g;
  }

  // ---------- инженер ----------
  buildChar() {
    const g = this.charGltf, ch = skClone(g.scene);
    ch.scale.setScalar(1.35);
    shadows(ch);
    this.char = ch; this.scene.add(ch);
    this.mixer = new THREE.AnimationMixer(ch);
    this.acts = {};
    for (const c of g.animations) this.acts[c.name] = this.mixer.clipAction(c);
    this.anim = null; this.playAnim('idle');
  }
  playAnim(n) {
    if (this.anim === n || !this.acts[n]) return;
    const a = this.acts[n], old = this.acts[this.anim];
    a.reset().play();
    if (old) a.crossFadeFrom(old, 0.15, false);
    this.anim = n;
  }

  // ---------- маркер задания ----------
  buildMarker() {
    const g = new THREE.Group();
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.6, 4), lam('#ff5a3c', { emissive: '#7a1d0c' }));
    cone.rotation.x = Math.PI; cone.castShadow = true;
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.52, 32), new THREE.MeshBasicMaterial({ color: '#ff5a3c', transparent: true, opacity: 0.8, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.03;
    g.add(cone, ring); this.marker = { g, cone, ring };
    g.visible = false; this.scene.add(g);
    // дорога ленты на земле: полупрозрачные клетки со стрелкой, синяя — под манипулятор у склада
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const x = c.getContext('2d');
    x.fillStyle = 'rgba(255,255,255,.45)'; x.fillRect(4, 4, 56, 56);
    x.strokeStyle = '#fff'; x.lineWidth = 4; x.strokeRect(4, 4, 56, 56);
    x.lineWidth = 9; x.lineCap = x.lineJoin = 'round';
    x.beginPath(); x.moveTo(18, 24); x.lineTo(32, 40); x.lineTo(46, 24); x.stroke();
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const geo = new THREE.PlaneGeometry(0.86, 0.86);
    const belt = new THREE.MeshBasicMaterial({ map: tex, color: '#ff8a3c', transparent: true, depthWrite: false });
    const ins = new THREE.MeshBasicMaterial({ map: tex, color: '#3c8cff', transparent: true, depthWrite: false });
    this.pathMarks = [];
    for (let i = 0; i < 48; i++) {
      const m = new THREE.Mesh(geo, belt); m.visible = false; m.renderOrder = 2;
      this.scene.add(m); this.pathMarks.push(m);
    }
    this.pathMat = { belt, ins };
  }

  // ---------- камера ----------
  resize() {
    const r = this.cv.getBoundingClientRect();
    this.W = Math.max(1, r.width); this.H = Math.max(1, r.height);
    if (!this.r) return;
    this.r.setSize(this.W, this.H, false);
    this.camera.aspect = this.W / this.H;
    this.camera.updateProjectionMatrix();
  }
  dist() { return this.H / (this.cam.z * 2 * Math.tan(FOV * Math.PI / 360)); }
  updateCamera() {
    const c = this.cam, d = this.dist();
    this.camera.position.set(c.x, Math.sin(TILT) * d, c.y + Math.cos(TILT) * d);
    this.camera.lookAt(c.x, 0, c.y);
    this.camera.updateMatrixWorld();
    this.sun.position.set(c.x - 8, 22, c.y + 10); this.sun.target.position.set(c.x, 0, c.y);
  }
  ground(px, py, h = 0.25) {
    if (!this.r) return [0, 0];
    this.updateCamera();
    const v = new THREE.Vector3((px / this.W) * 2 - 1, -(py / this.H) * 2 + 1, 0.5).unproject(this.camera);
    const o = this.camera.position, dir = v.sub(o).normalize();
    const k = (h - o.y) / dir.y;
    return [o.x + dir.x * k, o.z + dir.z * k];
  }
  toWorld(px, py) { return this.ground(px, py); }
  tileAt(px, py) { const [x, y] = this.ground(px, py); return [Math.floor(x), Math.floor(y)]; }
  // камера держит инженера в центре; масштаб меняют колесом или щипком
  zoomBy(k) { this.cam.z = Math.max(22, Math.min(110, this.cam.z * k)); }
  follow(dt, snap) {
    const e = this.eng; if (!e) return;
    const k = snap ? 1 : 1 - Math.exp(-dt * 9);
    this.cam.x += (e.x - this.cam.x) * k; this.cam.y += (e.y - this.cam.y) * k;
  }
  // экранная точка клетки — для подсказок поверх холста
  toScreen(x, y, h = 0) {
    const v = new THREE.Vector3(x, h, y).project(this.camera);
    return [(v.x + 1) / 2 * this.W, (1 - v.y) / 2 * this.H];
  }

  // ---------- частицы ----------
  puff(x, y, col = '#fff8e8', n = 10) {
    if (this.reduce) return;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.28, v = 0.8 + Math.random() * 1.4;
      this.parts.push({ x: x + 0.5, y: 0.3, z: y + 0.5, vx: Math.cos(a) * v, vy: 1.5 + Math.random() * 1.5, vz: Math.sin(a) * v, life: 0.6, max: 0.6, s: 0.9 + Math.random() * 0.6, col: new THREE.Color(col), g: 6 });
    }
  }
  spark(x, y, z, col, opt = {}) { this.parts.push({ x, y, z, vx: 0, vy: 0, vz: 0, life: 1, max: 1, s: 1, col: new THREE.Color(col), g: 0, ...opt }); }

  // ---------- кадр ----------
  draw(dt) {
    if (!this.r) return;
    this.t += dt;
    const w = this.world;
    this.follow(dt);
    this.updateCamera();
    this.updateTrees();
    this.grid.visible = this.showGrid;
    if (!this.reduce) this.chevTex.offset.y = (w.t * BAL.beltSpeed) % 1;

    // постройки: создать новые, убрать снесённые, обновить
    for (const [id, o] of this.objs) if (!w.ents.has(id)) { this.scene.remove(o.root); this.objs.delete(id); }
    const counts = {};
    for (const k in this.itemMesh) counts[k] = 0;
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sv = new THREE.Vector3(), e = new THREE.Euler();
    const putItem = (k, x, y, z, rot = 0, s = 1) => {
      const mesh = this.itemMesh[k]; if (!mesh) return;
      e.set(0, rot, 0); q.setFromEuler(e);
      mesh.setMatrixAt(counts[k]++, m4.compose(v.set(x, y, z), q, sv.set(s, s, s)));
    };
    // предметы на земле: бур без ленты впереди и манипулятор без цели роняют их сюда
    for (const [i, k] of w.ground) putItem(k, i % w.w + 0.5, 0.08, Math.floor(i / w.w) + 0.5, (i % 7) * 0.9, 0.9);
    let needN = 0;
    const dis = this.game?.dis;
    for (const ent of w.ents.values()) {
      let o = this.objs.get(ent.id);
      const inDir = ent.inDir ?? ent.dir;
      if (!o || (ent.type === 'belt' && (o.dir !== ent.dir || o.inDir !== inDir)) || (ent.type === 'drill' && o.dir !== ent.dir)) {
        if (o) this.scene.remove(o.root);
        o = this.make(ent.type, ent.dir, inDir);
        o.born = ent.type === 'hub' || this.objs.has(ent.id) ? 1 : 0;
        this.scene.add(o.root); this.objs.set(ent.id, o);
      }
      const st = w.stateOf(ent), p = o.p, cx = ent.x + ent.w / 2, cz = ent.y + ent.h / 2, sz = ent.w;
      // постройка «вырастает» после установки; при разборке трясётся и сжимается
      let sc = 1, jx = 0, jz = 0;
      if (o.born < 1) { o.born = Math.min(1, o.born + dt * 5); sc = 0.6 + 0.4 * ease(o.born); }
      if (dis && dis.e === ent) {
        const k = dis.t;
        sc *= 1 - 0.18 * k;
        if (!this.reduce) { jx = Math.sin(this.t * 70) * 0.05 * (0.4 + k); jz = Math.cos(this.t * 53) * 0.05 * (0.4 + k); }
        if (!this.reduce && Math.random() < dt * 14) this.spark(cx + (Math.random() - 0.5) * sz, 0.3 + Math.random() * 0.5, cz + (Math.random() - 0.5) * sz, '#c9b18a', { vy: 2, vx: (Math.random() - 0.5) * 2, vz: (Math.random() - 0.5) * 2, g: 8, life: 0.45, max: 0.45, s: 0.55 });
      }
      o.root.position.set(cx + jx, 0, cz + jz);
      o.root.scale.set(sc, sc, sc);
      if ((needsPower(ent.type) || ent.type === 'pole') && (st === 'nopower' || st === 'nofuel')) this.need(needN++, cx, cz, ent.type === 'inserter' ? 1.15 : ent.type === 'pole' ? 2.1 : 1.5 * sz * 0.62 + 0.6, st === 'nopower' ? this.powTex : this.needTex);
      if (ent.type === 'pole') p.glow.visible = st === 'ok';

      if (ent.type === 'belt' && inDir !== ent.dir) {
        // на повороте предмет едет по дуге и поворачивается вместе с ней
        // две дорожки: внутренняя короче, внешняя длиннее; на правом повороте внутренняя — правая
        const right = (ent.dir - inDir + 4) % 4 === 1;
        for (let L = 0; L < 2; L++) {
          const r = 0.5 + ((L === 1) === right ? -BAL.laneOff : BAL.laneOff);
          for (const a of ent.lanes[L]) {
            const t = Math.max(0, Math.min(1, a.p)), [ccx, ccz, rx, rz] = curveFrame(inDir, ent.dir, t);
            const turn = (right ? 1 : -1) * t * 1.57;
            putItem(a.k, cx + ccx + rx * r, BELT_Y + 0.1, cz + ccz + rz * r, inDir * 1.57 - turn, 0.72);
          }
        }
      } else if (ent.type === 'belt') {
        const [dx, dy] = DIRS[ent.dir], [lx, ly] = DIRS[(ent.dir + 3) % 4];
        for (let L = 0; L < 2; L++) {
          const o = L === 0 ? BAL.laneOff : -BAL.laneOff;
          for (const a of ent.lanes[L]) putItem(a.k, cx + dx * (a.p - 0.5) + lx * o, BELT_Y + 0.05, cz + dy * (a.p - 0.5) + ly * o, ent.dir * 1.57, 0.72);
        }
      } else if (ent.type === 'drill') {
        const on = st === 'ok' && !this.reduce;
        const k = on ? 0.5 + 0.5 * Math.sin(this.t * 14 + ent.id) : 0;
        if (p.top) p.top.position.y = k * 0.22;
        if (p.arm) p.arm.scale.y = 1 + k * 0.25;
        if (on && Math.random() < dt * 6) this.spark(cx + (Math.random() - 0.5) * 0.6 * sz, 0.1, cz + (Math.random() - 0.5) * 0.6 * sz, ORE[ent.res]?.nug || '#888', { vy: 2.2, vx: (Math.random() - 0.5) * 1.5, vz: (Math.random() - 0.5) * 1.5, g: 8, life: 0.5, max: 0.5, s: 0.5 });
        // дым из трубы, пока горит уголь
        if (on && Math.random() < dt * 2.5) this.spark(cx, 1.5, cz, '#5a5a60', { vy: 0.6, vx: 0.1, life: 1.4, max: 1.4, s: 0.9, grow: 1.2 });
      } else if (ent.type === 'furnace') {
        o.fire = (o.fire || 0) + ((ent.job ? 1 : 0) - (o.fire || 0)) * Math.min(1, dt * 4);
        p.glow.material.color.setRGB(0.25 + 0.75 * o.fire, 0.18 + 0.38 * o.fire, 0.12 + 0.1 * o.fire);
        if (ent.job && !this.reduce && Math.random() < dt * 3) this.spark(cx - 0.02 * sz, 1.05 * sz, cz - 0.1 * sz, '#f4f1ea', { vy: 0.7, vx: 0.15, life: 1.6, max: 1.6, s: 1.4 * sz, grow: 1.4 });
      } else if (ent.type === 'inserter') {
        let a = Math.PI, reach = 1;
        if (ent.st === 1) a = Math.PI * (1 - ease(ent.t)); else if (ent.st === 2) a = Math.PI * ease(ent.t);
        reach = 0.62 + 0.38 * Math.abs(Math.cos(a));
        this.poseArm(p, dirAng(ent.dir) + a, reach, !ent.hand);
        if (ent.hand) {
          p['element-f'].updateWorldMatrix(true, false);
          const tip = p['element-f'].localToWorld(new THREE.Vector3(0, 0.55, 0));
          putItem(ent.hand, tip.x, tip.y - 0.06, tip.z);
        }
      } else if (ent.type === 'hub') {
        if (this.pulse > 0) {
          const k = 1 - this.pulse;
          p.ring.material.opacity = this.pulse; p.ring.scale.setScalar(0.7 + k * 0.6);
          this.pulse = Math.max(0, this.pulse - dt * 2.2);
        } else p.ring.material.opacity = 0;
      }
    }
    for (const k in this.itemMesh) { const m = this.itemMesh[k]; m.count = counts[k]; m.instanceMatrix.needsUpdate = true; }
    for (let i = needN; i < this.needPool.length; i++) this.needPool[i].visible = false;

    this.drawNet();
    this.drawSel();
    this.drawGhost();
    this.drawChar(dt);
    this.drawMarker();
    this.drawParts(dt);
    this.r.render(this.scene, this.camera);
  }

  // поза роборуки: поворот, вылет (0..1) и клешня
  poseArm(p, ang, reach, open) {
    p['element-a'].rotation.y = ang;
    // двухзвенная рука в своей плоскости: плечо на высоте 0.6, звенья 0.9 и 1.2 (в единицах модели).
    // Цель — точка над лентой соседней клетки; локоть поднят вверх.
    const D = (0.3 + reach * 0.32) / ARM_S, H = (BELT_Y + 0.12) / ARM_S - 0.6, A = 0.9, B = 1.2;
    const r = Math.min(A + B - 0.01, Math.hypot(D, H));
    const phi = Math.atan2(D, H);
    const al = Math.acos((A * A + r * r - B * B) / (2 * A * r));
    const be = Math.acos((A * A + B * B - r * r) / (2 * A * B));
    p['element-b'].rotation.x = phi - al;
    p['element-d'].rotation.x = Math.PI - be;
    p['element-f'].rotation.x = 0;
    const c = open ? 0.35 : 0.05;
    p['claw-a'].rotation.z = -c; p['claw-b'].rotation.z = c;
  }

  need(i, x, z, h = 1.45, tex = this.needTex) {
    let s = this.needPool[i];
    if (!s) { s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false })); s.renderOrder = 10; this.needPool[i] = s; this.scene.add(s); }
    if (s.material.map !== tex) { s.material.map = tex; s.material.needsUpdate = true; }
    s.visible = true;
    // мигает, как в жанре: видно издалека
    const k = 0.62 + 0.08 * Math.sin(this.t * 6);
    s.material.opacity = 0.55 + 0.45 * (0.5 + 0.5 * Math.sin(this.t * 5));
    s.scale.set(k, k, 1); s.position.set(x, h, z);
  }

  drawSel() {
    const e = this.sel;
    if (!e || !this.world.ents.has(e.id)) { this.sel = null; this.selMesh.visible = false; }
    else {
      this.selMesh.visible = true;
      const s = e.w * (1 + 0.04 * Math.sin(this.t * 5));
      this.selMesh.scale.set(s, s, 1);
      this.selMesh.position.set(e.x + e.w / 2, 0.03, e.y + e.h / 2);
    }
    // наведение без постройки в руке — тонкая рамка: «это можно открыть»
    const h = this.game?.hoverEnt;
    this.hovMesh.visible = !!h && h !== this.sel && !this.ghost;
    if (this.hovMesh.visible) { this.hovMesh.scale.set(h.w, h.w, 1); this.hovMesh.position.set(h.x + h.w / 2, 0.03, h.y + h.h / 2); }
  }

  tintAll(root, mat) { root.traverse(m => { if (m.isMesh) { m.material = mat; m.castShadow = false; } }); }

  drawGhost() {
    const gh = this.ghost;
    this.remMark.visible = false;
    if (!gh || gh.type === 'remove') {
      if (this.ghostObj) this.ghostObj.root.visible = false;
      if (gh) {
        const e = this.world.entAt(gh.x, gh.y);
        if (e && e.type !== 'hub') {
          this.remMark.visible = true; this.remMark.scale.set(e.w, e.w, 1);
          this.remMark.material.opacity = gh.ok ? 0.9 : 0.35;
          this.remMark.position.set(e.x + e.w / 2, 0.04, e.y + e.h / 2);
        }
      }
      return;
    }
    // призрак ленты сразу показывает, станет ли она поворотом
    const gin = gh.type === 'belt' ? this.world.beltIn({ x: gh.x, y: gh.y, dir: gh.dir }) : gh.dir;
    const key = gh.type + gh.dir + gh.ok + gin;
    if (this.ghostKey !== key) {
      if (this.ghostObj) this.scene.remove(this.ghostObj.root);
      this.ghostObj = this.make(gh.type, gh.dir, gin);
      this.tintAll(this.ghostObj.root, gh.ok ? this.ghostOk : this.ghostBad);
      if (gh.type === 'inserter') this.poseArm(this.ghostObj.p, dirAng(gh.dir), 1, true);
      // стрелка направления у всего, что смотрит куда-то; у бура она своя, в модели
      if (gh.type === 'belt' || gh.type === 'inserter') {
        const a = this.tpl.arrow.clone(); a.scale.setScalar(0.6); a.rotation.y = ARROW_FIX; a.position.set(0, gh.type === 'belt' ? 0.45 : 0.05, 0.62);
        const holder = new THREE.Group(); holder.rotation.y = dirAng(gh.dir); holder.add(a);
        this.tintAll(holder, gh.ok ? this.ghostOk : this.ghostBad);
        this.ghostObj.root.add(holder);
      }
      if (gh.type === 'pole') this.ghostObj.root.add(this.areaRect(-0.5, -0.5, 1, POWER.poleArea));
      this.scene.add(this.ghostObj.root); this.ghostKey = key;
    }
    this.ghostObj.root.visible = true;
    const s = sizeOf(gh.type);
    this.ghostObj.root.position.set(gh.x + s / 2, 0.01, gh.y + s / 2);
  }

  drawChar(dt) {
    const e = this.eng; if (!e) return;
    const ch = this.char, dis = this.game?.dis;
    ch.position.set(e.x, 0, e.y);
    this.reachRing.visible = !!this.ghost;
    this.reachRing.position.set(e.x, 0.03, e.y);
    let face = e.face, state = e.state;
    // разбирает постройку — смотрит на неё и машет инструментом
    if (dis && e.state !== 'walk') { face = Math.atan2(dis.e.y + dis.e.h / 2 - e.y, dis.e.x + dis.e.w / 2 - e.x); state = 'mine'; }
    const want = Math.PI / 2 - face;
    let d = want - ch.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d));
    ch.rotation.y += d * Math.min(1, dt * 14);
    this.playAnim({ walk: 'sprint', mine: 'attack-melee-right', idle: 'idle' }[state]);
    this.mixer.update(dt);
    if (e.state === 'mine' && e.mine && !this.reduce && Math.random() < dt * 6) {
      const r = this.world.resAt(e.mine.x, e.mine.y);
      const col = r === 'tree' ? '#6aa84d' : ORE[r]?.nug || '#999';
      this.spark(e.mine.x + 0.5, r === 'tree' ? 0.9 : 0.2, e.mine.y + 0.5, col, { vy: 2.5, vx: (Math.random() - 0.5) * 2, vz: (Math.random() - 0.5) * 2, g: 9, life: 0.5, max: 0.5, s: 0.6 });
    }
  }

  // всплывающий предмет — когда инженер добыл руками или разобрал постройку
  floatItem(k, x, y) {
    if (!this.itemMesh[k]) return;
    this.flying ||= [];
    this.flying.push({ k, x: x + 0.5, z: y + 0.5, t: 0 });
  }

  drawMarker() {
    const m = this.tasks?.mark(), g = this.marker.g;
    // стрелка рисунка смотрит вниз холста; поворот по направлению ленты (вправо, вниз, влево, вверх)
    const P = m?.path || [], ROT = [Math.PI / 2, 0, -Math.PI / 2, Math.PI];
    const a = 0.8 + 0.2 * Math.sin(this.t * 4);
    this.pathMat.belt.opacity = a; this.pathMat.ins.opacity = a;
    this.pathMarks.forEach((pm, i) => {
      const p = P[i];
      pm.visible = !!p && !this.world.entAt(p.x, p.y);
      if (!pm.visible) return;
      pm.material = p.ins ? this.pathMat.ins : this.pathMat.belt;
      pm.position.set(p.x + 0.5, 0.05, p.y + 0.5);
      pm.rotation.set(-Math.PI / 2, 0, ROT[p.dir] ?? 0);
    });
    if (!m) { g.visible = false; return; }
    g.visible = true;
    const s = m.s || 1, big = m.big ? 2.4 : s;
    g.position.set(m.x + s / 2, 0, m.y + s / 2);
    this.marker.cone.position.y = (m.big ? 3.3 : s > 1 ? 2.2 : 1.3) + 0.18 * Math.sin(this.t * 4);
    const k = (this.t * 0.9) % 1;
    this.marker.ring.scale.setScalar(big * (0.8 + k * 0.5)); this.marker.ring.material.opacity = 0.9 * (1 - k);
  }

  drawParts(dt) {
    const m = this.fxMesh, m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3();
    let n = 0;
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i];
      p.life -= dt;
      if (p.life <= 0 || n >= m.instanceMatrix.count) { this.parts.splice(i, 1); continue; }
      p.vy -= (p.g || 0) * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < 0.03) { p.y = 0.03; p.vy = 0; p.vx *= 0.8; p.vz *= 0.8; }
      if (p.grow) p.s += p.grow * dt;
      const k = p.s * Math.min(1, (p.life / p.max) * 2);
      m.setMatrixAt(n, m4.compose(v.set(p.x, p.y, p.z), q, s.set(k, k, k)));
      m.setColorAt(n, p.col); n++;
    }
    m.count = n; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true;
    // добытое руками взлетает над клеткой
    if (this.flying) {
      for (let i = this.flying.length - 1; i >= 0; i--) {
        const f = this.flying[i]; f.t += dt;
        if (f.t > 0.7) { this.flying.splice(i, 1); continue; }
        const mesh = this.itemMesh[f.k], c = mesh.count++;
        mesh.setMatrixAt(c, m4.compose(v.set(f.x, 0.3 + f.t * 1.6, f.z), q.setFromEuler(new THREE.Euler(0, f.t * 8, 0)), s.setScalar(1.4 - f.t)));
        mesh.instanceMatrix.needsUpdate = true;
      }
    }
  }
}
