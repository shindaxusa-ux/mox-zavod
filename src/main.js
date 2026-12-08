// Точка входа: собирает мир, инженера, обучение, 3D-отрисовку, управление и интерфейс, крутит цикл.
import { World } from './sim.js';
import { Engineer, mineTime } from './engineer.js';
import { Tasks } from './tasks.js';
import { Renderer3D } from './r3d.js';
import { Input } from './input.js';
import { Game } from './game.js';
import { UI } from './ui.js';
import { TOOL_ORDER } from './data.js';

const cv = document.getElementById('game');
const world = new World();
const eng = new Engineer(world);
const tasks = new Tasks(world, eng);
const ren = new Renderer3D(cv, world);
ren.eng = eng; ren.tasks = tasks;

try {
  await ren.load();
} catch (err) {
  document.getElementById('loading').textContent = 'Не загрузились модели. Обнови страницу.';
  throw err;
}
document.getElementById('loading').remove();

// палец или мышь: от этого зависят подсказки и джойстик
const touch = matchMedia('(pointer: coarse)').matches;
document.body.classList.toggle('touch', touch);

const game = new Game(world, ren, eng);
game.touch = touch; ren.game = game;
const ui = new UI(game, world, ren, tasks, touch);
const input = new Input(cv, ren, game, document.getElementById('stick'));
ui.mouse = () => input.mouse;

eng.onMine = (item, x, y) => { ren.floatItem(item, x, y); ui.tick(true); };
tasks.onNext = t => {
  if (t.id === 'free') ui.finale();
  else ui.toast('Готово! Дальше: ' + t.title.toLowerCase());
  ui.refresh();
};

const ro = new ResizeObserver(() => ren.resize());
ro.observe(cv);
ren.resize();
if (ren.W < 600) ren.cam.z = 40;
ren.follow(0, true);

addEventListener('keydown', e => {
  if (e.target.closest && e.target.closest('input,textarea')) return;
  const c = e.code;
  // открыт раздел AI Workflow / Стек — игра клавиш не слышит, Esc закрывает
  if (!document.getElementById('about').hidden) { if (c === 'Escape') ui.about(null); return; }
  if (c === 'KeyR') game.rotate(e.shiftKey ? -1 : 1);
  else if (c === 'KeyQ' && (game.tool || game.hoverEnt)) game.pipette();
  else if (c === 'Escape' || c === 'KeyQ') {
    if (game.tool) game.setTool(game.tool);
    else if (!document.getElementById('finale').hidden) document.getElementById('finale').hidden = true;
    else if (!document.getElementById('craft').hidden) ui.toggleCraft(false);
    else { ren.sel = null; ui.refresh(); }
  }
  else if (c === 'KeyE' || c === 'KeyI') ui.toggleCraft();
  else if (c === 'KeyF') game.pickup();
  else if (c === 'KeyX' || c === 'Delete') game.setTool('remove');
  else if (/^Digit[1-6]$/.test(c)) game.setTool(TOOL_ORDER[+c.slice(5) - 1]);
});

// стрелка у края экрана, если цель задания за его пределами; полоска над тем, что копают или разбирают
const goal = document.getElementById('goal'), bar = document.getElementById('minebar');
function overlays() {
  const m = tasks.mark();
  const top = document.getElementById('hud').getBoundingClientRect().bottom + 8;
  const bottom = document.querySelector('#dock .bar').getBoundingClientRect().top - 8;
  if (m) {
    const s = m.s || 1, [sx, sy] = ren.toScreen(m.x + s / 2, m.y + s / 2, 0.5);
    const inside = sx > 24 && sx < ren.W - 24 && sy > top && sy < bottom;
    goal.hidden = inside;
    if (!inside) {
      const cx = ren.W / 2, cy = (top + bottom) / 2, dx = sx - cx, dy = sy - cy;
      const k = Math.min((ren.W / 2 - 34) / Math.abs(dx || 1e-6), ((bottom - top) / 2 - 26) / Math.abs(dy || 1e-6));
      goal.style.transform = `translate(${cx + dx * k}px,${cy + dy * k}px) rotate(${Math.atan2(dy, dx)}rad)`;
    }
  } else goal.hidden = true;
  const d = game.dis;
  if (d || (eng.state === 'mine' && eng.mine)) {
    const t = d ? d.e : eng.mine, s = d ? d.e.w : 1;
    const [x, y] = ren.toScreen(t.x + s / 2, t.y + s / 2, d ? 1.2 + s * 0.4 : 1.1);
    bar.hidden = false;
    bar.classList.toggle('dis', !!d);
    bar.style.transform = `translate(${x}px,${y}px)`;
    bar.style.setProperty('--p', d ? Math.min(1, d.t) : Math.min(1, eng.work / mineTime(world.resAt(t.x, t.y))));
  } else bar.hidden = true;
}

// фиксированный шаг симуляции, отрисовка по кадрам
const STEP = 1 / 60;
let acc = 0, last = performance.now(), deliveredSeen = 0;
function step() {
  eng.setMove(...input.vec());
  eng.tick(STEP); world.tick(STEP); game.tick(STEP);
  const d = Object.values(world.delivered).reduce((a, b) => a + b, 0);
  if (d > deliveredSeen) { ren.pulse = 1; deliveredSeen = d; }
}
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  acc += dt;
  let n = 0;
  while (acc >= STEP && n < 6) { step(); acc -= STEP; n++; }
  if (n === 6) acc = 0;
  input.frame();
  ren.draw(dt);
  overlays();
  ui.tick();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// для проверки ИИ и тестов в браузере
window.__WORLD__ = world; window.__ENG__ = eng; window.__GAME__ = game; window.__REN__ = ren; window.__IN__ = input; window.__UI__ = ui;
window.render_game_to_text = () => JSON.stringify({
  ...world.summary(), tool: game.tool, dir: game.dir,
  task: tasks.cur.id, eng: { x: +eng.x.toFixed(2), y: +eng.y.toFixed(2), state: eng.state, mine: eng.mine },
  cam: { x: +ren.cam.x.toFixed(1), y: +ren.cam.y.toFixed(1), z: Math.round(ren.cam.z) },
});
window.advance = sec => { for (let i = 0, n = Math.round(sec / STEP); i < n; i++) step(); ren.draw(1 / 60); ui.tick(true); return window.render_game_to_text(); };
