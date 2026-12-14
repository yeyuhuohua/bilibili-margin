/**
 * The playhead runs from night (0) through totality to daylight (1). Reversing
 * keeps the same playhead, so neither the geometry nor the light jumps.
 */
import { h, svg } from '../dom';
import { uiReducedMotion, onUiMotionChange } from '../motion';

export type BinaryTheme = 'light' | 'dark';
export interface SunMoon {
  el: HTMLButtonElement;
  set(theme: BinaryTheme): BinaryTheme;
  toggle(): void;
}

let sequence = 0;
const clamp = (value: number) => Math.min(1, Math.max(0, value));
const smooth = (value: number) => { const x = clamp(value); return x * x * (3 - 2 * x); };
const between = (value: number, start: number, end: number) => smooth((value - start) / (end - start));
const daylight = .68;

const directions = Array.from({ length: 8 }, (_, i) => [Math.sin(i * Math.PI / 4), -Math.cos(i * Math.PI / 4)]);
const rays = Array.from({ length: 8 }, (_, i) => `<line x1="0" x2="0" y1="-11" y2="-15" transform="rotate(${i * 45})"/>`).join('');
const rayGroup = `<g fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round">${rays}</g>`;
const viewBox = 'viewBox="-24 -24 48 48" aria-hidden="true" focusable="false"';
const restingSun = svg(`<svg class="ts-station ts-station-sun" ${viewBox}><g transform="scale(.82)"><circle r="7" fill="none" stroke="currentColor" stroke-width="1.85"/>${rayGroup}</g></svg>`);
const restingMoon = svg(`<svg class="ts-station ts-station-moon" ${viewBox}><path d="M 0 -10 A 10 10 0 1 0 10 1 A 7.6 7.6 0 0 1 0 -10 Z" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round"/></svg>`);

export function createSunMoon(onSelect: (theme: BinaryTheme) => void, onReveal: (fade: number) => void): SunMoon {
  const id = `margin-eclipse-${++sequence}`;
  const glyph = svg(`<svg class="ts-glyph" ${viewBox}>
    <defs><mask id="${id}" x="-24" y="-24" width="48" height="48" maskUnits="userSpaceOnUse">
      <rect x="-24" y="-24" width="48" height="48" fill="white"/><circle class="ts-occluder" fill="black" r="12"/>
    </mask></defs>
    <circle class="ts-corona" r="12.85" fill="none" stroke="#ffce85" stroke-width="1.25"/>
    <circle class="ts-core" r="12.8" fill="#342d29"/>
    <circle class="ts-crescent" r="13" fill="#fff8ee" mask="url(#${id})"/>
    <circle class="ts-ring" r="12.85" fill="none" stroke="#ffdf9e" stroke-width="1.05"/>
    <circle class="ts-flare" r="1.65" fill="#fff7df"/>
    <path class="ts-rays" fill="none" stroke="#342d29" stroke-width="1.9" stroke-linecap="round"/>
  </svg>`) as SVGSVGElement;
  const occluder = glyph.querySelector<SVGCircleElement>('.ts-occluder')!;
  const core = glyph.querySelector<SVGCircleElement>('.ts-core')!;
  const ring = glyph.querySelector<SVGCircleElement>('.ts-ring')!;
  const corona = glyph.querySelector<SVGCircleElement>('.ts-corona')!;
  const flare = glyph.querySelector<SVGCircleElement>('.ts-flare')!;
  const beams = glyph.querySelector<SVGPathElement>('.ts-rays')!;
  const track = h('span', { class: 'ts-c', 'aria-hidden': 'true' });
  const bloom = h('span', { class: 'ts-bloom', 'aria-hidden': 'true' });
  const thumb = h('span', { class: 'ts-sm', 'aria-hidden': 'true' },
    h('span', { class: 'ts-edge' }), glyph);
  const sun = restingSun.cloneNode(true) as SVGSVGElement;
  const moon = restingMoon.cloneNode(true) as SVGSVGElement;
  const button = h('button', { class: 'ts', type: 'button', role: 'switch', 'aria-label': '暗色主题' },
    track, bloom, sun, moon, thumb);

  let requested: BinaryTheme | undefined;
  let presented: BinaryTheme = 'dark';
  let phase = 0;
  let frame = 0;
  let lastTime = 0;
  let gesture: { id: number; x: number; origin: number; distance: number; moved: boolean } | undefined;
  let suppressClick = false;
  let destroyed = false;
  let onScreen = true;

  // Skip steady SVG attributes outside their animation intervals.
  let previous = NaN;
  const changes = (a: number, b: number) => !(previous <= a && phase <= a || previous >= b && phase >= b);
  function draw() {
    if (previous === phase) return;
    button.dataset.progress = phase.toFixed(4);
    const travel = .46 * between(phase, 0, .23) + .08 * between(phase, .23, .63) + .46 * between(phase, .63, 1);
    const swell = Math.sin(Math.PI * travel);
    const sx = 1 + swell * .09, sy = 1 - swell * .04;
    thumb.style.transform = `translateX(${(1 - travel) * (44 / 38) * 100}%) scale(${sx}, ${sy})`;
    glyph.style.transform = `translate(-50%, -50%) scale(${1/sx}, ${1/sy})`;
    if (changes(0, 0.15)) {
      sun.style.opacity = String(.83 * (1 - between(phase, 0, .15)));
    }
    if (changes(0.76, 1)) {
      moon.style.opacity = String(.80 * between(phase, .76, 1));
    }
    // The same lit disc stays in place as its offset occluder closes over it.
    const eclipse = between(phase, .08, .28);
    const offset = 1 - eclipse;
    const raysOut = between(phase, .61, .82);
    const shrink = between(phase, .64, .92);
    const radius = 12.8 - 5.7 * shrink;
    const totality = between(phase, .15, .29) * (1 - between(phase, .59, .70));
    const highlight = totality * between(phase, .26, .43) * (1 - between(phase, .49, .61));
    if (changes(0.08, 0.28)) {
      occluder.setAttribute('cx', String(6.3 * offset));
      occluder.setAttribute('cy', String(-6.3 * offset));
      occluder.setAttribute('r', String(12 + 1.4 * eclipse));
    }
    if (changes(0.64, 0.92)) {
      core.setAttribute('r', String(radius));
    }
    if (changes(.16, .30) || changes(.60, .86)) {
      core.style.opacity = String(.42 * between(phase, .16, .30) + .58 * between(phase, .60, .86));
    }
    if (changes(0.15, 0.7)) {
      ring.style.opacity = String(totality);
      corona.style.opacity = String(totality * .7 + highlight * .25);
    }
    if (changes(0.26, 0.61)) {
      const angle = (-54 + 29 * between(phase, .27, .58)) * Math.PI / 180;
      flare.setAttribute('cx', String(12.85 * Math.cos(angle)));
      flare.setAttribute('cy', String(12.85 * Math.sin(angle)));
      flare.style.opacity = String(highlight);
    }
    if (changes(0.61, 0.92)) {
      const start = radius + 1.6 + 2.3 * raysOut;
      const end = start + 4 * raysOut;
      beams.style.opacity = String(between(phase, .61, .70));
      beams.setAttribute('d', raysOut ? directions.map(([x, y]) => (
        `M${x * start},${y * start}L${x * end},${y * end}`
      )).join('') : '');
    }
    if (changes(0.58, 0.96)) {
      bloom.style.opacity = String(.64 * between(phase, .58, .72) * (1 - between(phase, .72, .96)));
    }
    bloom.style.transform = `translateX(${(0.5 - travel) * 18}%) scale(${.63 + .4 * raysOut})`;
    previous = phase;
  }

  const endpoint = () => requested === 'light' ? 1 : 0;
  function stop() {
    cancelAnimationFrame(frame);
    frame = lastTime = 0;
    button.classList.remove('moving');
  }
  function settle(reveal: boolean) {
    stop();
    phase = endpoint();
    const changed = requested !== presented;
    if (requested) presented = requested;
    draw();
    if (reveal && changed) onReveal(0);
  }
  function tick(now: number) {
    frame = 0;
    if (destroyed) return;
    if (!button.isConnected || document.hidden || !onScreen || uiReducedMotion()) { settle(true); return; }
    const target = endpoint();
    const duration = target ? 2650 : 2320;
    const elapsed = lastTime ? now - lastTime : 0;
    lastTime = now;
    // A pointer reversal keeps the last rendered frame, including the corona.
    phase = clamp(phase + (target ? 1 : -1) * elapsed / duration);
    draw();
    const visible = phase >= daylight ? 'light' : 'dark';
    if (visible !== presented) {
      presented = visible;
      onReveal(target ? 490 : 320);
    }
    if (phase === target) stop();
    else frame = requestAnimationFrame(tick);
  }
  function label(theme: BinaryTheme) {
    button.title = theme === 'dark' ? '切换到亮色' : '切换到暗色';
    button.setAttribute('aria-checked', String(theme === 'dark'));
    button.dataset.state = theme;
  }
  function activate(theme: BinaryTheme, animate: boolean) {
    if (destroyed || !requested) return;
    const changed = requested !== theme;
    requested = theme;
    label(theme);
    if (!animate || uiReducedMotion() || document.hidden || !onScreen) settle(!changed);
    else if (!frame) {
      button.classList.add('moving');
      frame = requestAnimationFrame(tick);
    }
    if (changed) onSelect(theme);
  }
  function toggle(animate = false) {
    activate(requested === 'dark' ? 'light' : 'dark', animate);
  }
  function set(theme: BinaryTheme): BinaryTheme {
    if (requested !== theme) {
      gesture = undefined;
      button.classList.remove('dragging');
      requested = theme;
      label(theme);
      settle(false);
    }
    return presented;
  }

  button.addEventListener('click', event => {
    if (event.detail && suppressClick) { suppressClick = false; return; }
    toggle(event.detail > 0);
  });
  button.addEventListener('pointerdown', event => {
    suppressClick = false;
    if (!event.isPrimary || event.button !== 0 || uiReducedMotion()) return;
    const rect = button.getBoundingClientRect();
    gesture = { id: event.pointerId, x: event.clientX, origin: phase, distance: rect.width * .5, moved: false };
    button.setPointerCapture(event.pointerId);
  });
  button.addEventListener('pointermove', event => {
    if (!gesture || gesture.id !== event.pointerId) return;
    if (!gesture.moved && Math.abs(event.clientX - gesture.x) <= 4) return;
    gesture.moved = true;
    button.classList.add('dragging');
    stop();
    // Let the gesture scrub through the eclipse, with totality in the middle.
    phase = clamp(gesture.origin + (gesture.x - event.clientX) / gesture.distance);
    draw();
  });
  const endGesture = (event: PointerEvent) => {
    if (gesture?.id !== event.pointerId) return;
    const moved = gesture.moved;
    gesture = undefined;
    button.classList.remove('dragging');
    if (!moved || !requested) return;
    suppressClick = true;
    activate(event.type === 'pointerup' ? (phase >= .5 ? 'light' : 'dark') : requested, true);
  };
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) button.addEventListener(event, endGesture);
  // Blur and page hiding can interrupt a captured drag without a pointerup.
  const cancelDrag = () => {
    if (!gesture) return;
    const { id, moved } = gesture;
    gesture = undefined;
    suppressClick = true;
    button.classList.remove('dragging');
    if (button.hasPointerCapture(id)) button.releasePointerCapture(id);
    if (moved) settle(true);
  };
  const finish = () => { cancelDrag(); if (frame) settle(true); };
  const visibility = () => { if (document.hidden) finish(); };
  window.addEventListener('blur', cancelDrag);
  document.addEventListener('visibilitychange', visibility);
  const stopMotion = onUiMotionChange(() => { if (uiReducedMotion()) finish(); });
  const intersection = new IntersectionObserver(([entry]) => {
    onScreen = entry.isIntersecting;
    if (!onScreen) finish();
  });
  intersection.observe(button);
  document.addEventListener('margin:page-dispose', () => {
    destroyed = true;
    stop();
    intersection.disconnect();
    window.removeEventListener('blur', cancelDrag);
    document.removeEventListener('visibilitychange', visibility);
    stopMotion();
  }, { once: true });
  return {
    el: button, set, toggle: () => toggle(),
  };
}
