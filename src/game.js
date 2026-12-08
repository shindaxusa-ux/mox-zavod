// Действия игрока: выбрать постройку, поставить, протянуть ленту, разобрать, копать, крафтить, заправить.
// Ставит сразу, но только если инженер дотягивается: игрок сам подводит его к месту.
import { sizeOf, itemName } from './sim.js';
import { DIRS, SMELT, RECIPES } from './data.js';
import { ENG } from './engineer.js';

const DIR_OF = (dx, dy) => (dx > 0 ? 0 : dx < 0 ? 2 : dy > 0 ? 1 : 3);
// сколько секунд разбирать постройку: лента быстро, большие дольше
export const disTime = e => (e.type === 'belt' ? 0.25 : e.w > 1 ? 0.7 : 0.45);

export class Game {
  constructor(world, ren, eng) {
    this.world = world; this.ren = ren; this.eng = eng;
    this.tool = null; this.dir = 0;
    this.stroke = null;
    this.holdMine = false;
    this.dis = null;            // разборка: { e, t, hold }
    this.hoverEnt = null;       // постройка под курсором, когда в руке пусто
    this.touch = false;
    this.onChange = () => {};
    this.onToast = () => {};
    this.onSound = () => {};
  }

  // выбрать постройку в руку; если её нет в запасах, но хватает сырья — сразу поставить в крафт
  setTool(t) {
    this.tool = this.tool === t ? null : t;
    this.ren.showGrid = !!this.tool && this.tool !== 'remove';
    this.ren.sel = null;
    if (this.tool && this.tool !== 'remove' && !this.world.has(t) && !this.crafting(t)) {
      const r = this.world.craft(t);
      if (r.ok) this.onToast('нет в запасах — крафчу: ' + itemName(t));
    }
    if (!this.tool) this.ren.ghost = null;
    else if (this.lastP) this.hover(this.lastP);
    this.onChange();
  }
  crafting(k) { return this.world.craftQ.some(j => j.k === k && !j.inner); }
  craft(k, n = 1) {
    const r = this.world.craft(k, n);
    if (!r.ok) this.onToast(r.why, true);
    else { const c = r.n * RECIPES[k].out; this.onSound('build'); this.onToast(`в крафте: ${itemName(k)}${c > 1 ? ' ×' + c : ''}`); }
    this.onChange();
    return r.ok;
  }
  // отменить последний заказ: сырьё возвращается в запасы
  cancelCraft(k) {
    if (!this.world.cancelCraft(k)) return false;
    this.onToast('крафт отменён: ' + itemName(k));
    this.onChange();
    return true;
  }

  // R: с постройкой в руке — крутит её; с пустой рукой — ту, что под курсором, иначе выбранную. Shift+R — обратно
  rotate(step = 1) {
    if (!this.tool || this.tool === 'remove') {
      const p = this.lastP, under = p && this.world.entAt(Math.floor(p[0]), Math.floor(p[1]));
      const s = under || this.ren.sel;
      if (!s) return;
      if (s.type === 'furnace' || s.type === 'chest' || s.type === 'hub') { this.onToast('это не поворачивается', true); return; }
      if (!this.eng.reaches(s.x, s.y, s.w)) { this.onToast('далеко, подойди ближе', true); return; }
      this.world.rotate(s.x, s.y, step); this.onSound('rotate'); this.onChange();
      return;
    }
    this.dir = (this.dir + step + 4) % 4;
    if (this.lastP) this.hover(this.lastP);
    this.onChange();
  }

  // левый верхний угол постройки, чтобы её середина была под курсором
  anchor(type, wx, wy) { const s = sizeOf(type); return [Math.round(wx - s / 2), Math.round(wy - s / 2)]; }

  check(type, x, y) {
    const chk = this.world.canPlace(type, x, y);
    if (!chk.ok && chk.craft) {
      if (this.crafting(type)) return { ok: false, why: 'ещё крафтится, секунду' };
      return { ok: false, why: 'нет в запасах — ' + (this.touch ? 'скрафти в «Крафте»' : 'скрафти: E') };
    }
    if (!chk.ok) return chk;
    const s = sizeOf(type);
    if (!this.eng.reaches(x, y, s)) return { ok: false, why: 'далеко, подойди ближе' };
    if (type !== 'belt' && this.eng.overlaps(x, y, s)) return { ok: false, why: 'тут стоит инженер, отойди' };
    return { ok: true };
  }

  hover(p) {
    this.lastP = p;
    if (!p) { this.ren.ghost = null; this.hoverEnt = null; return; }
    const x = Math.floor(p[0]), y = Math.floor(p[1]);
    if (!this.tool) { this.ren.ghost = null; this.hoverEnt = this.world.entAt(x, y); return; }
    this.hoverEnt = null;
    if (this.tool === 'remove') {
      const e = this.world.entAt(x, y);
      this.ren.ghost = { type: 'remove', x, y, ok: !!e && e.type !== 'hub' && this.eng.reaches(e.x, e.y, e.w) };
      return;
    }
    const [ax, ay] = this.anchor(this.tool, ...p), c = this.check(this.tool, ax, ay);
    this.ren.ghost = { type: this.tool, x: ax, y: ay, dir: this.autoDir(this.tool, ax, ay, this.dir), ok: c.ok, why: c.why };
  }

  // Манипулятор сам разворачивается, если сзади пусто, а спереди есть откуда брать:
  // ставишь его рядом с лентой — он берёт с ленты. Если заняты обе стороны, решает игрок (R).
  autoDir(type, x, y, dir) {
    if (type !== 'inserter') return dir;
    const [dx, dy] = DIRS[dir], w = this.world;
    const useful = e => e && e.type !== 'inserter' && e.type !== 'pole';
    const back = w.entAt(x - dx, y - dy), front = w.entAt(x + dx, y + dy);
    // между лентой и складом (ящиком) — кладёт с ленты в склад: так обычно и нужно
    const sink = n => n && (n.type === 'hub' || n.type === 'chest');
    const at = d => w.entAt(x + DIRS[d][0], y + DIRS[d][1]);
    // между печью и складом — так же: вынимает из печи прямо в склад
    const src = n => n && (n.type === 'belt' || n.type === 'furnace');
    for (const d of [dir, (dir + 1) % 4, (dir + 2) % 4, (dir + 3) % 4]) if (sink(at(d)) && src(at((d + 2) % 4))) return d;
    if (useful(back)) return dir;
    if (useful(front)) return (dir + 2) % 4;
    // ни сзади, ни спереди ничего: если рядом ровно одна постройка — встаём к ней спиной
    const around = [0, 1, 2, 3].filter(d => useful(w.entAt(x + DIRS[d][0], y + DIRS[d][1])));
    return around.length === 1 ? (around[0] + 2) % 4 : dir;
  }

  // ---------- мазок: нажал с постройкой в руке и ведёт ----------
  strokeStart(p) {
    if (this.tool === 'remove') { this.startDismantle(Math.floor(p[0]), Math.floor(p[1]), false); return; }
    const a = this.anchor(this.tool, ...p);
    // own — клетки, которые этот мазок поставил сам: чужие ленты по дороге он не крутит
    this.stroke = { last: a, own: new Set([a + '']) };
    this.act(a[0], a[1], this.autoDir(this.tool, a[0], a[1], this.dir), true);
  }
  strokeMove(p) {
    if (this.tool === 'remove') { this.dragDismantle(p, false); return; }
    const s = this.stroke; if (!s || s.done) return;
    if (sizeOf(this.tool) !== 1) return; // большие постройки — по одной за нажатие
    const t = this.anchor(this.tool, ...p);
    // идём от прошлой клетки к новой по одной, сначала по длинной оси
    while (t[0] !== s.last[0] || t[1] !== s.last[1]) {
      const dx = t[0] - s.last[0], dy = t[1] - s.last[1];
      const st = Math.abs(dx) >= Math.abs(dy) ? [Math.sign(dx), 0] : [0, Math.sign(dy)];
      const a = s.last, b = [a[0] + st[0], a[1] + st[1]], dir = DIR_OF(...st);
      if (this.tool === 'belt') {
        // лента поворачивает за пальцем: прошлая клетка смотрит на новую
        this.dir = dir;
        const ea = this.world.entAt(...a), eb = this.world.entAt(...b);
        if (ea && ea.type === 'belt' && s.own.has(a + '')) this.world.setDir(ea, dir);
        // довёл до уже лежащей ленты — прошлая клетка смотрит в неё, а её не трогаем
        // и на этом мазок кончается: пересечь ленту нельзя
        if (eb && eb.type === 'belt' && !s.own.has(b + '')) { s.done = true; return; }
        this.act(b[0], b[1], dir, false); s.own.add(b + '');
      } else this.act(b[0], b[1], this.dir, false);
      s.last = b;
    }
  }
  strokeEnd() { this.stroke = null; }

  act(x, y, dir, first) {
    const e = this.world.entAt(x, y);
    if (e && this.tool === 'belt' && e.type === 'belt') { this.world.setDir(e, dir); this.onChange(); return e; }
    const chk = this.check(this.tool, x, y);
    if (!chk.ok) {
      if (first || chk.why !== 'место занято') this.onToast(chk.why, true);
      return;
    }
    const n = this.world.place(this.tool, x, y, dir);
    const s = sizeOf(this.tool);
    this.ren.puff(x + s / 2 - 0.5, y + s / 2 - 0.5, '#fff8e8', 6 + s * 4);
    this.onSound('build');
    if (this.ren.sel) this.ren.sel = null;
    // кончились в запасах — рука пустеет, как в жанре
    if (!this.world.has(this.tool) && !this.crafting(this.tool)) { this.onToast(`${itemName(this.tool)}: кончились`); this.tool = null; this.ren.ghost = null; this.ren.showGrid = false; this.stroke = null; }
    this.onChange();
    return n;
  }

  // ---------- разборка: держишь — постройка трясётся и разбирается, потом уходит в запасы ----------
  startDismantle(x, y, hold) {
    const e = this.world.entAt(x, y);
    if (!e) return false;
    if (e.type === 'hub') { this.onToast('склад не разбирается', true); return false; }
    if (!this.eng.reaches(e.x, e.y, e.w)) { this.onToast('далеко, подойди ближе', true); return false; }
    if (this.dis && this.dis.e === e) { this.dis.hold = hold; return true; }
    this.dis = { e, t: 0, hold };
    this.eng.stopMine();
    return true;
  }
  // зажатая кнопка провела по другой постройке — разбираем её
  dragDismantle(p, hold) {
    const e = this.world.entAt(Math.floor(p[0]), Math.floor(p[1]));
    if (!e || e.type === 'hub') { if (this.dis && this.dis.hold) this.dis = null; return; }
    if (!this.dis || this.dis.e !== e) this.startDismantle(e.x, e.y, hold);
  }
  stopDismantle() { this.rdis = false; if (this.dis && this.dis.hold) this.dis = null; }
  tick(dt) {
    const d = this.dis; if (!d) return;
    const e = d.e;
    if (!this.world.ents.has(e.id) || !this.eng.reaches(e.x, e.y, e.w)) { this.dis = null; return; }
    d.t += dt / disTime(e);
    if (d.t >= 1) { this.dis = null; this.removeAt(e.x, e.y); }
  }

  removeAt(x, y, loud = true) {
    const e = this.world.entAt(x, y);
    if (!e) return false;
    if (e.type === 'hub') { if (loud) this.onToast('склад не разбирается', true); return false; }
    if (!this.eng.reaches(e.x, e.y, e.w)) { if (loud) this.onToast('далеко, подойди ближе', true); return false; }
    this.world.remove(x, y);
    this.ren.puff(e.x + e.w / 2 - 0.5, e.y + e.h / 2 - 0.5, '#c08a55', 10 + e.w * 4);
    this.ren.floatItem?.(e.type, e.x + e.w / 2 - 0.5, e.y + e.h / 2 - 0.5);
    if (this.ren.sel === e) this.ren.sel = null;
    this.onSound('remove');
    this.onChange();
    return true;
  }

  // ---------- без постройки в руке ----------
  // Нажал на поле. Постройка — открыть карточку. Руда и дерево: пальцем — копать (кнопкой не зажать),
  // мышью — как в жанре, копают правой кнопкой, левая только подсказывает это.
  press(p, mouse) {
    const x = Math.floor(p[0]), y = Math.floor(p[1]);
    const e = this.world.entAt(x, y);
    if (e) { this.ren.sel = this.ren.sel === e ? null : e; this.onChange(); return 'sel'; }
    this.ren.sel = null;
    if (this.world.resAt(x, y) && mouse) { this.onToast('копать — правая кнопка, держи её'); this.onChange(); return null; }
    if (this.world.resAt(x, y)) return this.mineAt(x, y, false);
    this.eng.stopMine();
    this.onChange();
    return null;
  }
  // начать копать клетку; hold — копает, пока держишь правую кнопку
  mineAt(x, y, hold) {
    const r = this.eng.mineAt(x, y);
    if (!r.ok) { if (r.why) this.onToast(r.why, true); this.onChange(); return null; }
    this.holdMine = hold;
    this.onSound('mine');
    this.onChange();
    return 'mine';
  }
  // кнопку отпустили: разборка и добыча правой кнопкой останавливаются
  release() {
    this.stopDismantle();
    if (!this.holdMine) return;
    this.eng.stopMine();
    this.holdMine = false;
  }
  // зажатая кнопка мыши провели по другой руде — копаем её
  drag(p) {
    if (!this.holdMine) return;
    const x = Math.floor(p[0]), y = Math.floor(p[1]), m = this.eng.mine;
    if (m && (m.x !== x || m.y !== y) && this.world.resAt(x, y) && !this.world.entAt(x, y)) this.eng.mineAt(x, y);
  }
  // правая кнопка: по постройке — разбирать, пока держишь; по руде и дереву — копать, пока держишь
  rightDown(p) {
    const x = Math.floor(p[0]), y = Math.floor(p[1]);
    // кнопка зажата на постройке — дальше мазок разбирает всё, по чему проведёшь
    if (this.world.entAt(x, y)) { this.rdis = true; this.startDismantle(x, y, true); return 'dis'; }
    if (this.world.resAt(x, y)) return this.mineAt(x, y, true);
    return null;
  }
  rightMove(p) {
    if (this.rdis) this.dragDismantle(p, true);
    else this.drag(p);
  }

  // ---------- руками ----------
  near(e) { return this.eng.reaches(e.x, e.y, e.w, ENG.buildReach); }
  // положить в печь руду из запасов
  feedOre(e, quiet) {
    if (!this.near(e)) { this.onToast('далеко, подойди ближе', true); return 0; }
    const k = e.inK || Object.keys(SMELT).find(r => this.world.has(r));
    if (!k || !this.world.has(k)) { if (!quiet) this.onToast('нет руды в запасах', true); return 0; }
    let n = 0;
    while (this.world.has(k) && this.world.accept(e, k, null, true)) { this.world.stock[k]--; n++; }
    if (n || !quiet) this.onToast(n ? `положил: ${itemName(k)} ${n}` : 'печь полна', !n);
    this.onChange();
    return n;
  }
  // Ctrl+щелчок, быстрый перенос как в жанре: забрать готовое (печь, ящик), а печи без руды — положить руду.
  fastTransfer(e) {
    if (!e || !['chest', 'furnace'].includes(e.type)) return 0;
    if (!this.near(e)) { this.onToast('далеко, подойди ближе', true); return 0; }
    let n = 0;
    if (e.type === 'chest' || e.outN > 0) n += this.takeOut(e, true);
    if (e.type === 'furnace' && !e.inN && Object.keys(SMELT).some(r => this.world.has(r))) n += this.feedOre(e, true);
    if (!n) this.onToast('нечего переносить', true);
    return n;
  }
  // F: подобрать предметы с земли и с лент рядом с инженером
  pickup() {
    const w = this.world, ex = this.eng.x, ey = this.eng.y, got = {};
    let n = 0;
    for (let y = Math.floor(ey - 1.5); y <= ey + 1.5; y++) for (let x = Math.floor(ex - 1.5); x <= ex + 1.5; x++) {
      if (Math.hypot(x + 0.5 - ex, y + 0.5 - ey) > 1.6) continue;
      const k = w.groundAt(x, y);
      if (k) { w.pickGround(x, y); w.add(k, 1); got[k] = (got[k] || 0) + 1; n++; }
      const b = w.entAt(x, y);
      if (b && b.type === 'belt') for (const lane of b.lanes) while (lane.length) { const a = lane.pop(); w.add(a.k, 1); got[a.k] = (got[a.k] || 0) + 1; n++; }
    }
    this.onToast(n ? 'подобрал: ' + Object.entries(got).map(([k, v]) => `${itemName(k)} ${v}`).join(', ') : 'рядом ничего не лежит', !n);
    if (n) this.onChange();
    return n;
  }
  // Q с пустой рукой над постройкой — взять в руку такую же (пипетка), с постройкой в руке — убрать её
  pipette() {
    if (this.tool) { this.setTool(this.tool); return; }
    const p = this.lastP, e = p && this.world.entAt(Math.floor(p[0]), Math.floor(p[1]));
    if (e && e.type !== 'hub') { this.setTool(e.type); this.dir = e.dir; if (this.lastP) this.hover(this.lastP); }
  }
  // забрать готовое из печи или всё из ящика к себе в запасы
  takeOut(e, quiet) {
    if (!this.near(e)) { this.onToast('далеко, подойди ближе', true); return 0; }
    let n = 0, k;
    const took = (this.world.took ||= {});
    while ((k = this.world.take(e, () => true))) { this.world.add(k, 1); took[k] = (took[k] || 0) + 1; n++; }
    if (n || !quiet) this.onToast(n ? `забрал: ${n}` : 'внутри пусто', !n);
    this.onChange();
    return n;
  }
}
