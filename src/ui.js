// Интерфейс поверх холста: запасы, панель построек, крафт, подсказка у курсора, карточка постройки.
// Значки — снимки самих 3D-моделей (ren.makeIcons), чтобы панель и мир были одного вида.
import { ITEMS, BUILDINGS, TOOL_ORDER, BAL, RECIPES, CRAFT_ORDER, SMELT } from './data.js';
import { NUMS, WHO, HOW, STAGES, STACK } from './about.js';
import { needsPower, beltItems } from './sim.js';
import { GOAL } from './tasks.js';

const $ = s => document.querySelector(s);
const STOCK_ORDER = ['wood', 'stone', 'coal', 'iron_ore', 'copper_ore', 'iron', 'copper', 'gear'];
const nm = k => ITEMS[k]?.name || BUILDINGS[k]?.name || k;
const low = k => nm(k).toLowerCase();
const STATE = { ok: ['Работает', 'ok'], wait: ['Ждёт', 'wait'], jam: ['Стоит: выход занят', 'bad'], nofuel: ['Стоит: кончился уголь', 'bad'], nopower: ['Стоит: нет тока', 'bad'] };

export class UI {
  constructor(game, world, ren, tasks, touch) {
    this.game = game; this.world = world; this.ren = ren; this.tasks = tasks; this.touch = touch;
    this.icons = ren.makeIcons();
    this.bar = $('#tools'); this.stockEl = $('#stock'); this.info = $('#info'); this.toastEl = $('#toast');
    this.mouse = () => null;
    this.btn = {};
    TOOL_ORDER.forEach((t, i) => {
      const b = document.createElement('button');
      b.className = 'tool'; b.id = 'tool-' + t; b.type = 'button';
      b.title = `${BUILDINGS[t].name} (${i + 1}): ${BUILDINGS[t].hint}`;
      const key = document.createElement('kbd'); key.textContent = i + 1;
      const n = document.createElement('span'); n.className = 'nm'; n.textContent = BUILDINGS[t].name;
      const c = document.createElement('span'); c.className = 'cnt';
      const q = document.createElement('span'); q.className = 'cq'; q.hidden = true;
      b.append(key, this.img(t), n, c, q);
      b.addEventListener('click', () => game.setTool(t));
      this.bar.append(b); this.btn[t] = { b, c, q };
    });
    $('#info-ore').addEventListener('click', () => { if (ren.sel) game.feedOre(ren.sel); });
    $('#info-take').addEventListener('click', () => { if (ren.sel) game.takeOut(ren.sel); });
    $('#rotate').addEventListener('click', () => game.rotate());
    $('#remove').addEventListener('click', () => game.setTool('remove'));
    $('#craft-btn').addEventListener('click', () => this.toggleCraft());
    $('#craft-close').addEventListener('click', () => this.toggleCraft(false));
    $('#info-close').addEventListener('click', () => { ren.sel = null; this.refresh(); });
    $('#info-rotate').addEventListener('click', () => game.rotate());
    $('#info-remove').addEventListener('click', () => { const s = ren.sel; if (s) game.startDismantle(s.x, s.y, false); ren.sel = null; this.refresh(); });
    // кнопки карточки подписаны клавишами — на компьютере сразу видно, что так быстрее
    if (!touch) {
      for (const [id, k] of [['info-take', 'Ctrl'], ['info-rotate', 'R'], ['info-remove', 'ПКМ']]) { const kb = document.createElement('kbd'); kb.textContent = k; $('#' + id).append(kb); }
    }
    this.stockCells = {};
    for (const k of STOCK_ORDER) {
      const d = document.createElement('div'); d.className = 'chip'; d.title = ITEMS[k].name;
      const v = document.createElement('b');
      d.append(this.img(k), v);
      this.stockEl.append(d); this.stockCells[k] = [d, v];
    }
    $('#fin-close').addEventListener('click', () => { $('#finale').hidden = true; });
    // разделы AI Workflow и Стек: кнопка в углу и две кнопки в финале
    buildAbout();
    $('#about-btn').addEventListener('click', () => this.about('wf'));
    $('#about-close').addEventListener('click', () => this.about(null));
    $('#about').addEventListener('click', e => { if (e.target.id === 'about') this.about(null); });
    for (const b of document.querySelectorAll('.ab-tabs button')) b.addEventListener('click', () => this.about(b.dataset.tab));
    for (const b of document.querySelectorAll('[data-about]')) b.addEventListener('click', () => this.about(b.dataset.about));
    this.buildCraft();
    game.onChange = () => this.refresh();
    game.onToast = (m, bad) => this.toast(m, bad);
    this.refresh();
  }

  img(k, cls) {
    const i = document.createElement('img');
    i.src = this.icons[k] || ''; i.alt = ''; i.draggable = false;
    if (cls) i.className = cls;
    return i;
  }

  toast(msg, bad) {
    const el = this.toastEl;
    el.textContent = msg; el.classList.toggle('bad', !!bad); el.classList.add('on');
    clearTimeout(this.tt); this.tt = setTimeout(() => el.classList.remove('on'), 1800);
  }

  // ---------- крафт ----------
  buildCraft() {
    $('#craft-help').textContent = this.touch
      ? 'Нажми на рецепт — он встанет в очередь. Сырьё берётся из запасов, детали докрафтятся сами. Нажми на очередь — отмена.'
      : 'Щелчок — 1, правая кнопка — 5, Shift — сколько хватит. Детали докрафтятся сами. Щелчок по очереди — отмена, сырьё вернётся.';
    const box = $('#recipes');
    this.rc = {};
    for (const k of CRAFT_ORDER) {
      const r = RECIPES[k], b = document.createElement('button');
      b.type = 'button'; b.className = 'rc';
      const n = document.createElement('span'); n.className = 'rn'; n.textContent = nm(k) + (r.out > 1 ? ` ×${r.out}` : '');
      const ing = document.createElement('span'); ing.className = 'ri';
      const parts = {};
      for (const [i, q] of Object.entries(r.in)) {
        // строка сырья: значок, сколько нужно, название и сколько есть — чтобы рецепт читался без наведения
        const s = document.createElement('span'); s.className = 'ir';
        const q1 = document.createElement('b'); q1.textContent = q;
        const nn = document.createElement('span'); nn.className = 'in'; nn.textContent = low(i);
        const hv = document.createElement('em');
        s.append(this.img(i), q1, nn, hv);
        ing.append(s); parts[i] = { s, hv };
      }
      const have = document.createElement('span'); have.className = 'have';
      // шапка: значок, название и сколько уже есть; под ней сырьё строками на всю ширину карточки
      const hd = document.createElement('span'); hd.className = 'rh';
      hd.append(this.img(k, 'big'), n, have);
      b.append(hd, ing);
      b.addEventListener('click', e => this.game.craft(k, e.shiftKey ? Infinity : 1));
      b.addEventListener('contextmenu', e => { e.preventDefault(); this.game.craft(k, 5); });
      box.append(b); this.rc[k] = { b, parts, have };
    }
  }
  toggleCraft(on = $('#craft').hidden) {
    $('#craft').hidden = !on;
    $('#craft-btn').setAttribute('aria-pressed', on);
    if (on) { this.ren.sel = null; this.renderCraft(); }
  }
  renderCraft() {
    if ($('#craft').hidden) return;
    const s = this.world.stock;
    // очередь: значок и сколько штук ждёт; щелчок — отменить последний заказ, правая кнопка — пять
    const qk = [...new Set(this.world.craftQ.filter(j => !j.inner).map(j => j.k))];
    const qbox = $('#craft-queue'), key = qk.map(k => k + this.world.queued(k)).join();
    if (qbox.dataset.key !== key) {
      qbox.dataset.key = key; qbox.replaceChildren();
      for (const k of qk) {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'qi'; b.title = 'Отменить: ' + low(k);
        const n = document.createElement('b'); n.textContent = this.world.queued(k);
        b.append(this.img(k), n);
        b.addEventListener('click', () => this.game.cancelCraft(k));
        b.addEventListener('contextmenu', e => { e.preventDefault(); for (let i = 0; i < 5; i++) if (!this.world.cancelCraft(k)) break; this.refresh(); });
        qbox.append(b);
      }
    }
    for (const k of CRAFT_ORDER) {
      const { b, parts, have } = this.rc[k], ok = this.world.canCraft(k);
      b.classList.toggle('no', !ok);
      for (const [i, q] of Object.entries(RECIPES[k].in)) {
        const n = s[i] || 0, lack = n < q, auto = lack && !!RECIPES[i] && this.world.canCraft(i);
        parts[i].s.classList.toggle('no', lack && !auto);
        parts[i].s.classList.toggle('auto', auto);
        parts[i].hv.textContent = auto ? (innerWidth < 600 ? 'сам' : 'докрафтит') : 'есть ' + n;
      }
      have.textContent = s[k] ? 'есть ' + s[k] : '';
      b.title = ok ? 'Скрафтить: ' + low(k) : 'Не хватает сырья';
    }
  }

  refresh() {
    const g = this.game;
    for (const t of TOOL_ORDER) this.btn[t].b.setAttribute('aria-pressed', g.tool === t);
    $('#remove').setAttribute('aria-pressed', g.tool === 'remove');
    $('#rotate .arr').style.transform = `rotate(${g.dir * 90}deg)`;
    this.tick(true);
  }

  // строка над панелью: что делает постройка в руке, а если поставить нельзя — почему
  renderTip() {
    const g = this.game, gh = this.ren.ghost, tip = $('#tip');
    let s = '', bad = false;
    if (gh && !gh.ok && gh.why && gh.type !== 'remove' && gh.why !== 'место занято') { s = 'Нельзя: ' + gh.why + '.'; bad = true; }
    else if (g.tool === 'remove') s = 'Разборка: нажми на постройку рядом, она вернётся в запасы.';
    else if (g.tool) s = `${BUILDINGS[g.tool].name}: ${BUILDINGS[g.tool].hint}.` + (this.touch ? '' : ' R — повернуть, Q — убрать из руки.');
    if (tip.textContent !== s) tip.textContent = s;
    tip.classList.toggle('bad', bad);
  }

  // обновляется несколько раз в секунду
  tick(force) {
    this.renderTip();
    this.renderHover();
    const now = performance.now();
    if (!force && now - (this.last || 0) < 150) return;
    this.last = now;
    const s = this.world.stock;
    for (const k of STOCK_ORDER) {
      const [d, v] = this.stockCells[k], n = s[k] || 0;
      d.hidden = !n && k !== 'iron';
      v.textContent = n;
    }
    const q = this.world.craftQ, head = q[0];
    for (const t of TOOL_ORDER) {
      const { b, c, q: bar } = this.btn[t], n = s[t] || 0;
      c.textContent = n;
      b.classList.toggle('empty', !n);
      const mine = head && !head.inner && head.k === t || head && head.inner && q.find(j => !j.inner)?.k === t;
      bar.hidden = !mine;
      if (mine) bar.style.setProperty('--p', Math.min(1, head.t));
    }
    const left = q.filter(j => !j.inner).length;
    $('#craft-q').textContent = left ? left : '';
    this.renderCraft();
    this.renderInfo();
    this.renderTask();
  }

  // карточка текущего задания обучения
  renderTask() {
    const T = this.tasks; if (!T) return;
    T.update();
    const t = T.cur, i = T.i;
    $('#task-n').textContent = t.id === 'free' ? 'Обучение пройдено' : `Шаг ${i + 1} из ${T.total}`;
    $('#task-title').textContent = t.title;
    // у шага бывает свой текст под расстановку игрока (печь вплотную к складу и т. п.)
    const tx = t.text?.(this.world, T.mark()) || t;
    $('#task-text').textContent = this.touch ? tx.touch : tx.pc;
    $('#task-prog').textContent = T.progress();
    // итоговая цель видна всё обучение, чтобы было понятно, к чему идём
    const out = this.world.hub && !this.world.freePower && this.world.fuelLeft() < 1;
    $('#task-goal').textContent = out ? 'Уголь на складе кончился — завод стоит! Накопай уголь у стрелки: он сразу идёт в электростанцию.'
      : t.id === 'free' ? '' : `Цель: завод сам везёт ${GOAL} железа на склад — сейчас ${Math.min(GOAL, this.world.delivered.iron || 0)}`;
    $('#task-goal').classList.toggle('alarm', !!out);
    if (this.taskSeen !== i) { this.taskSeen = i; const c = $('#task'); c.classList.remove('new'); void c.offsetWidth; c.classList.add('new'); }
  }

  // открыть раздел (wf — AI Workflow, st — Стек) или закрыть (null)
  about(tab) {
    const box = $('#about');
    box.hidden = !tab;
    if (!tab) { $('#about-btn').focus(); return; }
    for (const b of document.querySelectorAll('.ab-tabs button')) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
    $('#ab-wf').hidden = tab !== 'wf'; $('#ab-st').hidden = tab !== 'st';
    $('#ab-tab-' + tab).focus();
  }

  // финал обучения: короткий итог прохождения и три причины
  finale() {
    const w = this.world, n = [...w.ents.values()].filter(e => e.type !== 'hub').length;
    const min = Math.max(1, Math.round(w.t / 60));
    const cells = [[min + ' мин', 'в игре'], [n, 'построек'], [w.delivered.iron || 0, 'железа на складе'], [w.burned.coal || 0, 'угля сожгла электростанция']];
    const box = $('#fin-stats'); box.textContent = '';
    for (const [v, l] of cells) { const d = document.createElement('div'); const b = document.createElement('b'); b.textContent = v; d.append(b, l); box.append(d); }
    $('#finale').hidden = false;
    $('#fin-close').focus();
  }

  // что с постройкой: строка состояния — общая для карточки и подсказки у курсора
  status(e) {
    const w = this.world, st = w.stateOf(e);
    if (e.type === 'hub') return ['Склад', 'ok', this.hubText()];
    if (e.type === 'pole') return st === 'ok' ? ['В сети', 'ok', 'Даёт ток постройкам в синей зоне вокруг себя и передаёт его дальше по проводу.'] : ['Нет тока', 'bad', 'Провод не дотягивается до склада или до столба в сети — поставь ещё столб между ними.'];
    if (e.type === 'chest') return [`Внутри ${e.total} из ${BAL.chestCap}`, 'ok', ''];
    if (e.type === 'belt') return st === 'jam' ? ['Конец ленты стоит', 'wait', 'Предметы ждут в конце: поставь манипулятор, который их заберёт.'] : ['Везёт', 'ok', `Две дорожки, предметов: ${beltItems(e).length}. В здания лента не кладёт — для этого манипулятор.`];
    const [label, cls] = STATE[st];
    const power = { nopower: 'Вне электросети: поставь столб рядом, чтобы постройка попала в синюю зону.', nofuel: 'Электростанции на складе нечего жечь: накопай уголь или привези его лентой с манипулятором в склад.' };
    let why = power[st] || '';
    if (e.type === 'drill' && !why) why = st === 'jam' ? 'У стрелки занято: на земле уже лежит добытое — подбери (F) или поставь ленту, печь или ящик.' : `Добывает: ${low(e.res)}, штука за две секунды.`;
    if (e.type === 'furnace' && !why) why = e.job ? `Плавит: ${low(SMELT[e.inK] || e.job.k)}.` : st === 'jam' ? 'Выход полон — забери слитки или поставь манипулятор.' : 'Ждёт руду: бур или манипулятор кладут её сами.';
    if (e.type === 'inserter') {
      const n = x => !x ? 'пусто' : x.type === 'hub' ? 'склад' : BUILDINGS[x.type].name.toLowerCase();
      const src = w.back(e), dst = w.front(e);
      why = `Берёт: ${n(src)} → кладёт: ${n(dst)}.` + (why ? ' ' + why : '');
      if (!power[st] && (!src || !dst)) why += ' ' + (!src ? 'Сзади' : 'Спереди') + ' нужна постройка — R развернёт.';
    }
    return [label, cls, why];
  }

  // склад — он же электростанция: сколько топлива и на сколько его хватит при нынешних постройках
  hubText() {
    const w = this.world;
    let rate = 0;
    for (const e of w.ents.values()) if (needsPower(e.type) && e.pow) rate += e.type === 'drill' ? BUILDINGS.drill.power / BAL.drillTime : e.type === 'furnace' ? BUILDINGS.furnace.power / BAL.smeltTime : BUILDINGS.inserter.power / (BAL.inserterTo + BAL.inserterBack);
    const left = w.fuelLeft(), min = rate ? Math.floor(left / rate / 60) : 0;
    const fuel = `Угля ${w.stock.coal || 0}${w.stock.wood ? `, дерева ${w.stock.wood}` : ''}`;
    return 'Общие запасы завода и электростанция: склад жжёт уголь из запасов и даёт ток постройкам в синей зоне и по столбам. ' +
      (left <= 0 ? 'Топливо кончилось — всё стоит! Накопай уголь или привези его лентой.' : `${fuel}: хватит ${rate ? (min ? `примерно на ${min} мин` : 'меньше чем на минуту') : 'надолго — пока ничего не работает'}.`) +
      ' Лента сама в склад не сгружает — в конце ленты нужен манипулятор.';
  }

  renderInfo() {
    const e = this.ren.sel, box = this.info;
    if (!e || !$('#craft').hidden) { box.hidden = true; return; }
    box.hidden = false;
    const w = this.world;
    const [label, cls, why] = this.status(e);
    $('#info-name').textContent = e.type === 'hub' ? 'Склад' : BUILDINGS[e.type].name;
    const stEl = $('#info-state'); stEl.textContent = e.type === 'hub' ? '' : label; stEl.className = cls;
    $('#info-text').textContent = why + (!this.game.near(e) && e.type !== 'hub' ? ' Чтобы трогать руками, подойди ближе.' : '');
    // ячейки: топливо, сырьё, готовое — как в окне постройки в играх жанра
    const slots = [];
    if (e.type === 'furnace') { slots.push(['Руда', e.inK || 'iron_ore', e.inN, e.job ? e.job.t : 0]); slots.push(['Готово', e.outK || 'iron', e.outN]); }
    if (e.type === 'inserter') slots.push(['В руке', e.hand || 'iron', e.hand ? 1 : 0]);
    if (e.type === 'chest') for (const [k, n] of Object.entries(e.items).slice(0, 6)) slots.push([nm(k), k, n]);
    const key = JSON.stringify(slots.map(s => [s[1], s[2], Math.round((s[3] || 0) * 20)]));
    if (key !== this.slotKey) {
      this.slotKey = key;
      const box2 = $('#info-slots'); box2.replaceChildren();
      for (const [title, k, n, p] of slots) {
        const d = document.createElement('div'); d.className = 'slot';
        const sq = document.createElement('div'); sq.className = 'sq' + (n ? '' : ' empty'); sq.title = nm(k);
        sq.append(this.img(k)); if (n) { const b = document.createElement('b'); b.textContent = n; sq.append(b); }
        const t = document.createElement('span'); t.textContent = title;
        d.append(sq);
        if (p !== undefined) { const bar = document.createElement('div'); bar.className = 'bar2'; const i = document.createElement('i'); i.style.width = Math.round(p * 100) + '%'; bar.append(i); d.append(bar); }
        d.append(t); box2.append(d);
      }
    }
    $('#info-rotate').hidden = !['belt', 'drill', 'inserter'].includes(e.type);
    $('#info-remove').hidden = e.type === 'hub';
    $('#info-ore').hidden = e.type !== 'furnace';
    $('#info-take').hidden = !(e.type === 'chest' && e.total) && !(e.type === 'furnace' && e.outN);
  }

  // подсказка у курсора: что это и что с ним можно сделать (только мышь)
  renderHover() {
    const el = $('#hovertip'), e = this.game.hoverEnt, m = this.mouse();
    if (this.touch || !e || !m || this.game.tool || this.game.dis || this.ren.sel === e) { el.hidden = true; return; }
    const [label, cls, why] = this.status(e);
    const keys = e.type === 'hub' ? 'ЛКМ — открыть'
      : ['ЛКМ — открыть', ['furnace', 'chest'].includes(e.type) ? 'Ctrl+ЛКМ — забрать, положить руду' : '', ['belt', 'drill', 'inserter'].includes(e.type) ? 'R — повернуть' : '', 'ПКМ (держать) — разобрать'].filter(Boolean).join(' · ');
    const html = `<b>${e.type === 'hub' ? 'Склад' : BUILDINGS[e.type].name}</b>${e.type === 'hub' ? '' : `<span class="s ${cls}">${label}</span><br>`}${why}<div class="k">${keys}</div>`;
    if (el.innerHTML !== html) el.innerHTML = html;
    el.hidden = false;
    const r = el.getBoundingClientRect();
    const x = Math.min(innerWidth - r.width - 8, m[0] + 18), y = Math.min(innerHeight - r.height - 8, m[1] + 18);
    el.style.transform = `translate(${x}px,${y}px)`;
  }
}

// ---------- содержимое разделов AI Workflow и Стек ----------
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function buildAbout() {
  const wf = document.getElementById('ab-wf'), st = document.getElementById('ab-st');
  wf.append(el('p', 'ab-lead', 'Игру сделал вместе с Claude Code. Код писал ИИ; я ставил задачи, играл в каждую сборку и решал, что оставить. Ниже — как это шло на самом деле, вместе с ошибками ИИ.'));
  const nums = el('div', 'ab-nums');
  for (const [v, l] of NUMS) { const d = el('div'); d.append(el('b', '', v), l); nums.append(d); }
  wf.append(nums, el('h3', '', 'Кто что делал'));
  const who = el('div', 'ab-who');
  for (const [k, name] of [['me', 'Я'], ['ai', 'ИИ']]) {
    const d = el('div'), ul = el('ul');
    for (const x of WHO[k]) ul.append(el('li', '', x));
    d.append(el('b', '', name), ul); who.append(d);
  }
  wf.append(who, el('h3', '', 'Как работали'));
  const how = el('dl', 'ab-how');
  for (const [k, v] of HOW) how.append(el('dt', '', k), el('dd', '', v));
  wf.append(how, el('h3', '', 'По этапам — нажми, чтобы раскрыть'));
  for (const s of STAGES) {
    const d = el('details', 'ab-st'), sum = el('summary', '', s.t);
    sum.append(el('em', '', s.time));
    const dl = el('dl');
    dl.append(el('dt', '', 'Задача'), el('dd', '', s.ask), el('dt', '', 'Что сделал ИИ'), el('dd', '', s.did),
      el('dt', 'bad', 'Где ошибся ИИ'), el('dd', '', s.err), el('dt', '', 'Как поправили'), el('dd', '', s.fix));
    d.append(sum, dl); wf.append(d);
  }
  wf.append(el('p', 'ab-foot', 'Подробно, по каждому шагу и с промптами — в файле AI_WORKLOG.md в репозитории.'));

  st.append(el('p', 'ab-lead', 'Всё работает в браузере, без сервера и сборки: открыл ссылку — играешь, на компьютере и на телефоне.'));
  const list = el('div', 'ab-stack');
  for (const [k, v, why] of STACK) { const d = el('div'); d.append(el('small', '', k), el('b', '', v), el('span', '', why)); list.append(d); }
  st.append(list);
}
