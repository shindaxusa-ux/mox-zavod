// Инженер — персонаж игрока. Ходит туда, куда ведёт игрок (клавиши или джойстик), упирается в постройки,
// едет по лентам, копает руками руду рядом с собой. Сам ничего не рисует и не знает про DOM.
import { BAL, DIRS, RESOURCES } from './data.js';

export const ENG = {
  speed: 6,          // клеток в секунду
  radius: 0.3,       // «толщина» инженера для столкновений
  mineReach: 2.7,    // руками достаёт руду на таком расстоянии
  buildReach: 9,     // ставит и сносит постройки на таком расстоянии
  beltPush: 0.8,     // доля скорости ленты, с которой она тащит инженера
};

// сколько длится один удар по клетке: у дерева дольше, зато оно даёт сразу несколько брёвен
export const mineTime = r => RESOURCES[r]?.time || 0.5;

export class Engineer {
  constructor(world) {
    this.w = world;
    const h = world.hub;
    this.x = h ? h.x + 1.5 : world.w / 2;
    this.y = h ? h.y + 3.7 : world.h / 2;
    this.face = Math.PI / 2;  // смотрит «вниз» по карте
    this.mx = 0; this.my = 0; // куда ведёт игрок, длина 0..1
    this.mine = null;         // {x,y} — клетка ручной добычи
    this.work = 0;
    this.state = 'idle';      // idle | walk | mine
    this.mined = 0;
    this.onMine = () => {};   // (item, x, y)
  }

  setMove(mx, my) {
    const d = Math.hypot(mx, my);
    if (d > 1) { mx /= d; my /= d; }
    this.mx = mx; this.my = my;
    if (d > 0.1) this.stopMine(); // пошёл — бросил кирку
  }

  dist(x, y) { return Math.hypot(x - this.x, y - this.y); }
  // достаёт ли до прямоугольника клеток (по его ближайшей точке)
  reaches(x, y, s = 1, r = ENG.buildReach) {
    const nx = Math.max(x, Math.min(this.x, x + s)), ny = Math.max(y, Math.min(this.y, y + s));
    return Math.hypot(nx - this.x, ny - this.y) <= r;
  }
  // задевает ли инженер прямоугольник клеток
  overlaps(x, y, s = 1) {
    const r = ENG.radius;
    return this.x + r > x && this.x - r < x + s && this.y + r > y && this.y - r < y + s;
  }

  mineAt(x, y) {
    if (!RESOURCES[this.w.resAt(x, y)]) return { ok: false, why: '' };
    if (this.w.entAt(x, y)) return { ok: false, why: 'тут стоит постройка' };
    if (!this.reaches(x, y, 1, ENG.mineReach)) return { ok: false, why: 'далеко, подойди ближе' };
    if (!this.mine || this.mine.x !== x || this.mine.y !== y) { this.mine = { x, y }; this.work = 0; }
    return { ok: true };
  }
  stopMine() { this.mine = null; this.work = 0; }

  // ---------- движение ----------
  solid(tx, ty) {
    if (!this.w.inside(tx, ty)) return true;
    const e = this.w.entAt(tx, ty);
    if (this.w.treeAt(tx, ty)) return true;
    return !!e && e.type !== 'belt';
  }
  blocked(px, py) {
    const r = ENG.radius;
    for (let ty = Math.floor(py - r); ty <= Math.floor(py + r - 1e-6); ty++)
      for (let tx = Math.floor(px - r); tx <= Math.floor(px + r - 1e-6); tx++)
        if (this.solid(tx, ty)) return true;
    return false;
  }
  // сдвиг по осям по очереди: упёрся по одной — скользит по другой
  shift(dx, dy) {
    if (dx && !this.blocked(this.x + dx, this.y)) this.x += dx;
    if (dy && !this.blocked(this.x, this.y + dy)) this.y += dy;
  }

  // ---------- такт ----------
  tick(dt) {
    const moving = Math.hypot(this.mx, this.my) > 0.1;
    if (moving) {
      this.shift(this.mx * ENG.speed * dt, this.my * ENG.speed * dt);
      this.face = Math.atan2(this.my, this.mx);
      this.state = 'walk';
    }
    // лента тащит того, кто на ней стоит
    const under = this.w.entAt(Math.floor(this.x), Math.floor(this.y));
    if (under && under.type === 'belt') {
      const [dx, dy] = DIRS[under.dir], v = BAL.beltSpeed * ENG.beltPush * dt;
      this.shift(dx * v, dy * v);
    }
    if (moving) return;

    if (this.mine) {
      const m = this.mine;
      const r = this.w.resAt(m.x, m.y);
      if (!RESOURCES[r] || this.w.entAt(m.x, m.y) || !this.reaches(m.x, m.y, 1, ENG.mineReach)) { this.stopMine(); this.state = 'idle'; return; }
      this.face = Math.atan2(m.y + 0.5 - this.y, m.x + 0.5 - this.x);
      this.state = 'mine';
      this.work += dt;
      if (this.work < mineTime(r)) return;
      this.work -= mineTime(r);
      const R = RESOURCES[r];
      this.w.add(R.item, R.hand);
      this.mined++;
      this.onMine(R.item, m.x, m.y, R.hand);
      // дерево срублено — клетка пустеет, кирка опускается
      if (R.once) { this.w.setRes(m.x, m.y, null); this.stopMine(); }
      return;
    }
    this.state = 'idle';
  }

  run(sec, dt = 1 / 60) { for (let i = 0, n = Math.round(sec / dt); i < n; i++) { this.tick(dt); this.w.tick(dt); } }
}
