import { startStar } from './star';

/** The opening screen (markup and styles in index.html and app.html): the star and the wheel, then a curtain that parts. */

const TURN_MS = 9_000;
/** On a fast load, long enough for the star to be seen rather than flash. */
const MIN_VISIBLE_MS = 1_000;
/** One loading state often follows another (environment, then app): wait for a pause between them. */
const SETTLE_MS = 120;

let startedAt = 0;
let stopStar = () => {};
let ready = false;
let opened = false;
let holds = 0;
let timer: number | undefined;

export function startSplash() {
  const star = document.querySelector<HTMLCanvasElement>('#splash .splash-star');
  if (!star) return;
  startedAt = performance.now();
  stopStar = startStar(star, TURN_MS);
  star.animate({ opacity: [0, 1] }, { duration: 300, easing: 'ease-out' });
}

/** Keeps the curtain closed until the returned function is called. */
export function holdSplash(): () => void {
  let held = true;
  holds++;
  window.clearTimeout(timer);
  return () => {
    if (!held) return;
    held = false;
    holds--;
    schedule();
  };
}

export function splashReady() {
  ready = true;
  schedule();
}

function schedule() {
  window.clearTimeout(timer);
  if (!ready || opened || holds > 0) return;
  timer = window.setTimeout(() => {
    // Two frames: the page behind is painted before it is revealed. In a background tab, this waits for the visitor.
    requestAnimationFrame(() => requestAnimationFrame(() => { if (holds === 0) open(); }));
  }, Math.max(SETTLE_MS, startedAt + MIN_VISIBLE_MS - performance.now()));
}

function open() {
  const splash = document.getElementById('splash');
  if (opened || !splash) return;
  opened = true;
  splash.style.pointerEvents = 'none';
  const finish = () => { stopStar(); splash.remove(); };

  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    splash.animate({ opacity: [1, 0] }, { duration: 250, fill: 'forwards' }).onfinish = finish;
    return;
  }

  const [left, right] = splash.querySelectorAll<HTMLElement>('.splash-half');
  splash.querySelector('.splash-wheel')?.animate({ opacity: [1, 0] }, { duration: 200, fill: 'forwards' });
  splash.querySelector('.splash-star')?.animate(
    { opacity: [1, 0], transform: ['none', 'scale(1.25)'] },
    { duration: 450, easing: 'ease-in', fill: 'forwards' },
  );
  const timing: KeyframeAnimationOptions = { duration: 920, delay: 300, easing: 'cubic-bezier(0.76, 0, 0.24, 1)', fill: 'forwards' };
  left.animate({ transform: ['none', 'translateX(-100%)'] }, timing);
  right.animate({ transform: ['none', 'translateX(100%)'] }, timing).onfinish = finish;
}
