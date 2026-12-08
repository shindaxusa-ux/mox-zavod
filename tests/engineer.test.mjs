// Инженер, действия игрока и обучение: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World, outTile } from '../src/sim.js';
import { Engineer, ENG } from '../src/engineer.js';
import { Game } from '../src/game.js';
import { Tasks, TASKS } from '../src/tasks.js';
import { DIRS } from '../src/data.js';

const R = 0, D = 1, U = 3;
const RICH = { iron: 100, belt: 100, drill: 10, inserter: 10, furnace: 10, chest: 10 };
const flat = (stock = RICH) => new World({ w: 30, h: 16, empty: true, stock, power: 'free' });
// заглушка отрисовки: игре нужны только эти поля
const fakeRen = () => ({ ghost: null, sel: null, showGrid: false, puff() {} });
const setup = (w, x = 5.5, y = 5.5) => { const e = new Engineer(w); e.x = x; e.y = y; const g = new Game(w, fakeRen(), e); return { e, g }; };
const tick = (e, g, sec) => { for (let i = 0; i < Math.round(sec * 60); i++) { e.tick(1 / 60); e.w.tick(1 / 60); g.tick(1 / 60); } };

// вести инженера к точке, как игрок клавишами: по прямой, пока не подойдёт
function walkTo(e, x, y, near = 0.3, maxSec = 20) {
  for (let i = 0; i < maxSec * 60; i++) {
    const dx = x - e.x, dy = y - e.y, d = Math.hypot(dx, dy);
    if (d <= near) { e.setMove(0, 0); return true; }
    e.setMove(dx / d, dy / d); e.tick(1 / 60); e.w.tick(1 / 60);
  }
  e.setMove(0, 0);
  return false;
}

test('инженер идёт туда, куда ведёт игрок, с заданной скоростью', () => {
  const w = flat(), { e } = setup(w);
  e.setMove(1, 0); e.run(1);
  assert.ok(Math.abs(e.x - (5.5 + ENG.speed)) < 0.05, `x=${e.x}`);
  assert.equal(e.state, 'walk');
  e.setMove(3, 4); assert.ok(Math.abs(Math.hypot(e.mx, e.my) - 1) < 1e-9, 'по диагонали не быстрее');
  e.setMove(0, 0); e.run(0.1);
  assert.equal(e.state, 'idle');
});

test('сквозь постройки и деревья не проходит, по ленте проходит и она его везёт', () => {
  const w = flat(), { e } = setup(w, 2.5, 5.5);
  w.place('chest', 5, 5);
  e.setMove(1, 0); e.run(2);
  assert.ok(e.x <= 5 - ENG.radius + 1e-6, `упёрся в ящик, x=${e.x}`);
  const w1 = flat(), s1 = setup(w1, 2.5, 9.5);
  w1.setRes(6, 9, 'tree');
  s1.e.setMove(1, 0); s1.e.run(2);
  assert.ok(s1.e.x <= 6 - ENG.radius + 1e-6, `упёрся в дерево, x=${s1.e.x}`);
  const w2 = flat(), s2 = setup(w2, 2.5, 8.5);
  for (let x = 2; x < 12; x++) w2.place('belt', x, 8, R);
  s2.e.run(2);
  assert.ok(s2.e.x > 4.5, `лента тащит стоящего, x=${s2.e.x}`);
});

test('руками: руда даёт руду, дерево — четыре бревна и исчезает', () => {
  const w = flat({}), { e } = setup(w, 4.5, 6.5);
  w.setRes(4, 4, 'iron_ore'); w.setRes(20, 4, 'coal'); w.setRes(6, 6, 'tree');
  assert.equal(e.mineAt(20, 4).ok, false, 'далеко');
  assert.equal(e.mineAt(7, 7).ok, false, 'на песке нечего копать');
  assert.ok(e.mineAt(4, 4).ok);
  e.run(4.05);
  assert.equal(w.stock.iron_ore, 2, 'штука за две секунды, как в жанре; руда остаётся рудой — её плавят в печи');
  e.setMove(0, 1); e.tick(1 / 60); e.setMove(0, 0);
  assert.equal(e.mine, null, 'пошёл — бросил копать');
  assert.ok(e.mineAt(6, 6).ok);
  e.run(1.25);
  assert.equal(w.stock.wood, 4);
  assert.equal(w.resAt(6, 6), null, 'дерево срублено');
  assert.equal(e.mine, null);
});

test('ставит только в пределах досягаемости, не на себя и только то, что есть в запасах', () => {
  const w = flat(), { g } = setup(w, 3.5, 3.5);
  g.setTool('chest');
  assert.equal(g.check('chest', 25, 3).why, 'далеко, подойди ближе');
  assert.equal(g.check('chest', 3, 3).why, 'тут стоит инженер, отойди');
  assert.ok(g.check('belt', 3, 3).ok, 'ленту под ноги можно');
  g.strokeStart([6.5, 3.5]);
  assert.equal(w.entAt(6, 3)?.type, 'chest', 'стоит сразу, без очереди');
  assert.equal(w.stock.chest, 9);
  const w2 = flat({ iron: 0 }), s2 = setup(w2, 3.5, 3.5);
  assert.match(s2.g.check('chest', 6, 3).why, /нет в запасах — скрафти: E/);
});

test('в руке кончились постройки — рука пустеет; пустой слот сам ставит крафт', () => {
  const w = flat({ chest: 1, wood: 3 }), { g, e } = setup(w, 3.5, 3.5);
  g.setTool('chest');
  g.strokeStart([6.5, 3.5]); g.strokeEnd();
  assert.equal(g.tool, null, 'ящиков больше нет');
  g.setTool('chest');
  assert.equal(w.craftQ.length, 1, 'ящик поставлен в крафт');
  tick(e, g, 0.6);
  assert.equal(w.stock.chest, 1);
});

test('большая постройка встаёт серединой под курсор', () => {
  const w = flat(), { g } = setup(w, 3.5, 3.5);
  g.setTool('furnace');
  assert.deepEqual(g.anchor('furnace', 8.1, 6.2), [7, 5]);
  g.strokeStart([8.1, 6.2]);
  assert.equal(w.entAt(8, 6)?.type, 'furnace');
  assert.equal(w.entAt(7, 5)?.type, 'furnace');
});

test('мазок ленты поворачивает за пальцем', () => {
  const w = flat(), { g } = setup(w, 3.5, 3.5);
  g.setTool('belt');
  g.strokeStart([5.5, 5.5]); g.strokeMove([7.5, 5.5]); g.strokeMove([7.5, 7.5]); g.strokeEnd();
  assert.deepEqual([5, 6, 7].map(x => w.entAt(x, 5)?.dir), [R, R, D]);
  assert.equal(w.entAt(7, 7)?.dir, D);
  assert.equal(w.stock.belt, 100 - 5);
});

test('разборка: держишь — идёт время, отпустил раньше — постройка цела; готово — вернулась в запасы', () => {
  const w = flat(), { e, g } = setup(w, 3.5, 3.5);
  const f = w.place('furnace', 6, 3); for (let i = 0; i < 3; i++) w.accept(f, 'iron_ore', null, true);
  g.rightDown([6.5, 3.5]);
  tick(e, g, 0.3);
  assert.ok(g.dis && g.dis.t > 0.3 && g.dis.t < 0.6, 'идёт разборка');
  g.release();
  assert.equal(g.dis, null, 'отпустил — бросил');
  tick(e, g, 1);
  assert.equal(w.entAt(6, 3), f, 'печь на месте');
  g.rightDown([6.5, 3.5]);
  tick(e, g, 0.75);
  assert.equal(w.entAt(6, 3), null, 'разобрана');
  assert.equal(w.stock.furnace, 10);
  assert.equal((w.stock.iron_ore || 0) + (w.stock.iron || 0) - 100 >= 2, true, 'руда из печи вернулась');
  // мазок правой кнопкой по лентам разбирает одну за другой
  for (let x = 5; x < 9; x++) w.place('belt', x, 7, R);
  g.rightDown([5.5, 7.5]); tick(e, g, 0.3);
  g.rightMove([6.5, 7.5]); tick(e, g, 0.3);
  assert.equal(w.entAt(5, 7), null); assert.equal(w.entAt(6, 7), null);
  g.release();
});

test('печь: руду руками, слитки забрать; Ctrl+щелчок — быстрый перенос', () => {
  const w = flat({ ...RICH, iron_ore: 4 }), { g } = setup(w, 3.5, 3.5);
  const f = w.place('furnace', 5, 5);
  assert.equal(g.feedOre(f), 4);
  w.run(7);
  assert.equal(f.outN, 4);
  const before = w.stock.iron;
  assert.equal(g.takeOut(f), 4);
  assert.equal(w.stock.iron, before + 4);
  assert.equal(w.took.iron, 4);
  w.add('iron_ore', 3);
  assert.equal(g.fastTransfer(f), 3, 'пустой печи — руду');
  w.run(6);
  assert.equal(g.fastTransfer(f), 3, 'забрать готовое');
  const i = w.place('inserter', 8, 3, R);
  assert.equal(g.fastTransfer(i), 0, 'манипулятору переносить нечего');
});

test('мазок до лежащей ленты не крутит её, а подводит сбоку', () => {
  const w = flat(), { g } = setup(w, 3.5, 3.5);
  for (let x = 2; x < 9; x++) w.place('belt', x, 7, R);
  g.setTool('belt');
  g.strokeStart([5.5, 4.5]); g.strokeMove([5.5, 7.5]); g.strokeMove([5.5, 8.5]); g.strokeEnd();
  assert.equal(w.entAt(5, 7).dir, R, 'основная линия осталась как была');
  assert.equal(w.entAt(5, 6).dir, D, 'новая лента смотрит в неё');
  assert.equal(w.entAt(5, 8), null, 'через чужую ленту мазок дальше не кладёт');
});

test('манипулятор сам встаёт спиной к ленте; R без постройки крутит то, что под курсором', () => {
  const w = flat(), { g } = setup(w, 3.5, 3.5);
  w.place('belt', 8, 5, R);
  assert.equal(g.autoDir('inserter', 8, 6, R), D, 'под лентой — смотрит вниз, берёт с ленты');
  assert.equal(g.autoDir('inserter', 8, 4, D), U, 'лента впереди — разворот');
  assert.equal(g.autoDir('belt', 8, 6, U), U, 'ленту не трогает');
  const ins = w.place('inserter', 5, 5, R);
  g.hover([5.5, 5.5]); g.rotate();
  assert.equal(ins.dir, D, 'поставленный манипулятор повернулся');
});

test('у каждого задания есть текст для мыши и для пальца', () => {
  for (const t of TASKS) { assert.ok(t.pc && t.touch, t.id); }
});

// Обучение целиком на настоящей стартовой карте: всё делается так, как делал бы игрок
test('обучение проходится от начала до конца на стартовой карте', () => {
  const w = new World(), { e, g } = setup(w, 0, 0);
  e.x = w.hub.x + 1.5; e.y = w.hub.y + 3.7;
  const t = new Tasks(w, e);
  const step = sec => { tick(e, g, sec); t.update(); };
  const go = (x, y, near) => assert.ok(walkTo(e, x, y, near), `дошёл до ${x.toFixed(1)},${y.toFixed(1)}, стоит на ${e.x.toFixed(1)},${e.y.toFixed(1)}`);
  const mark = () => { t.mc = null; return t.mark(); };
  // копать руками клетку у стрелки, пока не наберётся n штук
  const dig = (m, k, n) => {
    go(m.x + 0.5, m.y + 1.9, 0.4);
    assert.ok(e.mineAt(m.x, m.y).ok);
    for (let s = 0; s < 120 && (w.stock[k] || 0) < n; s++) step(1);
    e.stopMine();
    assert.ok(w.stock[k] >= n, `${k}: ${w.stock[k]}`);
  };

  // 1. бур на железо
  assert.equal(t.cur.id, 'drill');
  const spot = t.mark();
  go(spot.x + 1, spot.y + 3, 0.4);
  g.setTool('drill'); g.strokeStart([spot.x + 1, spot.y + 1]); g.strokeEnd();
  const d = w.entAt(spot.x, spot.y);
  assert.equal(d?.type, 'drill'); step(0.1);
  assert.equal(t.cur.id, 'furnace');

  // 2. печь там, куда сбрасывает бур
  const fs = t.mark();
  assert.equal(fs.s, 2);
  g.setTool('furnace'); g.strokeStart([fs.x + 1, fs.y + 1]); g.strokeEnd();
  const f = w.front(d);
  assert.equal(f?.type, 'furnace', 'бур смотрит в печь'); step(0.1);
  assert.equal(t.cur.id, 'power');

  // столб у стрелки; столбов нет — рубим дерево и крафтим
  const pole = m => {
    if (!w.has('pole')) {
      const tr = nearestRes(w, 'tree', e);
      dig(tr, 'wood', 1);
      assert.ok(g.craft('pole', Infinity).ok); step(1.5);
    }
    go(m.x + 0.5, m.y + 0.5, 2.5);
    g.setTool('pole'); g.strokeStart([m.x + 0.5, m.y + 0.5]); g.strokeEnd();
    if (g.tool) g.setTool(g.tool);
    assert.equal(w.entAt(m.x, m.y)?.type, 'pole', `столб на ${m.x},${m.y}`);
    step(0.2);
  };
  // электростанции нечего жечь — стрелка на уголь, копаем
  const fuelUp = () => { if (w.fuelLeft() < 1) { const m = mark(); assert.equal(w.resAt(m.x, m.y), 'coal', 'стрелка на угле'); dig(m, 'coal', 6); } };

  // 3. ток: столб у стрелки, пока бур и печь не в сети
  for (let i = 0; i < 4 && t.cur.id === 'power'; i++) pole(mark());
  assert.equal(t.cur.id, 'take', 'бур и печь получили ток');
  assert.ok(w.wires.length >= 1, 'провод от склада');

  // 4. железо из печи (Ctrl+щелчок). Пока плавится — копаем уголь правой кнопкой, это топливо склада
  const c = nearestRes(w, 'coal', [e.x, e.y]);
  go(c.x + 0.5, c.y + 1.9, 0.4);
  assert.equal(g.rightDown([c.x + 0.5, c.y + 0.5]), 'mine');
  const coal0 = w.stock.coal || 0;
  step(6);
  g.release();
  assert.equal(e.mine, null, 'отпустил кнопку — бросил копать');
  assert.ok((w.stock.coal || 0) > coal0 - 3, 'уголь копается в запасы склада');
  go(f.x + 1, f.y + 3.2, 0.4);
  for (let s = 0; s < 80 && t.cur.id === 'take'; s += 5) { step(5); if (f.outN) g.fastTransfer(f); step(0.1); }
  assert.equal(t.cur.id, 'craft', `забрал ${w.took?.iron}`);

  // 5. крафт: 2 манипулятора и 10 лент
  assert.ok(g.craft('inserter', 2));
  assert.ok(g.craft('belt', 5));
  step(9);
  assert.equal(t.cur.id, 'out', `в запасах: ${JSON.stringify(w.stock)}`);

  // 6. манипулятор у стрелки; если без тока — столб
  const os = t.mark();
  go(os.x + 0.5, os.y + 2.5, 0.4);
  g.setTool('inserter'); g.dir = R; g.strokeStart([os.x + 0.5, os.y + 0.5]); g.strokeEnd();
  const ins = w.entAt(os.x, os.y);
  assert.equal(w.back(ins), f, 'встал спиной к печи');
  step(0.2);
  for (let i = 0; i < 3 && t.cur.id === 'out'; i++) pole(mark());
  assert.equal(t.cur.id, 'belt');

  // ведём ленту по подсказкам на земле, как игрок: мазком от стрелки; на синюю клетку — манипулятор
  const layPlan = () => {
    const m = mark();
    assert.ok(m && m.path, 'стрелка с дорогой: ' + JSON.stringify(m));
    const belts = m.path.filter(p => !p.ins), hub = m.path.find(p => p.ins);
    const needB = belts.length + 1 - (w.stock.belt || 0), needI = hub && !w.has('inserter') ? 1 : 0;
    if (needB > 0 || needI) {
      const crafts = Math.max(0, Math.ceil(needB / 2));
      for (let s = 0; s < 300 && (w.stock.iron || 0) < crafts * 3 + needI * 6 + 3; s += 2) { fuelUp(); step(2); }
      if (crafts) assert.ok(g.craft('belt', crafts).ok !== false);
      if (needI) assert.ok(g.craft('inserter'));
      step(crafts * 0.6 + 4);
    }
    if (belts.length) {
      const [b0] = belts;
      go(b0.x + 0.5, b0.y + 0.5, 2.5);
      g.setTool('belt'); g.dir = b0.dir; g.strokeStart([b0.x + 0.5, b0.y + 0.5]);
      for (const q of belts.slice(1)) { if (Math.hypot(q.x - e.x, q.y - e.y) > 5) go(q.x + 0.5, q.y + 0.5, 1.5); g.strokeMove([q.x + 0.5, q.y + 0.5]); }
      const last = belts[belts.length - 1];
      // дорога кончается чужой лентой — довести мазок до неё, последняя клетка повернёт в неё
      if (!hub) g.strokeMove([last.x + DIRS[last.dir][0] + 0.5, last.y + DIRS[last.dir][1] + 0.5]);
      g.strokeEnd(); if (g.tool) g.setTool(g.tool);
      for (const q of belts) assert.equal(w.entAt(q.x, q.y)?.type, 'belt', `лента на ${q.x},${q.y}`);
    }
    if (hub) {
      go(hub.x + 0.5, hub.y + 0.5, 2.5);
      g.setTool('inserter'); g.strokeStart([hub.x + 0.5, hub.y + 0.5]); g.strokeEnd(); if (g.tool) g.setTool(g.tool);
      assert.equal(w.front(w.entAt(hub.x, hub.y)), w.hub, 'манипулятор сам встал лицом к складу');
    }
    step(0.3);
  };

  // 7. лента по подсказкам на земле и манипулятор у склада
  const bs = t.mark();
  assert.deepEqual([bs.x, bs.y], outTile(ins), 'стрелка перед манипулятором');
  layPlan();
  for (let s = 0; s < 120 && t.cur.id === 'belt'; s += 2) { fuelUp(); if (mark()?.path) layPlan(); step(2); }
  assert.equal(t.cur.id, 'coaldrill', `привезли ${w.delivered.iron || 0} железа`);

  // 8. угольный бур: камень руками, бур крафтится сам при выборе, ставится на уголь; ток — столбом
  const st = t.mark();
  assert.equal(w.resAt(st.x, st.y), 'stone', 'стрелка на камне');
  dig(st, 'stone', 5);
  const cs = mark();
  assert.equal(cs.s, 2);
  for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) assert.equal(w.resAt(cs.x + i, cs.y + j), 'coal');
  go(cs.x + 1, cs.y + 3.2, 0.4);
  g.setTool('drill'); step(5);
  assert.ok(w.has('drill'), `бур скрафтился, запасы ${JSON.stringify(w.stock)}`);
  g.dir = w.hub.y > cs.y ? D : U;               // смотрит в сторону склада
  g.strokeStart([cs.x + 1, cs.y + 1]); g.strokeEnd();
  if (g.tool) g.setTool(g.tool);
  const cd = w.entAt(cs.x, cs.y);
  assert.equal(cd?.res, 'coal');
  step(0.2);
  for (let i = 0; i < 3 && t.cur.id === 'coaldrill'; i++) pole(mark());
  assert.equal(t.cur.id, 'coalbelt');

  // 9. лента от угольного бура по подсказкам: к складу или сбоку в железную ленту
  const m9 = mark();
  assert.deepEqual([m9.x, m9.y], outTile(cd), 'стрелка перед угольным буром');
  layPlan();
  for (let s = 0; s < 120 && t.cur.id === 'coalbelt'; s += 2) { fuelUp(); if (mark()?.path) layPlan(); step(2); }
  assert.equal(t.cur.id, 'order', `угля привезли ${w.delivered.coal || 0}, бур ${w.stateOf(cd)}`);

  // 10. большой заказ: завод работает сам, уголь едет на склад; при нужде — столб или уголь руками
  for (let s = 0; s < 600 && t.cur.id === 'order'; s += 5) {
    fuelUp();
    const m = mark();
    if (m && m.s === 1 && !w.resAt(m.x, m.y) && !w.entAt(m.x, m.y)) pole(m);
    step(5);
  }
  assert.equal(t.cur.id, 'free', `железа ${w.delivered.iron}, угля в запасах ${w.stock.coal}, сожжено ${w.burned.coal}`);
});

// ближайшая к точке свободная клетка ресурса r
function nearestRes(w, r, from) {
  const [fx, fy] = Array.isArray(from) ? from : [from.x, from.y];
  let best = null, bd = Infinity;
  for (let y = 0; y < w.h; y++) for (let x = 0; x < w.w; x++) {
    if (w.resAt(x, y) !== r || w.entAt(x, y)) continue;
    const dd = Math.hypot(x + 0.5 - fx, y + 0.5 - fy);
    if (dd < bd) { bd = dd; best = { x, y, s: 1 }; }
  }
  return best;
}

// путь по свободным клеткам от a до b (поиск в ширину), клетку avoid обходит
function pathTo(w, a, b, avoid) {
  const key = (x, y) => x + ',' + y, prev = new Map([[key(...a), null]]), q = [a];
  const ok = (x, y) => w.inside(x, y) && !w.entAt(x, y) && !w.treeAt(x, y) && !(avoid && x === avoid[0] && y === avoid[1]);
  while (q.length) {
    const [x, y] = q.shift();
    if (x === b[0] && y === b[1]) {
      const out = [];
      for (let p = b; p; p = prev.get(key(...p))) out.unshift(p);
      return out;
    }
    for (const [dx, dy] of DIRS) {
      const nx = x + dx, ny = y + dy;
      if (prev.has(key(nx, ny)) || !ok(nx, ny)) continue;
      prev.set(key(nx, ny), [x, y]); q.push([nx, ny]);
    }
  }
  return null;
}

test('стрелка не прыгает, пока руда едет, и ведёт по шагам «манипулятор → лента»', () => {
  const w = flat({ ...RICH, coal: 20 }), e = new Engineer(w); e.x = 10; e.y = 12;
  w.placeHub(24, 4);
  for (const [x, y] of [[2, 6], [3, 6], [2, 7], [3, 7]]) w.setRes(x, y, 'iron_ore');
  w.place('drill', 2, 6, R);
  const f = w.place('furnace', 4, 5);
  const t = new Tasks(w, e); t.i = TASKS.findIndex(x => x.id === 'out');
  const g = new Game(w, fakeRen(), e);
  const m1 = t.mark();
  for (let i = 0; i < 8; i++) { w.run(0.5); assert.deepEqual(t.mark(), m1, 'стоит на месте'); }
  e.x = m1.x + 0.5; e.y = m1.y + 2.5;
  g.setTool('inserter'); g.strokeStart([m1.x + 0.5, m1.y + 0.5]);
  const ins = w.entAt(m1.x, m1.y);
  assert.equal(w.back(ins), f, 'встал спиной к печи');
  w.run(0.3); t.update();
  assert.equal(t.cur.id, 'belt');
  const m2 = t.mark();
  assert.deepEqual([m2.x, m2.y], [ins.x + DIRS[ins.dir][0], ins.y + DIRS[ins.dir][1]], 'стрелка на клетке перед манипулятором');
});

// Расстановка как у живого игрока: печь в двух клетках от склада — места на «манипулятор, лента,
// манипулятор» по прямой нет. Стрелка всё равно должна привести к рабочей дороге до склада.
function nearHub(gap) {
  const w = flat({ ...RICH, coal: 20 }), e = new Engineer(w); e.x = 3; e.y = 12;
  w.placeHub(14, 5);
  const fx = 14 - gap - 2;
  for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) w.setRes(fx - 2 + i, 5 + j, 'iron_ore');
  w.place('drill', fx - 2, 5, R);
  const f = w.place('furnace', fx, 5);
  const g = new Game(w, fakeRen(), e);
  const t = new Tasks(w, e); t.i = TASKS.findIndex(x => x.id === 'out');
  // поставить как игрок: инженер рядом, постройка с автоповоротом
  const put = (tool, x, y, dir = R) => {
    e.x = x + 0.5; e.y = y + 3.5;
    g.setTool(tool); g.dir = dir; g.strokeStart([x + 0.5, y + 0.5]); g.strokeEnd(); if (g.tool) g.setTool(g.tool);
    return w.entAt(x, y);
  };
  return { w, e, g, t, f, put };
}

test('печь в двух клетках от склада: дорога ленты всё равно доводит железо до склада', () => {
  const { w, g, t, f, put } = nearHub(2);
  const m = t.mark();
  assert.ok(m && m.path, 'у стрелки есть дорога: ' + JSON.stringify(m));
  const ins = put('inserter', m.x, m.y);
  assert.equal(w.back(ins), f, 'спиной к печи');
  w.run(0.3); t.update();
  assert.equal(t.cur.id, 'belt');
  const p = t.mark().path, belts = p.filter(q => !q.ins), hub = p.find(q => q.ins);
  assert.ok(hub, 'в конце дороги — клетка под манипулятор');
  for (const q of belts) assert.ok(!w.entAt(q.x, q.y), 'дорога по свободным клеткам');
  assert.ok(!belts.some(q => q.x === hub.x && q.y === hub.y), 'клетка манипулятора не на ленте');
  // ленту мазком по подсказкам
  g.setTool('belt'); g.dir = belts[0].dir; g.strokeStart([belts[0].x + 0.5, belts[0].y + 0.5]);
  for (const q of belts.slice(1)) g.strokeMove([q.x + 0.5, q.y + 0.5]);
  g.strokeEnd(); if (g.tool) g.setTool(g.tool);
  const hi = put('inserter', hub.x, hub.y);
  assert.equal(w.front(hi), w.hub, 'лицом к складу');
  for (let s = 0; s < 60 && t.cur.id === 'belt'; s++) { w.run(1); t.update(); }
  assert.equal(t.cur.id, 'coaldrill', `довезли ${w.delivered.iron || 0}`);
});

test('печь в клетке от склада: манипулятор кладёт прямо в склад, лента не нужна', () => {
  const { w, t, f, put } = nearHub(1);
  const m = t.mark();
  assert.ok(m && m.direct, 'стрелка между печью и складом: ' + JSON.stringify(m));
  assert.match(TASKS[t.i].text(w, m).pc, /лента не нужна/);
  const ins = put('inserter', m.x, m.y, 2);   // игрок держал «влево» — всё равно встаёт лицом к складу
  assert.equal(w.back(ins), f); assert.equal(w.front(ins), w.hub);
  w.run(0.3); t.update();
  assert.equal(t.cur.id, 'belt');
  assert.match(TASKS[t.i].text(w, t.mark()).pc, /лента тут не нужна/);
  for (let s = 0; s < 60 && t.cur.id === 'belt'; s++) { w.run(1); t.update(); }
  assert.equal(t.cur.id, 'coaldrill', `довезли ${w.delivered.iron || 0}`);
});
