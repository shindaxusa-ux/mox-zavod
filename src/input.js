// Управление: клавиши и джойстик ведут инженера, мышь и пальцы строят, копают и выбирают.
// Сам ничего не строит: зовёт действия игры (game.*). Клавиши — по физическим кнопкам (e.code),
// поэтому WASD работает и в русской раскладке.
const MOVE = {
  KeyW: [0, -1], ArrowUp: [0, -1], KeyS: [0, 1], ArrowDown: [0, 1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0],
};

export class Input {
  constructor(canvas, ren, game, stick) {
    this.cv = canvas; this.ren = ren; this.game = game;
    this.ptr = new Map();
    this.mode = null; this.pinch = null;
    this.mouse = null;          // экранная точка мыши — ghost пересчитывается каждый кадр
    this.keys = new Set();
    this.joy = [0, 0];
    const on = (t, f, o) => canvas.addEventListener(t, f.bind(this), o);
    on('pointerdown', this.down); on('pointermove', this.move); on('pointerup', this.up); on('pointercancel', this.up);
    on('pointerleave', e => { if (e.pointerType === 'mouse') { this.mouse = null; this.game.hover(null); } });
    on('wheel', this.wheel, { passive: false });
    on('contextmenu', e => e.preventDefault());
    addEventListener('keydown', e => { if (MOVE[e.code] && document.getElementById('about')?.hidden !== false) { this.keys.add(e.code); e.preventDefault(); } });
    addEventListener('keyup', e => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    if (stick) this.bindStick(stick);
  }

  // куда вести инженера: клавиши + джойстик
  vec() {
    let x = this.joy[0], y = this.joy[1];
    for (const k of this.keys) { x += MOVE[k][0]; y += MOVE[k][1]; }
    return [x, y];
  }

  pos(e) { const r = this.cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  world(p) { return this.ren.toWorld(...p); }
  frame() { if (this.mouse) this.game.hover(this.world(this.mouse)); }

  down(e) {
    this.cv.setPointerCapture(e.pointerId);
    const p = this.pos(e);
    this.ptr.set(e.pointerId, p);
    if (this.ptr.size === 2) {
      // второй палец: бросаем мазок, щипком меняем масштаб
      this.mode = 'pinch';
      const [a, b] = [...this.ptr.values()];
      this.pinch = Math.hypot(a[0] - b[0], a[1] - b[1]);
      this.game.strokeEnd(); this.game.release();
      return;
    }
    if (this.ptr.size > 2) return;
    const w = this.world(p), mouse = e.pointerType === 'mouse';
    if (e.button === 2) {
      // правая кнопка: по постройке — разбирать, по руде и дереву — копать, пока держишь
      this.mode = 'right';
      this.game.rightDown(w);
    } else if (e.button === 0 && e.ctrlKey && mouse) {
      // Ctrl+щелчок по постройке — быстрый перенос, как в жанре
      const t = this.game.world.entAt(Math.floor(w[0]), Math.floor(w[1]));
      if (t) this.game.fastTransfer(t);
    } else if (e.button === 0 && this.game.tool) {
      this.mode = 'paint';
      this.game.strokeStart(w);
    } else if (e.button === 0) {
      this.mode = 'press';
      this.game.press(w, mouse);
    }
  }

  move(e) {
    const p = this.pos(e);
    if (e.pointerType === 'mouse') this.mouse = p;
    if (!this.ptr.has(e.pointerId)) return;
    this.ptr.set(e.pointerId, p);
    if (this.mode === 'pinch' && this.ptr.size >= 2) {
      const [a, b] = [...this.ptr.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (this.pinch > 10) this.ren.zoomBy(d / this.pinch);
      this.pinch = d;
      return;
    }
    const w = this.world(p);
    if (this.mode === 'paint') { this.game.strokeMove(w); this.game.hover(w); }
    else if (this.mode === 'right') this.game.rightMove(w);
    else if (this.mode === 'press') this.game.drag(w);
  }

  up(e) {
    if (!this.ptr.has(e.pointerId)) return;
    this.ptr.delete(e.pointerId);
    if (this.mode === 'paint') this.game.strokeEnd();
    if (e.pointerType === 'mouse') this.game.release();
    if (this.ptr.size === 0) this.mode = null;
  }

  wheel(e) {
    e.preventDefault();
    this.ren.zoomBy(Math.exp(-e.deltaY * 0.0015));
  }

  // джойстик для пальца: тянешь кружок — инженер идёт, отпустил — встал
  bindStick(el) {
    const knob = el.querySelector('i'), R = 46;
    let id = null, c = null;
    const set = (x, y) => {
      let dx = x - c[0], dy = y - c[1];
      const d = Math.hypot(dx, dy);
      if (d > R) { dx *= R / d; dy *= R / d; }
      knob.style.transform = `translate(${dx}px,${dy}px)`;
      // малый наклон — шаг, от трети хода — полный бег
      const sp = Math.min(1, d / R / 0.35);
      const n = Math.hypot(dx, dy) || 1;
      this.joy = d < 6 ? [0, 0] : [dx / n * sp, dy / n * sp];
    };
    el.addEventListener('pointerdown', e => {
      e.preventDefault(); id = e.pointerId; el.setPointerCapture(id);
      const r = el.getBoundingClientRect(); c = [r.left + r.width / 2, r.top + r.height / 2];
      el.classList.add('on'); set(e.clientX, e.clientY);
    });
    el.addEventListener('pointermove', e => { if (e.pointerId === id) set(e.clientX, e.clientY); });
    const end = e => { if (e.pointerId !== id) return; id = null; this.joy = [0, 0]; knob.style.transform = ''; el.classList.remove('on'); };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  }
}
