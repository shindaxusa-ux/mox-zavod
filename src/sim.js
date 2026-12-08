// Симуляция мира. Без document и window: запускается и в браузере, и в Node для тестов.
// Правила как в жанре: у ленты две дорожки, в здания она ничего не кладёт — это делает манипулятор;
// бур, печь и манипулятор работают от тока: склад — электростанция, жжёт уголь из запасов, сеть тянут столбы;
// бур без места впереди роняет добытое на землю.
import { DIRS, RESOURCES, SMELT, BUILDINGS, RECIPES, BAL, MAP, ITEMS, FUEL, POWER } from './data.js';

const opp = d => (d + 2) % 4;
const leftOf = d => (d + 3) % 4;   // сторона слева по ходу (y вниз: у «вправо» слева — «вверх»)
const TAKE_ORDER = ['iron_ore', 'copper_ore', 'coal', 'wood', 'stone', 'copper', 'iron'];

// сколько клеток занимает постройка по стороне
export const sizeOf = t => (t === 'hub' ? 3 : BUILDINGS[t]?.size || 1);
// бур 2×2 кладёт добытое в клетку перед собой, со сдвигом на полклетки влево от середины края.
// Смещения от левого верхнего угла; при повороте на 90° они поворачиваются вместе с буром.
const OUT2 = [[2, 0], [1, 2], [-1, 1], [0, -1]];
export function outTile(e) {
  if (e.type === 'drill' && e.w === 2) { const [ox, oy] = OUT2[e.dir]; return [e.x + ox, e.y + oy]; }
  const [dx, dy] = DIRS[e.dir]; return [e.x + dx, e.y + dy];
}
// нужен ли постройке ток (бур, печь, манипулятор)
export const needsPower = t => !!BUILDINGS[t]?.power;
export const isFuel = k => !!FUEL[k];
export const itemName = k => ITEMS[k]?.name.toLowerCase() || k;
// все предметы на ленте, обеих дорожек
export const beltItems = b => b.lanes[0].concat(b.lanes[1]);

// Детерминированный шум для формы рудных пятен и леса.
function hash(x, y, s) {
  let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

export class World {
  // power: 'free' — ток есть везде и даром (для тестов механик без сети)
  constructor({ w = MAP.w, h = MAP.h, seed = MAP.seed, empty = false, stock = BAL.startStock, power = 'grid' } = {}) {
    this.w = w; this.h = h; this.seed = seed;
    this.res = new Array(w * h).fill(null);
    this.resVer = 0;            // растёт, когда меняется земля (срубили дерево) — отрисовке пора обновиться
    this.grid = new Int32Array(w * h);
    this.ground = new Map();    // предметы на земле: индекс клетки → предмет (одна штука на клетку)
    this.ents = new Map();
    this.nextId = 1;
    this.stock = { ...stock };
    this.delivered = {};        // что положили в склад манипуляторы и буры
    this.freePower = power === 'free';
    this.energy = 0;            // запас тока в сети: склад сжигает следующий уголь, когда кончается
    this.burned = {};           // сколько топлива сожгла электростанция
    this.netDirty = true;       // сеть пересчитывается после стройки и разборки
    this.wires = [];            // провода для отрисовки: пары [x, y] середин
    this.netVer = 0;
    this.craftQ = [];           // очередь ручного крафта
    this.craftUse = {};         // что списано под каждый заказ крафта — чтобы вернуть при отмене
    this.gid = 0;
    this.crafted = {};
    this.t = 0;
    this.tickNo = 0;
    this.hub = null;
    if (!empty) this.generate();
  }

  // ---------- карта ----------
  idx(x, y) { return y * this.w + x; }
  inside(x, y) { return x >= 0 && y >= 0 && x < this.w && y < this.h; }
  resAt(x, y) { return this.inside(x, y) ? this.res[this.idx(x, y)] : null; }
  entAt(x, y) {
    if (!this.inside(x, y)) return null;
    const id = this.grid[this.idx(x, y)];
    return id ? this.ents.get(id) : null;
  }
  setRes(x, y, r) { if (this.inside(x, y)) { this.res[this.idx(x, y)] = r; this.resVer++; } }
  treeAt(x, y) { return this.resAt(x, y) === 'tree'; }
  groundAt(x, y) { return this.inside(x, y) ? this.ground.get(this.idx(x, y)) || null : null; }
  // на землю ложится по одной штуке на клетку; на дерево и под постройку — нельзя
  canDrop(x, y) { return this.inside(x, y) && !this.entAt(x, y) && !this.treeAt(x, y) && !this.ground.has(this.idx(x, y)); }
  drop(x, y, k) { this.ground.set(this.idx(x, y), k); }
  pickGround(x, y) { const i = this.idx(x, y), k = this.ground.get(i); if (k) this.ground.delete(i); return k || null; }

  generate() {
    const cx = Math.floor(this.w / 2), cy = Math.floor(this.h / 2);
    this.placeHub(cx - 1, cy - 1);
    const patches = [
      ['iron_ore', cx - 9, cy - 4, 4.4, 3.4],
      ['coal', cx + 7, cy - 6, 3.2, 2.6],
      ['stone', cx + 6, cy + 6, 2.8, 2.3],
      ['copper_ore', cx - 6, cy + 7, 3.8, 2.8],
      ['iron_ore', cx + 13, cy + 7, 3.2, 3.0],
    ];
    for (const [r, px, py, rx, ry] of patches) {
      for (let y = Math.floor(py - ry - 2); y <= py + ry + 2; y++)
        for (let x = Math.floor(px - rx - 2); x <= px + rx + 2; x++) {
          const d = Math.hypot((x - px) / rx, (y - py) / ry) + (hash(x, y, this.seed) - 0.5) * 0.35;
          if (d < 1 && !this.entAt(x, y)) this.setRes(x, y, r);
        }
    }
    // лес: несколько рощ по краям и редкие деревья; у склада чисто, чтобы было где строить
    const groves = [[cx - 17, cy + 1, 5], [cx + 18, cy - 4, 5], [cx - 1, cy - 14, 4.5], [cx + 1, cy + 15, 4.5], [cx - 15, cy - 13, 4], [cx + 16, cy + 14, 4]];
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) {
      if (this.resAt(x, y) || this.entAt(x, y)) continue;
      if (Math.hypot(x - cx, y - cy) < 7) continue;
      let p = 0.025;
      for (const [gx, gy, gr] of groves) { const d = Math.hypot(x - gx, y - gy) / gr; if (d < 1) p = Math.max(p, 0.65 * (1 - d * d) + 0.1); }
      // вокруг руды оставляем проход
      let nearOre = false;
      for (let j = -1; j <= 1 && !nearOre; j++) for (let i = -1; i <= 1; i++) { const r = this.resAt(x + i, y + j); if (r && r !== 'tree') { nearOre = true; break; } }
      if (!nearOre && hash(x, y, this.seed + 7) < p) this.setRes(x, y, 'tree');
    }
  }

  placeHub(x, y) {
    const e = { id: this.nextId++, type: 'hub', x, y, w: 3, h: 3, dir: 0 };
    this.ents.set(e.id, e);
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) { this.grid[this.idx(x + i, y + j)] = e.id; if (this.res[this.idx(x + i, y + j)]) this.setRes(x + i, y + j, null); }
    this.hub = e;
    this.netDirty = true;
    return e;
  }

  // ---------- запасы и крафт ----------
  add(k, n) { this.stock[k] = (this.stock[k] || 0) + n; }
  has(k) { return this.stock[k] || 0; }

  // Что нужно докрафтить и чего не хватает, чтобы сделать n штук предмета k (с учётом шестерён, печи для бура и т.п.).
  // Возвращает { jobs, use, miss }: jobs — работы по порядку, use — что спишется, miss — чего нет.
  planCraft(k, n = 1) {
    const st = { ...this.stock }, jobs = [], use = {}, miss = {};
    const need = (item, count, inner) => {
      const r = RECIPES[item];
      const runs = Math.ceil(count / r.out);
      for (let i = 0; i < runs; i++) {
        for (const [ing, q] of Object.entries(r.in)) {
          const have = st[ing] || 0;
          if (have >= q) { st[ing] = have - q; use[ing] = (use[ing] || 0) + q; continue; }
          if (have > 0) { use[ing] = (use[ing] || 0) + have; st[ing] = 0; }
          const lack = q - have;
          if (RECIPES[ing]) {
            // недостающие детали крафтятся раньше; лишнее (рецепт даёт больше, чем нужно) уйдёт в запасы
            need(ing, lack, true);
            jobs[jobs.length - 1].spare = Math.ceil(lack / RECIPES[ing].out) * RECIPES[ing].out - lack;
          } else miss[ing] = (miss[ing] || 0) + lack;
        }
        jobs.push({ k: item, inner, t: 0, spare: 0 });
      }
    };
    need(k, n, false);
    return { jobs, use, miss };
  }
  canCraft(k) { return !Object.keys(this.planCraft(k).miss).length; }
  // Поставить в очередь n крафтов (не штук: лента за крафт даёт 2). n = Infinity — сколько хватит сырья.
  // Сырьё списывается сразу; каждый крафт — свой заказ, его можно отменить и вернуть сырьё.
  craft(k, n = 1) {
    let done = 0, why = '';
    while (done < n) {
      const p = this.planCraft(k, RECIPES[k].out);
      const lack = Object.entries(p.miss);
      if (lack.length) { why = 'не хватает: ' + lack.map(([i, q]) => `${itemName(i)} ${q}`).join(', '); break; }
      for (const [i, q] of Object.entries(p.use)) this.stock[i] -= q;
      const g = ++this.gid;
      for (const j of p.jobs) j.g = g;
      this.craftUse[g] = p.use;
      this.craftQ.push(...p.jobs);
      done++;
    }
    return done ? { ok: true, n: done } : { ok: false, why };
  }
  // отменить последний заказ предмета k: работы уходят из очереди, сырьё возвращается
  cancelCraft(k) {
    let at = -1;
    for (let i = this.craftQ.length - 1; i >= 0; i--) if (this.craftQ[i].k === k && !this.craftQ[i].inner) { at = i; break; }
    if (at < 0) return false;
    const g = this.craftQ[at].g;
    this.craftQ = this.craftQ.filter(j => j.g !== g);
    for (const [i, q] of Object.entries(this.craftUse[g] || {})) this.add(i, q);
    delete this.craftUse[g];
    return true;
  }
  // сколько штук предмета k ждёт в очереди
  queued(k) { let n = 0; for (const j of this.craftQ) if (j.k === k && !j.inner) n += RECIPES[k].out; return n; }
  tickCraft(dt) {
    const j = this.craftQ[0];
    if (!j) return;
    j.t += dt / RECIPES[j.k].t;
    if (j.t < 1) return;
    this.craftQ.shift();
    const r = RECIPES[j.k];
    if (j.inner) {
      // деталь сразу уходит в следующую работу; лишнее — в запасы
      if (j.spare > 0) this.add(j.k, j.spare);
    } else {
      this.add(j.k, r.out);
      this.crafted[j.k] = (this.crafted[j.k] || 0) + r.out;
      delete this.craftUse[j.g];
    }
  }

  // ---------- стройка ----------
  // какую руду копает бур с углом (x,y): ту, которой под ним больше всего
  drillRes(x, y, s = sizeOf('drill')) {
    const n = {};
    let best = null;
    for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) {
      const r = this.resAt(x + i, y + j);
      if (r && RESOURCES[r].drill) { n[r] = (n[r] || 0) + 1; if (!best || n[r] > n[best]) best = r; }
    }
    return best;
  }

  canPlace(type, x, y, free = false) {
    if (!BUILDINGS[type]) return { ok: false, why: 'нет такой постройки' };
    const s = sizeOf(type);
    for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) {
      if (!this.inside(x + i, y + j)) return { ok: false, why: 'за краем карты' };
      if (this.grid[this.idx(x + i, y + j)]) return { ok: false, why: 'место занято' };
      if (this.treeAt(x + i, y + j)) return { ok: false, why: 'мешает дерево — сруби его' };
    }
    if (type === 'drill' && !this.drillRes(x, y, s)) return { ok: false, why: 'бур ставится на руду, уголь или камень' };
    if (!free && !this.has(type)) return { ok: false, why: 'нет в запасах', craft: true };
    return { ok: true };
  }

  place(type, x, y, dir = 0) {
    const chk = this.canPlace(type, x, y);
    if (!chk.ok) return null;
    this.stock[type]--;
    const s = sizeOf(type);
    const e = { id: this.nextId++, type, x, y, dir, w: s, h: s, ...initState(type) };
    if (type === 'drill') e.res = this.drillRes(x, y, s);
    this.ents.set(e.id, e);
    for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) {
      this.grid[this.idx(x + i, y + j)] = e.id;
      // что лежало на земле под постройкой — инженер подбирает
      const k = this.pickGround(x + i, y + j); if (k) this.add(k, 1);
    }
    if (type === 'belt') this.beltsAround(x, y);
    this.netDirty = true;
    return e;
  }

  // ---------- повороты лент ----------
  // лента n подаёт в клетку (x,y), если смотрит прямо на неё
  feeds(n, x, y) { return !!n && n.type === 'belt' && n.x + DIRS[n.dir][0] === x && n.y + DIRS[n.dir][1] === y; }
  // Откуда лента принимает поток. Как в жанре: сзади её кормит лента — прямая;
  // сзади пусто, а сбоку кормит ровно одна лента — лента сама становится поворотом от неё.
  beltIn(e) {
    const [dx, dy] = DIRS[e.dir];
    if (this.feeds(this.entAt(e.x - dx, e.y - dy), e.x, e.y)) return e.dir;
    const side = [];
    for (const s of [(e.dir + 1) % 4, (e.dir + 3) % 4]) {
      const n = this.entAt(e.x + DIRS[s][0], e.y + DIRS[s][1]);
      if (this.feeds(n, e.x, e.y)) side.push(n.dir);
    }
    return side.length === 1 ? side[0] : e.dir;
  }
  // пересчитать ленту в клетке и у соседей — после любой стройки, сноса или поворота рядом
  beltsAround(x, y) {
    for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const n = this.entAt(x + dx, y + dy);
      if (n && n.type === 'belt') n.inDir = this.beltIn(n);
    }
  }
  setDir(e, d) {
    if (e.type === 'hub') return false;
    e.dir = d;
    if (e.type === 'belt') this.beltsAround(e.x, e.y);
    return true;
  }

  // разобрать: постройка возвращается в запасы целиком, вместе со всем, что было внутри
  remove(x, y) {
    const e = this.entAt(x, y);
    if (!e || e.type === 'hub') return false;
    this.add(e.type, 1);
    for (const k of contents(e)) this.add(k, 1);
    this.ents.delete(e.id);
    for (let j = 0; j < e.h; j++) for (let i = 0; i < e.w; i++) this.grid[this.idx(e.x + i, e.y + j)] = 0;
    if (e.type === 'belt') this.beltsAround(e.x, e.y);
    this.netDirty = true;
    return e;
  }

  // по часовой (step 1) или против (step -1)
  rotate(x, y, step = 1) {
    const e = this.entAt(x, y);
    if (!e || e.type === 'hub') return false;
    return this.setDir(e, (e.dir + step + 4) % 4);
  }

  // ---------- электросеть ----------
  // Как в жанре: склад и столбы — узлы сети. Узлы соединяются проводом, если между их серединами не дальше POWER.wire.
  // В сети — только то, что связано со складом. Постройка получает ток, если хоть одна её клетка в зоне узла сети.
  net() {
    if (!this.netDirty) return;
    this.netDirty = false;
    this.netVer++;
    this.wires = [];
    const ents = [...this.ents.values()];
    for (const e of ents) if (needsPower(e.type)) e.pow = this.freePower;
    if (this.freePower || !this.hub) return;
    const mid = n => [n.x + n.w / 2, n.y + n.h / 2];
    const poles = ents.filter(e => e.type === 'pole');
    const on = [this.hub], seen = new Set([this.hub.id]);
    for (let i = 0; i < on.length; i++) {
      const [ax, ay] = mid(on[i]);
      for (const p of poles) {
        if (seen.has(p.id)) continue;
        const [bx, by] = mid(p);
        if (Math.hypot(ax - bx, ay - by) > POWER.wire) continue;
        seen.add(p.id); on.push(p); this.wires.push([[ax, ay], [bx, by]]);
      }
    }
    for (const p of poles) p.pow = seen.has(p.id);
    const area = n => n.type === 'hub' ? POWER.hubArea : POWER.poleArea;
    for (const e of ents) {
      if (!needsPower(e.type)) continue;
      e.pow = on.some(n => e.x + e.w > n.x - area(n) && e.x < n.x + n.w + area(n) && e.y + e.h > n.y - area(n) && e.y < n.y + n.h + area(n));
    }
  }
  // клетка (x,y) в зоне тока сети? Для подсветки при стройке
  powerAt(x, y) {
    this.net();
    if (this.freePower) return true;
    if (!this.hub) return false;
    const nodes = [this.hub, ...[...this.ents.values()].filter(e => e.type === 'pole' && e.pow)];
    return nodes.some(n => { const a = n.type === 'hub' ? POWER.hubArea : POWER.poleArea; return x >= n.x - a && x < n.x + n.w + a && y >= n.y - a && y < n.y + n.h + a; });
  }
  // Потратить ток на одно действие постройки. Нет сети — false; в сети кончился ток — склад сжигает
  // следующее топливо из запасов (уголь, потом дерево). Нечего жечь — false.
  use(e, cost = BUILDINGS[e.type].power) {
    this.net();
    if (this.freePower) return true;
    if (!e.pow) return false;
    while (this.energy < cost) {
      const k = ['coal', 'wood'].find(f => (this.stock[f] || 0) > 0);
      if (!k) return false;
      this.stock[k]--;
      this.burned[k] = (this.burned[k] || 0) + 1;
      this.energy += FUEL[k];
    }
    this.energy -= cost;
    return true;
  }
  // почему постройка не может работать: 'nopower' — вне сети, 'nofuel' — на складе нечего жечь, null — может
  powerTrouble(e) {
    this.net();
    if (this.freePower || !needsPower(e.type)) return null;
    if (!e.pow) return 'nopower';
    if (this.energy < BUILDINGS[e.type].power && !this.stock.coal && !this.stock.wood) return 'nofuel';
    return null;
  }
  // на сколько секунд хватит топлива на складе при расходе rate тока в секунду
  fuelLeft() { let u = this.energy; for (const k in FUEL) u += (this.stock[k] || 0) * FUEL[k]; return u; }

  // ---------- приём и выдача предметов ----------
  // how — кто кладёт: { by: 'belt'|'ins'|'drill'|'hand', d: куда движется предмет }.
  // Лента в здания ничего не кладёт: склад, ящик и печь принимают только от манипулятора, бура и рук.
  accept(e, item, how, doIt) {
    const by = how?.by || 'hand', d = how?.d;
    switch (e.type) {
      case 'hub':
        if (by === 'belt') return false;
        if (doIt) { this.add(item, 1); if (by !== 'hand') this.delivered[item] = (this.delivered[item] || 0) + 1; }
        return true;
      case 'chest':
        if (by === 'belt' || e.total >= BAL.chestCap) return false;
        if (doIt) { e.items[item] = (e.items[item] || 0) + 1; e.total++; }
        return true;
      case 'belt': {
        const [lane, p] = dropSpot(e, by, d);
        if (lane < 0 || !laneSpace(e.lanes[lane], p)) return false;
        if (doIt) laneInsert(e.lanes[lane], { k: item, p, tk: this.tickNo });
        return true;
      }
      case 'furnace': {
        if (by === 'belt' || !SMELT[item]) return false;
        const lim = by === 'ins' ? BAL.insIn : BAL.furnaceIn;
        if ((e.inK && e.inK !== item) || e.inN >= lim) return false;
        if (doIt) { e.inK = item; e.inN++; }
        return true;
      }
      default:
        return false;
    }
  }

  // Забрать один предмет, который подходит под ok(item). from — направление, с которого берёт манипулятор
  // (у ленты он сначала берёт с ближней дорожки). Возвращает ключ предмета или null.
  take(e, ok, from) {
    switch (e.type) {
      case 'hub':
        // склад: манипулятор берёт оттуда, как из большого ящика; сначала сырьё, потом металл
        for (const k of TAKE_ORDER) {
          if ((this.stock[k] || 0) > 0 && ok(k)) { this.stock[k]--; return k; }
        }
        return null;
      case 'belt': {
        const near = from === undefined ? 0 : (from === e.dir || from === opp(e.dir)) ? 0 : from === leftOf(e.dir) ? 0 : 1;
        for (const L of [near, 1 - near]) {
          const lane = e.lanes[L];
          for (let i = lane.length - 1; i >= 0; i--) if (ok(lane[i].k)) return lane.splice(i, 1)[0].k;
        }
        return null;
      }
      case 'chest':
        for (const k in e.items) {
          if (e.items[k] > 0 && ok(k)) {
            e.items[k]--; e.total--;
            if (!e.items[k]) delete e.items[k];
            return k;
          }
        }
        return null;
      case 'furnace':
        if (e.outN > 0 && ok(e.outK)) {
          const k = e.outK;
          if (--e.outN === 0) e.outK = null;
          return k;
        }
        return null;
      default:
        return null;
    }
  }

  // ---------- такт ----------
  tick(dt) {
    this.net();
    this.t += dt;
    this.tickNo++;
    this.tickCraft(dt);
    for (const e of this.ents.values()) {
      if (e.type === 'drill') this.tickDrill(e, dt);
      else if (e.type === 'furnace') this.tickFurnace(e, dt);
    }
    for (const e of this.ents.values()) if (e.type === 'inserter') this.tickInserter(e, dt);
    for (const e of this.ents.values()) if (e.type === 'belt') this.tickBelt(e, dt);
  }

  run(seconds, dt = 1 / 60) {
    const n = Math.round(seconds / dt);
    for (let i = 0; i < n; i++) this.tick(dt);
  }

  front(e) { const [x, y] = outTile(e); return this.entAt(x, y); }
  back(e) { const [dx, dy] = DIRS[e.dir]; return this.entAt(e.x - dx, e.y - dy); }

  // Бур: цикл добычи начинается, только когда есть чем топить. Добытое — в постройку у стрелки;
  // если там пусто — на землю; занято и некуда — стоит. Сам себя не заправляет, даже на угле.
  tickDrill(e, dt) {
    const r = e.res;
    if (!r) { e.st = 'wait'; return; }
    if (!e.run) {
      if (!this.use(e)) { e.st = this.powerTrouble(e) || 'nofuel'; return; }
      e.run = true; e.cd += BAL.drillTime;
    }
    if (e.cd > 0) { e.cd -= dt; e.st = 'ok'; if (e.cd > 0) return; }
    const [ox, oy] = outTile(e), t = this.entAt(ox, oy), item = RESOURCES[r].item;
    const how = { by: 'drill', d: e.dir };
    if (t ? !this.accept(t, item, how, true) : !this.canDrop(ox, oy)) { e.cd = 0; e.st = 'jam'; return; }
    if (!t) this.drop(ox, oy, item);
    e.run = false; e.st = 'ok'; e.made++;
  }

  tickFurnace(e, dt) {
    if (e.job) {
      e.job.t += dt / BAL.smeltTime;
      if (e.job.t >= 1) { e.outK = e.job.k; e.outN++; e.job = null; e.made++; }
    }
    if (!e.job && e.inN > 0) {
      const prod = SMELT[e.inK];
      if (e.outN < BAL.furnaceOut && (!e.outK || e.outK === prod) && this.use(e)) {
        e.inN--;
        if (!e.inN) e.inK = null;
        e.job = { k: prod, t: 0 };
      }
    }
  }

  // Манипулятор, как в жанре: берёт из клетки сзади (постройка, лента или земля) и кладёт в клетку спереди
  // (постройка или земля). Берёт только то, что цель примет. Без тока стоит.
  tickInserter(e, dt) {
    const [dx, dy] = DIRS[e.dir], bx = e.x - dx, by = e.y - dy, fx = e.x + dx, fy = e.y + dy;
    const src = this.entAt(bx, by), dst = this.entAt(fx, fy), how = { by: 'ins', d: e.dir };
    if (e.st === 0) {
      // взять сзади: из постройки (у печи — только готовое, топку take не трогает) или с земли
      const grab = ok => src ? this.take(src, ok, e.dir) : (ok(this.groundAt(bx, by)) ? this.pickGround(bx, by) : null);
      if (this.powerTrouble(e)) return;
      const canPut = k => !!k && (dst ? this.accept(dst, k, how, false) : this.canDrop(fx, fy));
      const k = grab(canPut);
      if (!k) return;
      this.use(e);
      e.hand = k; e.st = 1; e.t = 0;
    } else if (e.st === 1) {
      e.t = Math.min(1, e.t + dt / BAL.inserterTo);
      if (e.t < 1) return;
      const put = dst ? this.accept(dst, e.hand, how, true) : this.canDrop(fx, fy) && (this.drop(fx, fy, e.hand), true);
      if (put) { e.hand = null; e.st = 2; e.t = 0; e.moved++; }
    } else {
      e.t += dt / BAL.inserterBack;
      if (e.t >= 1) { e.st = 0; e.t = 0; }
    }
  }

  // Лента: две дорожки, на каждой до 4 предметов на клетку. На конце предметы стоят — в здания лента не кладёт.
  // Прямо и на повороте дорожки сохраняются; лента, подходящая сбоку, кладёт всё на ближнюю к себе дорожку соседки.
  tickBelt(e, dt) {
    const step = BAL.beltSpeed * dt, n = this.front(e);
    for (let L = 0; L < 2; L++) {
      const it = e.lanes[L];
      for (let i = it.length - 1; i >= 0; i--) {
        const a = it[i];
        if (a.tk === this.tickNo) continue; // уже двигался в этом такте (перешёл с соседней ленты)
        let np = a.p + step;
        if (i === it.length - 1) {
          if (np >= 1) {
            let moved = false;
            if (n && n.type === 'belt' && n.dir !== opp(e.dir)) {
              const straight = (n.inDir ?? n.dir) === e.dir;
              const lane = straight ? L : opp(e.dir) === leftOf(n.dir) ? 0 : 1, pos = straight ? 0 : 0.5;
              if (laneSpace(n.lanes[lane], pos)) { laneInsert(n.lanes[lane], { k: a.k, p: pos, tk: this.tickNo }); moved = true; }
            }
            if (moved) { it.splice(i, 1); continue; }
            np = 1;
          }
        } else {
          np = Math.min(np, it[i + 1].p - BAL.beltGap);
        }
        if (np > a.p) a.p = np;
      }
    }
  }

  // ---------- состояние ----------
  // ok — работает, wait — ждёт сырья, jam — выход забит,
  // nopower — вне электросети, nofuel — на складе кончился уголь для электростанции
  stateOf(e) {
    switch (e.type) {
      case 'drill': {
        if (e.run && e.cd > 0) return 'ok';
        return this.powerTrouble(e) || e.st || 'ok';
      }
      case 'furnace':
        if (e.job) return 'ok';
        if (e.inN > 0) return this.powerTrouble(e) || 'jam';
        return 'wait';
      case 'inserter':
        if (e.st) return 'ok';
        return this.powerTrouble(e) || 'wait';
      case 'pole': this.net(); return e.pow ? 'ok' : 'nopower';
      case 'belt': return e.lanes.some(l => l.length && l[l.length - 1].p >= 1) ? 'jam' : 'ok';
      default: return 'ok';
    }
  }

  summary() {
    const count = {}, idle = [];
    for (const e of this.ents.values()) {
      count[e.type] = (count[e.type] || 0) + 1;
      if ((e.type === 'drill' || e.type === 'furnace') && this.stateOf(e) !== 'ok') idle.push(`${e.type}@${e.x},${e.y}:${this.stateOf(e)}`);
    }
    return { t: +this.t.toFixed(1), stock: this.stock, delivered: this.delivered, count, idle, ground: this.ground.size, craft: this.craftQ.map(j => j.k) };
  }
}

function initState(type) {
  switch (type) {
    case 'belt': return { lanes: [[], []] };
    case 'drill': return { cd: 0, run: false, st: 'ok', made: 0 };
    case 'inserter': return { st: 0, t: 0, hand: null, moved: 0 };
    case 'furnace': return { inK: null, inN: 0, outK: null, outN: 0, job: null, made: 0 };
    case 'chest': return { items: {}, total: 0 };
    default: return {};
  }
}

function contents(e) {
  const out = [];
  if (e.type === 'belt') for (const a of beltItems(e)) out.push(a.k);
  if (e.type === 'chest') for (const k in e.items) for (let i = 0; i < e.items[k]; i++) out.push(k);
  if (e.type === 'inserter' && e.hand) out.push(e.hand);
  if (e.type === 'furnace') {
    for (let i = 0; i < e.inN; i++) out.push(e.inK);
    for (let i = 0; i < e.outN; i++) out.push(e.outK);
  }
  return out;
}

// Куда на ленту b ложится предмет: [дорожка, место от 0 до 1]; дорожка -1 — нельзя.
// Дорожка 0 — левая по ходу ленты, 1 — правая. d — куда движется предмет.
// Манипулятор кладёт на дальнюю от себя дорожку, бур — на ближнюю; вдоль ленты — на правую (навстречу — на левую).
// Руками — на свободную дорожку.
function dropSpot(b, by, d) {
  if (by === 'belt') return [-1, 0];
  if (by === 'hand' || d === undefined) return [laneSpace(b.lanes[1], 0.5) ? 1 : 0, 0.5];
  if (d === b.dir) return [1, 0.5];
  if (d === opp(b.dir)) return [0, 0.5];
  // пришёл сбоку: с левой стороны ленты (движется вправо от неё) — ближняя дорожка левая
  const near = opp(d) === leftOf(b.dir) ? 0 : 1;
  return [by === 'ins' ? 1 - near : near, 0.5];
}

function laneSpace(lane, pos) {
  for (const a of lane) if (Math.abs(a.p - pos) < BAL.beltGap) return false;
  return true;
}

function laneInsert(lane, a) {
  let i = 0;
  while (i < lane.length && lane[i].p < a.p) i++;
  lane.splice(i, 0, a);
}
