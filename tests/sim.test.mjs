// Тесты логики игры без браузера: node --test tests/
// Правила сверены с вики жанра — см. СВЕРКА_С_ЖАНРОМ.md. Топлива у построек нет: ток даёт склад-электростанция.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World, beltItems } from '../src/sim.js';
import { BAL, BUILDINGS, FUEL, POWER } from '../src/data.js';

const R = 0, D = 1, L = 2, U = 3;
// запасы на тест: по 100 каждой постройки и сырья
const RICH = { iron: 1000, belt: 100, drill: 100, inserter: 100, furnace: 100, chest: 100, pole: 100 };
// мир для механик: ток есть везде и даром
function flat(stock = RICH) { return new World({ w: 20, h: 12, empty: true, stock, power: 'free' }); }
// мир с настоящей электросетью
function grid(stock = { ...RICH, coal: 10 }) { return new World({ w: 40, h: 20, empty: true, stock }); }
const ore = (w, x, y, r = 'iron_ore', s = 2) => { for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) w.setRes(x + i, y + j, r); };
const n = b => beltItems(b).length;

// ---------- электросеть ----------

test('склад даёт ток в своей зоне; дальше — только через столбы, провод до 7,5 клетки', () => {
  const w = grid();
  w.placeHub(10, 8);                                   // склад 10–12, 8–10; зона 7–15, 5–13
  const near = w.place('inserter', 14, 9, R);
  const far = w.place('inserter', 20, 9, R);
  w.net();
  assert.equal(near.pow, true, 'в зоне склада');
  assert.equal(far.pow, false, 'вне зоны');
  assert.equal(w.stateOf(far), 'nopower');
  const p1 = w.place('pole', 18, 9);                   // от середины склада (11.5, 9.5) — 7 клеток
  w.net();
  assert.equal(p1.pow, true, 'провод от склада дотянулся');
  assert.equal(far.pow, true, 'столб даёт ток в зоне 5×5');
  assert.equal(w.wires.length, 1);
  const p2 = w.place('pole', 30, 9);                   // от первого столба 12 клеток — не дотянуться
  w.net();
  assert.equal(p2.pow, false);
  assert.equal(w.stateOf(p2), 'nopower');
  w.place('pole', 24, 9); w.net();
  assert.equal(p2.pow, true, 'промежуточный столб замкнул сеть');
  w.remove(18, 9); w.net();
  assert.equal(far.pow, false, 'убрали столб — ток пропал');
  assert.equal(p2.pow, false, 'и дальше по цепочке тоже');
});

test('склад жжёт уголь из запасов: один уголь — на несколько штук руды; кончился — всё стоит', () => {
  const w = grid({ drill: 1, chest: 1, coal: 1 });
  w.placeHub(10, 8);
  ore(w, 13, 5);
  const d = w.place('drill', 13, 5, U);                // в зоне склада; руда падает на (13, 4)
  const c = w.place('chest', 13, 4);
  w.run(60);
  const per = FUEL.coal / BUILDINGS.drill.power;
  assert.equal(c.items.iron_ore, per, `уголь кончился после ${per} штук руды`);
  assert.equal(w.stock.coal, 0);
  assert.equal(w.burned.coal, 1);
  assert.equal(w.stateOf(d), 'nofuel');
  w.add('wood', 1);
  w.run(10);
  assert.equal(c.items.iron_ore, per + FUEL.wood / BUILDINGS.drill.power, 'дерево горит вдвое слабее угля');
});

test('печь тратит тока на штуку вдвое меньше бура; один бур примерно кормит одну печь', () => {
  assert.equal(BUILDINGS.drill.power, BUILDINGS.furnace.power * 2);
  const perDrill = 1 / BAL.drillTime, perFurnace = 1 / BAL.smeltTime;
  assert.ok(perFurnace >= perDrill && perFurnace < perDrill * 1.5, `${perDrill} / ${perFurnace}`);
});

test('крафт столба: дерево и железо, два за раз', () => {
  const w = flat({ wood: 1, iron: 1 });
  assert.ok(w.craft('pole').ok);
  w.run(0.6);
  assert.equal(w.stock.pole, 2);
});

// ---------- механики ----------

test('бур на руде отдаёт руду в ящик; без руды не ставится', () => {
  const w = flat();
  ore(w, 2, 2);
  const d = w.place('drill', 2, 2, R);
  assert.equal(d.w, 2, 'бур 2×2');
  const c = w.place('chest', 4, 2);
  assert.equal(w.place('drill', 8, 6, R), null, 'без руды бур не ставится');
  w.run(10.1);
  assert.equal(c.items.iron_ore, 5, 'одна руда за 2 секунды');
});

test('лента сама в склад не кладёт: предмет стоит на конце', () => {
  const w = flat();
  w.placeHub(10, 4);
  for (let x = 4; x < 10; x++) w.place('belt', x, 5, R);
  w.accept(w.entAt(4, 5), 'iron', null, true);
  w.run(6);
  assert.equal(w.delivered.iron, undefined);
  assert.equal(n(w.entAt(9, 5)), 1, 'железо ждёт на последней клетке');
  assert.equal(w.stateOf(w.entAt(9, 5)), 'jam');
});

test('лента везёт предмет с нужной скоростью, манипулятор кладёт его в склад', () => {
  const w = flat();
  w.placeHub(11, 4);
  for (let x = 4; x < 10; x++) w.place('belt', x, 5, R);
  w.place('inserter', 10, 5, R);
  w.accept(w.entAt(4, 5), 'iron', null, true);
  w.run(2.4);
  assert.equal(w.delivered.iron, undefined, 'за 6 клеток при 2 кл/с предмет ещё в пути');
  w.run(1.5);
  assert.equal(w.delivered.iron, 1);
});

test('на конце ленты предметы копятся и не пропадают; бур кладёт на одну дорожку', () => {
  const w = flat();
  ore(w, 1, 3, 'coal');
  const d = w.place('drill', 1, 3, R);
  for (let x = 3; x < 6; x++) w.place('belt', x, 3, R);
  w.run(60);
  const on = [3, 4, 5].reduce((s, x) => s + n(w.entAt(x, 3)), 0);
  assert.equal(on, d.made, 'всё добытое лежит на лентах');
  assert.ok(on >= 10 && on <= 13, `дорожка забита, предметов ${on}`);
  assert.equal([3, 4, 5].reduce((s, x) => s + w.entAt(x, 3).lanes[0].length, 0), 0, 'вторая дорожка свободна');
  assert.equal(d.st, 'jam', 'бур стоит, когда класть некуда');
});

test('поворот ленты: предмет переходит на ленту, повёрнутую вбок, по своей дорожке', () => {
  const w = flat();
  w.place('belt', 3, 5, R);
  w.place('belt', 4, 5, D);
  w.place('belt', 4, 6, D);
  w.place('belt', 4, 7, D);
  w.accept(w.entAt(3, 5), 'copper', null, true);
  w.run(3);
  assert.equal(w.entAt(4, 7).lanes[1].length, 1, 'медь доехала до конца по правой дорожке');
});

test('лента навстречу не принимает предметы', () => {
  const w = flat();
  w.place('belt', 3, 5, R);
  w.place('belt', 4, 5, L);
  w.accept(w.entAt(3, 5), 'iron', null, true);
  w.run(3);
  assert.equal(n(w.entAt(3, 5)), 1);
  assert.equal(n(w.entAt(4, 5)), 0);
});

test('манипулятор кладёт на дальнюю дорожку ленты', () => {
  const w = flat();
  const c = w.place('chest', 5, 1);
  c.items = { iron: 1 }; c.total = 1;
  w.place('inserter', 5, 2, D);
  const b = w.place('belt', 5, 3, R);
  w.place('belt', 6, 3, R);
  w.run(0.6);
  assert.equal(b.lanes[1].length + w.entAt(6, 3).lanes[1].length, 1, 'дальняя от манипулятора дорожка — правая');
  assert.equal(b.lanes[0].length, 0);
});

test('манипулятор берёт только то, что примет цель, и сырьё в печь кладёт понемногу', () => {
  const w = flat();
  const src = w.place('chest', 2, 2);
  w.place('inserter', 3, 2, R);
  const f = w.place('furnace', 4, 2);
  src.items = { iron: 5, coal: 5 }; src.total = 10;
  w.run(5);
  assert.equal(src.items.iron, 5, 'железо в печь не идёт');
  assert.equal(src.items.coal, 5, 'уголь печи не нужен — она от тока');
  src.items.iron_ore = 15; src.total += 15;
  w.run(0.5);
  assert.ok(f.inN + (f.job ? 1 : 0) <= BAL.insIn + 1, 'руды в печи на пару плавок');
});

test('печь плавит руду в слиток за время рецепта', () => {
  const w = flat();
  const f = w.place('furnace', 5, 5);
  w.accept(f, 'iron_ore', null, true);
  w.accept(f, 'iron_ore', null, true);
  assert.equal(w.accept(f, 'coal', null, true), false, 'топлива печь не берёт');
  w.run(BAL.smeltTime + 0.05);
  assert.equal(f.outN, 1);
  assert.equal(f.outK, 'iron');
  w.run(BAL.smeltTime);
  assert.equal(f.outN, 2);
});

test('бур прямо в печь, манипулятор на ленту, манипулятор в склад — железо идёт само', () => {
  const w = grid({ ...RICH, coal: 20 });
  w.placeHub(20, 4);
  ore(w, 1, 5);
  w.place('drill', 1, 5, R);                           // руда падает на (3,5)
  w.place('furnace', 3, 5);                            // печь 2×2: 3–4, 5–6
  w.place('inserter', 5, 5, R);
  for (let x = 6; x < 19; x++) w.place('belt', x, 5, R);
  w.place('inserter', 19, 5, R);
  w.place('pole', 16, 3); w.place('pole', 9, 3); w.place('pole', 3, 3);  // сеть от склада цепочкой, шаг до 7 клеток
  w.net();
  assert.ok([...w.ents.values()].every(e => !['drill', 'furnace', 'inserter'].includes(e.type) || e.pow), 'всё в сети');
  w.run(60);
  const got = w.delivered.iron || 0;
  assert.ok(got >= 20, `за минуту дошло ${got} железа`);
  assert.ok(w.burned.coal >= 2, `сожжено угля ${w.burned.coal}`);
});

test('бур без постройки впереди роняет добытое на землю, а когда там уже лежит — стоит', () => {
  const w = flat();
  ore(w, 2, 2);
  const d = w.place('drill', 2, 2, R);
  w.run(6);
  assert.equal(w.groundAt(4, 2), 'iron_ore');
  assert.equal(d.made, 1);
  assert.equal(d.st, 'jam');
});

test('манипулятор берёт с земли', () => {
  const w = flat();
  w.drop(2, 2, 'iron');
  w.place('inserter', 3, 2, R);
  const c = w.place('chest', 4, 2);
  w.run(1.5);
  assert.equal(c.items.iron, 1);
  assert.equal(w.groundAt(2, 2), null);
});

test('манипулятор берёт со склада то, что примет печь', () => {
  const w = flat({ iron: 100, iron_ore: 5, coal: 2, inserter: 1, furnace: 1 });
  w.placeHub(2, 2);
  w.place('inserter', 5, 3, R);
  const f = w.place('furnace', 6, 3);
  w.run(15);
  assert.equal(w.stock.iron_ore, 0);
  assert.equal(w.stock.coal, 2, 'уголь печи не нужен');
  assert.ok(f.made > 0, 'печь плавит то, что взяли со склада');
  assert.equal(w.stock.iron, 100, 'железо со склада в печь не тянет');
});

test('разборка возвращает постройку и всё, что внутри', () => {
  const w = flat({ chest: 1 });
  const c = w.place('chest', 1, 1);
  assert.equal(w.stock.chest, 0);
  c.items = { coal: 3 }; c.total = 3;
  assert.ok(w.remove(1, 1));
  assert.equal(w.stock.chest, 1);
  assert.equal(w.stock.coal, 3);
  assert.equal(w.entAt(1, 1), null);
});

test('без постройки в запасах не поставить, склад не разобрать', () => {
  const w = flat({ iron: 50 });
  w.placeHub(5, 5);
  assert.equal(w.canPlace('chest', 1, 1).why, 'нет в запасах');
  assert.equal(w.place('chest', 1, 1), null);
  assert.equal(w.remove(6, 6), false);
});

test('крафт: лента из железа, шестерни докрафчиваются сами, всё за время рецептов', () => {
  const w = flat({ iron: 3 });
  const r = w.craft('belt');
  assert.ok(r.ok);
  assert.equal(w.stock.iron, 0, 'железо списано сразу: 2 на шестерню и 1 на ленту');
  assert.deepEqual(w.craftQ.map(j => j.k), ['gear', 'belt']);
  w.run(0.4); assert.equal(w.stock.belt, undefined);
  w.run(0.7);
  assert.equal(w.stock.belt, 2, 'рецепт даёт две ленты');
  assert.equal(w.stock.gear || 0, 0, 'шестерня ушла в дело');
  assert.equal(w.craft('belt').why, 'не хватает: железо 3');
  const w2 = flat({ wood: 1 });
  assert.equal(w2.craft('chest').why, 'не хватает: дерево 1');
});

test('крафт: «сколько хватит» и отмена с возвратом сырья', () => {
  const w = flat({ iron: 7 });
  assert.deepEqual(w.craft('belt', Infinity), { ok: true, n: 2 });
  assert.equal(w.stock.iron, 1);
  assert.equal(w.queued('belt'), 4);
  assert.ok(w.cancelCraft('belt'));
  assert.equal(w.stock.iron, 4);
  assert.equal(w.queued('belt'), 2);
  w.run(3);
  assert.equal(w.stock.belt, 2);
  assert.equal(w.cancelCraft('belt'), false, 'отменять нечего');
});

test('крафт бура: печь из камня, шестерни и железо', () => {
  const w = flat({ iron: 9, stone: 5 });
  assert.ok(w.canCraft('drill'));
  w.craft('drill'); w.run(4.5);
  assert.equal(w.stock.drill, 1);
  assert.equal(w.stock.iron, 0);
  assert.equal(w.stock.stone, 0);
  assert.equal(w.stock.furnace || 0, 0, 'печь ушла в бур');
});

test('дерево мешает стройке', () => {
  const w = flat();
  w.setRes(3, 3, 'tree');
  assert.equal(w.canPlace('belt', 3, 3).why, 'мешает дерево — сруби его');
  ore(w, 6, 6);
  w.setRes(7, 7, 'tree');
  assert.equal(w.canPlace('drill', 6, 6).ok, false);
});

test('постройка 2×2 занимает четыре клетки и разбирается за любую', () => {
  const w = flat();
  const f = w.place('furnace', 3, 3);
  for (const [x, y] of [[3, 3], [4, 3], [3, 4], [4, 4]]) assert.equal(w.entAt(x, y), f);
  assert.equal(w.canPlace('chest', 4, 4).why, 'место занято');
  assert.equal(w.canPlace('furnace', 2, 2).why, 'место занято', 'нахлёст тоже нельзя');
  assert.equal(w.canPlace('furnace', 19, 5).why, 'за краем карты');
  assert.ok(w.remove(4, 4));
  for (const [x, y] of [[3, 3], [4, 3], [3, 4], [4, 4]]) assert.equal(w.entAt(x, y), null);
});

test('бур 2×2 сбрасывает руду в нужную клетку при любом повороте', () => {
  // клетка сброса для бура с углом (5,5)
  const want = { [R]: [7, 5], [D]: [6, 7], [L]: [4, 6], [U]: [5, 4] };
  for (const dir of [R, D, L, U]) {
    const w = flat();
    ore(w, 5, 5);
    w.place('drill', 5, 5, dir);
    const c = w.place('chest', ...want[dir]);
    w.run(4.1);
    assert.equal(c.items.iron_ore, 2, 'поворот ' + dir);
  }
});

test('бур копает ту руду, которой под ним больше', () => {
  const w = flat();
  w.setRes(2, 2, 'coal'); w.setRes(3, 2, 'iron_ore'); w.setRes(2, 3, 'iron_ore');
  assert.equal(w.place('drill', 2, 2, R).res, 'iron_ore');
});

test('стартовая карта: склад в центре, руда, уголь, камень, лес; у склада чисто', () => {
  const w = new World();
  assert.ok(w.hub);
  const kinds = new Set(w.res.filter(Boolean));
  for (const k of ['iron_ore', 'coal', 'copper_ore', 'stone', 'tree']) assert.ok(kinds.has(k), k);
  assert.equal(w.res.filter(r => r === 'tree').length > 60, true, 'лес есть');
  const cx = w.hub.x + 1.5, cy = w.hub.y + 1.5;
  for (let y = 0; y < w.h; y++) for (let x = 0; x < w.w; x++) if (w.treeAt(x, y)) assert.ok(Math.hypot(x - cx, y - cy) > 6, `дерево у склада ${x},${y}`);
  assert.deepEqual(w.stock, BAL.startStock);
  assert.ok(POWER.wire > POWER.poleArea * 2, 'провод длиннее зоны: столбы можно ставить реже');
});

test('лента сама становится поворотом, если её кормят сбоку, а сзади пусто', () => {
  const w = flat();
  w.place('belt', 2, 2, R);
  const c = w.place('belt', 3, 2, D);
  assert.equal(c.inDir, R, 'поворот из «вправо» в «вниз»');
  w.place('belt', 3, 1, D);       // теперь кормят и сзади — лента прямая, правая подсаживает сбоку
  assert.equal(c.inDir, D);
  w.remove(3, 1);
  assert.equal(c.inDir, R, 'убрали заднюю — снова поворот');
});

test('разворот буквой U везёт предметы до конца без потерь', () => {
  const w = flat();
  w.place('belt', 2, 2, R); w.place('belt', 3, 2, R); w.place('belt', 4, 2, D);
  w.place('belt', 4, 3, D); w.place('belt', 4, 4, L);
  w.place('belt', 3, 4, L);
  w.place('belt', 2, 4, D); w.place('belt', 2, 5, D); w.place('belt', 2, 6, L);
  assert.equal(w.entAt(4, 2).inDir, R);
  assert.equal(w.entAt(4, 4).inDir, D);
  assert.equal(w.entAt(2, 4).inDir, L);
  for (let i = 0; i < 3; i++) { w.accept(w.entAt(2, 2), 'iron', null, true); w.run(0.5); }
  w.run(8);
  assert.equal(n(w.entAt(2, 6)) + n(w.entAt(2, 5)), 3, 'все три в конце');
});

test('подсадка сбоку: предмет садится на ближнюю дорожку, на середину клетки', () => {
  const w = flat();
  w.place('belt', 5, 2, D); w.place('belt', 5, 3, D); w.place('belt', 5, 4, D);
  w.place('belt', 4, 3, R);
  assert.equal(w.entAt(5, 3).inDir, D, 'сзади кормят — лента прямая');
  w.accept(w.entAt(4, 3), 'coal', null, true);
  w.run(0.3);
  const m = w.entAt(5, 3), it = m.lanes[1][0];
  assert.ok(it && it.p >= 0.5 && it.p < 0.7, 'уголь на середине средней ленты: ' + (it && it.p));
  assert.equal(m.lanes[0].length, 0, 'вторая дорожка пустая');
});
