// Обучение первыми шагами: по одному заданию за раз, над нужным местом висит стрелка.
// Без DOM: только проверки по миру, чтобы гонять в тестах. Текст — свой для мыши и для пальца.
// Путь: бур прямо в печь, ток столбом от склада, крафт, манипулятор и лента, у склада — манипулятор
// (лента сама в здания не кладёт), потом угольный бур и уголь лентой на склад — это топливо электростанции.

import { DIRS, POWER } from './data.js';
import { outTile, needsPower } from './sim.js';

const ents = (w, t) => [...w.ents.values()].filter(e => e.type === t);
const hubC = w => [w.hub.x + 1.5, w.hub.y + 1.5];
const hubMark = w => ({ x: w.hub.x, y: w.hub.y, s: 3, big: true });
const free = (w, x, y, s = 1) => {
  for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) if (!w.inside(x + i, y + j) || w.entAt(x + i, y + j) || w.treeAt(x + i, y + j)) return false;
  return true;
};
// сколько предмета у игрока: в запасах, поставлено и уже скрафчено — засчитывается сделанное и до задания
const owned = (w, k) => Math.max((w.stock[k] || 0) + ents(w, k).length, w.crafted[k] || 0);

// ближайшая к точке свободная клетка с нужным ресурсом
function nearestRes(w, r, from) {
  const [cx, cy] = from || hubC(w);
  let best = null, bd = Infinity;
  for (let y = 0; y < w.h; y++) for (let x = 0; x < w.w; x++) {
    if (w.resAt(x, y) !== r || w.entAt(x, y)) continue;
    const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
    if (d < bd) { bd = d; best = { x, y, s: 1 }; }
  }
  return best;
}

// ближайшее к складу место 2×2 целиком на руде res; room — чтобы справа влезла печь (для первого бура)
function drillSpot(w, res = 'iron_ore', room = true) {
  const [cx, cy] = hubC(w);
  let best = null, bd = Infinity;
  for (let y = 0; y < w.h - 1; y++) for (let x = 0; x < w.w - 1; x++) {
    let ok = free(w, x, y, 2);
    for (let j = 0; j < 2 && ok; j++) for (let i = 0; i < 2; i++) if (w.resAt(x + i, y + j) !== res) { ok = false; break; }
    if (!ok || (room && !free(w, x + 2, y - 1, 2))) continue;
    const d = Math.hypot(x + 1 - cx, y + 1 - cy);
    if (d < bd) { bd = d; best = { x, y, s: 2 }; }
  }
  return best || nearestRes(w, res);
}
const coalSpot = w => drillSpot(w, 'coal', false);

const ironDrill = w => ents(w, 'drill').find(d => d.res === 'iron_ore');
const coalDrill = w => ents(w, 'drill').find(d => d.res === 'coal');
// итоговая цель обучения: столько железа завод должен сам довезти на склад
export const GOAL = 100;
const fedFurnace = w => { const d = ironDrill(w), f = d && w.front(d); return f && f.type === 'furnace' ? f : null; };
// есть ли ток у постройки (сеть пересчитывается лениво — сначала обновить)
const hasPow = (w, e) => { if (!e) return false; w.net(); return w.freePower || !!e.pow; };

// куда ставить печь: 2×2, накрывает клетку сброса бура, не задевает сам бур
function furnaceSpot(w, d) {
  const [ox, oy] = outTile(d);
  // сначала то место, где клетка сброса — середина ближней стороны печи
  const cand = [[0, 0], [0, -1], [-1, 0], [-1, -1]].map(([i, j]) => [ox + i, oy + j]);
  cand.sort((a, b) => Math.hypot(a[0] + 1 - d.x - 1, a[1] + 1 - d.y - 1) - Math.hypot(b[0] + 1 - d.x - 1, b[1] + 1 - d.y - 1));
  for (const [x, y] of cand) if (free(w, x, y, 2)) return { x, y, s: 2 };
  return { x: ox, y: oy, s: 1 };
}

// Куда ставить столб, чтобы дать ток постройке e: клетка, до которой провод дотягивается от сети
// (склад или столб с током) и чья зона накрывает e. Если за один столб не дотянуться — ближайшая к e
// клетка, до которой провод дотягивается: следующий столб поставим от неё. Клетки вплотную к постройкам
// берём в последнюю очередь, чтобы не занять место под манипулятор или ленту.
function poleSpot(w, e) {
  w.net();
  const nodes = [w.hub, ...ents(w, 'pole').filter(p => p.pow)];
  const mid = n => [n.x + n.w / 2, n.y + n.h / 2];
  const ex = e.x + e.w / 2, ey = e.y + e.h / 2, A = POWER.poleArea;
  let best = null, bs = Infinity;
  for (let y = Math.max(0, e.y - 12); y < Math.min(w.h, e.y + e.h + 12); y++) for (let x = Math.max(0, e.x - 12); x < Math.min(w.w, e.x + e.w + 12); x++) {
    if (!free(w, x, y) || w.groundAt(x, y)) continue;
    if (!nodes.some(n => { const [nx, ny] = mid(n); return Math.hypot(nx - x - 0.5, ny - y - 0.5) <= POWER.wire; })) continue;
    const covers = e.x + e.w > x - A && e.x < x + 1 + A && e.y + e.h > y - A && e.y < y + 1 + A;
    const nearB = DIRS.some(([dx, dy]) => { const n = w.entAt(x + dx, y + dy); return n && n.type !== 'pole'; });
    const score = (covers ? 0 : 1000) + (nearB ? 50 : 0) + Math.hypot(x + 0.5 - ex, y + 0.5 - ey);
    if (score < bs) { bs = score; best = { x, y, s: 1 }; }
  }
  return best;
}

// ---------- дорога ленты до склада ----------
// Лента сама в склад не кладёт: в конце нужен манипулятор у склада, спиной к ленте, лицом к складу.
// Стрелка не ставит шаг за шагом, а считает всю дорогу сразу — от любой расстановки печи и склада.

const outIns = w => ents(w, 'inserter').find(i => w.back(i)?.type === 'furnace');
// лента от клетки по стрелкам — все её клетки (через подвод сбоку тоже: уголь доезжает до железной)
function chain(w, x, y) {
  const out = [], seen = new Set();
  let e = w.entAt(x, y);
  while (e && e.type === 'belt' && !seen.has(e) && out.length < 300) {
    seen.add(e); out.push(e);
    const [dx, dy] = DIRS[e.dir]; e = w.entAt(e.x + dx, e.y + dy);
  }
  return out;
}
// с какой-то клетки ленты манипулятор уже кладёт в склад
const toHub = (w, belts) => belts.some(b => ents(w, 'inserter').some(i => w.back(i) === b && w.front(i) === w.hub));
// направление с клетки прямо в склад (-1 — склад не вплотную)
const hubDir = (w, x, y) => DIRS.findIndex(([dx, dy]) => w.entAt(x + dx, y + dy) === w.hub);
const onPath = (s, x, y) => { for (let q = s; q; q = q.p) if (q.x === x && q.y === y) return true; return false; };

// Самая короткая дорога ленты от клетки (sx, sy), поворот чуть дороже прямой. Конец — либо клетка
// у склада под манипулятор (спиной к последней ленте), либо лента, которая уже везёт в склад (подвод сбоку).
function planToHub(w, sx, sy, avoid = []) {
  if (!free(w, sx, sy)) return null;
  const bad = new Set(avoid.map(([x, y]) => x + ',' + y)), h = w.hub;
  const x0 = Math.min(sx, h.x) - 8, x1 = Math.max(sx, h.x + 2) + 8, y0 = Math.min(sy, h.y) - 8, y1 = Math.max(sy, h.y + 2) + 8;
  const leads = new Map();
  const leadsToHub = e => { if (!leads.has(e)) leads.set(e, toHub(w, chain(w, e.x, e.y))); return leads.get(e); };
  const Q = [], seen = new Set();
  const push = (c, st) => (Q[c] ||= []).push(st);
  push(0, { x: sx, y: sy, d: -1, p: null });
  for (let c = 0; c < Q.length; c++) {
    const L = Q[c]; if (!L) continue;
    for (const s of L) {
      const k = s.x + ',' + s.y + ',' + s.d;
      if (seen.has(k)) continue;
      seen.add(k);
      const path = () => { const p = []; for (let q = s; q; q = q.p) p.push([q.x, q.y]); return p.reverse(); };
      for (let d = 0; d < 4; d++) {
        const [dx, dy] = DIRS[d], hx = s.x + dx, hy = s.y + dy;
        if (w.entAt(hx + dx, hy + dy) === h && free(w, hx, hy) && !bad.has(hx + ',' + hy) && !onPath(s, hx, hy))
          return { path: path(), hub: { x: hx, y: hy, dir: d }, cost: c / 2 };
        const e = w.entAt(hx, hy);
        // в чужую ленту — только не навстречу ей
        if (e && e.type === 'belt' && !(DIRS[e.dir][0] === -dx && DIRS[e.dir][1] === -dy) && leadsToHub(e))
          return { path: path(), join: { x: hx, y: hy }, cost: c / 2 };
      }
      for (let d = 0; d < 4; d++) {
        const nx = s.x + DIRS[d][0], ny = s.y + DIRS[d][1];
        if (nx < x0 || nx > x1 || ny < y0 || ny > y1 || !free(w, nx, ny) || bad.has(nx + ',' + ny) || onPath(s, nx, ny)) continue;
        push(c + 2 + (s.d >= 0 && s.d !== d ? 1 : 0), { x: nx, y: ny, d, p: s });
      }
    }
  }
  return null;
}

// Что делать с лентой, которая начинается на клетке (sx, sy): там склад — лента не нужна (direct);
// лента уже довезла — done; иначе дорога: path — где класть ленту, hub — клетка под манипулятор.
function beltPlan(w, sx, sy, avoid) {
  const e = w.entAt(sx, sy);
  if (e === w.hub) return { direct: true };
  if (!e) return planToHub(w, sx, sy, avoid);
  if (e.type !== 'belt') return null;
  const ch = chain(w, sx, sy);
  if (toHub(w, ch)) return { done: true };
  // лента уже лежит: свободная клетка у склада рядом с ней — под манипулятор, ближе к концу ленты
  for (let k = ch.length - 1; k >= 0; k--) {
    const b = ch[k];
    for (const [dx, dy] of DIRS) {
      const x = b.x + dx, y = b.y + dy, d = hubDir(w, x, y);
      if (d >= 0 && DIRS[d][0] === dx && DIRS[d][1] === dy && free(w, x, y)) return { path: [], hub: { x, y, dir: d }, cost: 0 };
    }
  }
  // иначе ведём дальше от конца ленты: прямо — без поворота
  const end = ch[ch.length - 1];
  let best = null;
  for (let d = 0; d < 4; d++) {
    const p = planToHub(w, end.x + DIRS[d][0], end.y + DIRS[d][1], avoid);
    if (p) { p.cost += d === end.dir ? 0 : 0.5; if (!best || p.cost < best.cost) best = p; }
  }
  return best;
}

// дорога в виде подсказок на земле: ленты со стрелкой куда класть и клетка под манипулятор
function ghosts(p) {
  const t = p.hub || p.join, out = [];
  p.path.forEach(([x, y], i) => {
    const [nx, ny] = p.path[i + 1] || [t.x, t.y];
    out.push({ x, y, dir: DIRS.findIndex(([dx, dy]) => dx === nx - x && dy === ny - y) });
  });
  if (p.hub) out.push({ x: p.hub.x, y: p.hub.y, dir: p.hub.dir, ins: true });
  return out;
}
// стрелка по плану: первая клетка ленты, потом клетка под манипулятор, потом — ток, если где-то нет
function planMark(w, p) {
  if (!p) return hubMark(w);
  if (p.direct || p.done) { const e = unpowered(w); return e ? poleSpot(w, e) : null; }
  if (p.path.length) return { x: p.path[0][0], y: p.path[0][1], s: 1, path: ghosts(p) };
  return { x: p.hub.x, y: p.hub.y, s: 1, path: ghosts(p) };
}

// Куда ставить манипулятор, который вынимает слитки из печи: клетка вплотную к печи, откуда
// дорога до склада короче всего. Печь рядом со складом — сразу в склад, без ленты.
function outMark(w, me, st) {
  const f = fedFurnace(w); if (!f) return null;
  const d0 = ironDrill(w);
  const under = (x, y) => me && Math.floor(me[0]) === x && Math.floor(me[1]) === y;
  const plan = (x, y, d) => {
    const [dx, dy] = DIRS[d], bx = x + dx, by = y + dy;
    if (!free(w, x, y) || under(x, y) || (d0 && w.entAt(bx, by) === d0)) return null;
    if (w.entAt(bx, by) === w.hub) return { direct: true, cost: -1 };
    const p = free(w, bx, by) && planToHub(w, bx, by, [[x, y]]);
    return p || null;
  };
  // выбранное место держится, пока оно годится — стрелка не прыгает
  if (st.spot) { const p = plan(st.spot.x, st.spot.y, st.spot.d); if (p) return mk(st.spot, p); }
  let best = null;
  for (let d = 0; d < 4; d++) for (let k = 0; k < 2; k++) {
    const [dx, dy] = DIRS[d];
    const x = dx ? (dx > 0 ? f.x + 2 : f.x - 1) : f.x + k, y = dy ? (dy > 0 ? f.y + 2 : f.y - 1) : f.y + k;
    const p = plan(x, y, d);
    if (p && (!best || p.cost < best.p.cost)) best = { spot: { x, y, d }, p };
  }
  if (!best) return null;
  st.spot = best.spot;
  return mk(best.spot, best.p);
  function mk(sp, p) {
    if (p.direct) return { x: sp.x, y: sp.y, s: 1, direct: true };
    return { x: sp.x, y: sp.y, s: 1, path: ghosts(p) };
  }
}
// топливо электростанции кончилось — стрелка на уголь
const outOfFuel = w => !w.freePower && w.fuelLeft() < 1;
// постройка без тока, к которой нужен столб
const unpowered = w => [...w.ents.values()].find(e => needsPower(e.type) && !hasPow(w, e));

export const TASKS = [
  {
    id: 'drill', title: 'Поставь бур на железо',
    pc: 'Подойди к стрелке (WASD), нажми 2 и щёлкни по железной руде — серо-синим камням. Бур кладёт добытое туда, куда смотрит его стрелка, R — повернуть.',
    touch: 'Подойди к стрелке джойстиком, выбери «Бур» и нажми на железную руду — серо-синие камни.',
    done: w => !!ironDrill(w),
    mark: w => drillSpot(w),
    keep: (w, m) => free(w, m.x, m.y, m.s),
  },
  {
    id: 'furnace', title: 'Печь перед буром',
    pc: 'Нажми 4 и поставь печь у стрелки: бур будет класть руду прямо в неё.',
    touch: 'Выбери «Печь» и поставь у стрелки: бур будет класть руду прямо в неё.',
    done: w => !!fedFurnace(w),
    mark: w => { const d = ironDrill(w); return d ? furnaceSpot(w, d) : null; },
  },
  {
    id: 'power', title: 'Подведи ток',
    pc: 'Бур и печь работают от тока. Ток даёт склад: он сам жжёт уголь из запасов. Нажми 5 и поставь столб у стрелки — провод дотянется сам.',
    touch: 'Бур и печь работают от тока. Ток даёт склад: он сам жжёт уголь из запасов. Выбери «Столб» и поставь у стрелки — провод дотянется сам.',
    done: w => hasPow(w, ironDrill(w)) && hasPow(w, fedFurnace(w)),
    mark: w => { const e = [ironDrill(w), fedFurnace(w)].find(x => x && !hasPow(w, x)); return e ? poleSpot(w, e) : null; },
  },
  {
    id: 'take', title: 'Забери железо',
    pc: 'Печь плавит руду в слитки. Ctrl+щелчок по печи забирает готовое. Набери 15 железа на постройки.',
    touch: 'Печь плавит руду в слитки. Нажми на печь, потом «Забрать». Набери 15 железа на постройки.',
    goal: 15, value: w => w.took?.iron || 0,
    mark: w => { const f = fedFurnace(w); return f ? { x: f.x, y: f.y, s: 2 } : null; },
  },
  {
    id: 'craft', title: 'Скрафти манипуляторы и ленты',
    pc: 'Открой крафт (E) и сделай 2 манипулятора и 10 лент. Правая кнопка по рецепту — сразу 5 штук.',
    touch: 'Открой «Крафт» внизу и сделай 2 манипулятора и 10 лент.',
    done: w => owned(w, 'inserter') >= 2 && owned(w, 'belt') >= 10,
    value: w => Math.min(2, owned(w, 'inserter')) + Math.min(10, owned(w, 'belt')), goal: 12,
    mark: () => null,
  },
  {
    id: 'out', title: 'Манипулятор вынимает слитки',
    pc: 'Нажми 3 и поставь манипулятор у стрелки: он будет вынимать слитки из печи. Молния над ним — поставь рядом столб.',
    touch: 'Выбери «Манипулятор» и поставь у стрелки: он будет вынимать слитки из печи. Молния над ним — поставь рядом столб.',
    done: w => hasPow(w, outIns(w)),
    text: (w, m) => m?.direct && {
      pc: 'Печь стоит рядом со складом, лента не нужна. Нажми 3 и поставь манипулятор у стрелки — он будет класть слитки прямо в склад.',
      touch: 'Печь стоит рядом со складом, лента не нужна. Выбери «Манипулятор» и поставь у стрелки — он будет класть слитки прямо в склад.',
    },
    mark: (w, me, st) => {
      const i = outIns(w);
      if (i) return poleSpot(w, i);
      return outMark(w, me, st);
    },
  },
  {
    id: 'belt', title: 'Лента и манипулятор у склада',
    pc: 'Лента сама в склад не кладёт. Нажми 1 и веди ленту по стрелкам на земле, на синюю клетку поставь манипулятор (3). Привези 10 железа.',
    touch: 'Лента сама в склад не кладёт. Веди ленту по стрелкам на земле, на синюю клетку поставь манипулятор. Привези 10 железа.',
    text: w => { const i = outIns(w); return i && w.front(i) === w.hub && {
      pc: 'Манипулятор кладёт слитки прямо в склад — лента тут не нужна. Подожди 10 железа.',
      touch: 'Манипулятор кладёт слитки прямо в склад — лента тут не нужна. Подожди 10 железа.',
    }; },
    goal: 10, value: w => w.delivered.iron || 0,
    mark: (w, me) => {
      if (outOfFuel(w)) return nearestRes(w, 'coal', me);
      const i = outIns(w);
      if (!i) return hubMark(w);
      return planMark(w, beltPlan(w, ...outTile(i), [[i.x, i.y]]));
    },
  },
  {
    id: 'coaldrill', title: 'Уголь для электростанции',
    pc: 'Склад жжёт уголь: кончится — завод встанет. Нужен бур на угле: накопай у стрелки 5 камня (держи правую кнопку), потом нажми 2 и щёлкни по углю.',
    touch: 'Склад жжёт уголь: кончится — завод встанет. Нужен бур на угле: накопай у стрелки 5 камня, потом выбери «Бур» и нажми на уголь.',
    done: w => hasPow(w, coalDrill(w)),
    mark: (w, me) => {
      const d = coalDrill(w);
      if (d) return poleSpot(w, d);
      const can = w.has('drill') || w.has('furnace') || w.craftQ.some(j => j.k === 'drill') || (w.stock.stone || 0) >= 5;
      return can ? coalSpot(w) : nearestRes(w, 'stone', me);
    },
    keep: (w, m) => m.s === 1 && w.resAt(m.x, m.y) === 'stone' ? (w.stock.stone || 0) < 5 && !w.has('drill') : m.s === 2 && !coalDrill(w) && free(w, m.x, m.y, m.s),
  },
  {
    id: 'coalbelt', title: 'Уголь сам едет на склад',
    pc: 'Веди ленту от угольного бура по стрелкам на земле: к синей клетке у склада под манипулятор или сбоку в железную ленту. Привези 10 угля.',
    touch: 'Веди ленту от угольного бура по стрелкам на земле: к синей клетке у склада под манипулятор или сбоку в железную ленту. Привези 10 угля.',
    text: w => { const d = coalDrill(w); return d && w.front(d) === w.hub && {
      pc: 'Угольный бур кладёт прямо в склад — лента не нужна. Подожди 10 угля.',
      touch: 'Угольный бур кладёт прямо в склад — лента не нужна. Подожди 10 угля.',
    }; },
    goal: 10, value: w => w.delivered.coal || 0,
    mark: (w, me) => {
      if (outOfFuel(w)) return nearestRes(w, 'coal', me);
      const d = coalDrill(w);
      if (!d) return hubMark(w);
      return planMark(w, beltPlan(w, ...outTile(d), []));
    },
  },
  {
    id: 'order', title: `Большой заказ: ${GOAL} железа`,
    pc: `Довези на склад ${GOAL} железа. Молния над постройкой — нужен столб. Быстрее пойдёт с ещё одной парой «бур → печь» у той же ленты.`,
    touch: `Довези на склад ${GOAL} железа. Молния над постройкой — нужен столб. Быстрее пойдёт с ещё одной парой «бур → печь» у той же ленты.`,
    goal: GOAL, value: w => w.delivered.iron || 0,
    // стрелка — на уголь, если электростанции нечего жечь, или туда, где нужен столб
    mark: (w, me) => {
      if (outOfFuel(w)) return nearestRes(w, 'coal', me);
      const e = unpowered(w);
      return e ? poleSpot(w, e) : null;
    },
  },
  {
    id: 'free', title: 'Завод работает сам',
    pc: 'Дальше играй как хочешь. Медь плавится так же, как железо, а чем больше пар «бур → печь», тем быстрее растёт склад. Следи, чтобы хватало угля.',
    touch: 'Дальше играй как хочешь. Медь плавится так же, как железо, а чем больше пар «бур → печь», тем быстрее растёт склад. Следи, чтобы хватало угля.',
    done: () => false,
    mark: () => null,
  },
];

export class Tasks {
  // eng — инженер: стрелка «копай здесь» показывает ресурс ближе к нему, а не к складу
  constructor(world, eng) { this.w = world; this.eng = eng; this.i = 0; this.onNext = () => {}; }
  get cur() { return TASKS[this.i]; }
  get total() { return TASKS.length - 1; }
  isDone(t) { return t.done ? t.done(this.w) : t.value(this.w) >= t.goal; }
  progress() { const t = this.cur; return t.goal ? `${Math.min(t.goal, t.value(this.w))} из ${t.goal}` : ''; }
  // Стрелка не прыгает: выбранное место держится, пока оно годится (keep), и меняется,
  // только когда его заняли. Проверка — раз в четверть секунды, поиск по карте не каждый кадр.
  mark() {
    const now = this.w.t, t = this.cur;
    if (this.mc && this.mc.i === this.i && now - this.mc.t < 0.25) return this.mc.m;
    this.st ||= {};
    const st = (this.st[t.id] ||= {});
    let m = this.mc && this.mc.i === this.i ? this.mc.m : null;
    const me = this.eng ? [this.eng.x, this.eng.y] : null;
    // на любом шаге: электростанции нечего жечь — сначала уголь, иначе завод стоит
    if (this.w.hub && outOfFuel(this.w)) m = nearestRes(this.w, 'coal', me);
    else if (!(m && t.keep && t.keep(this.w, m))) m = t.mark(this.w, me, st);
    this.mc = { i: this.i, t: now, m };
    return m;
  }
  // вызывать несколько раз в секунду; true — задание сменилось
  update() {
    let moved = false;
    while (this.i < TASKS.length - 1 && this.isDone(this.cur)) { this.i++; moved = true; }
    if (moved) this.onNext(this.cur);
    return moved;
  }
}
