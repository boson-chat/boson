// Run `fn` once, at the next animation frame: everything that happened since
// is drawn in one go (a burst of chat lines renders once per frame, not once
// per line). A hidden page gets no frames, so there (and where there's no
// requestAnimationFrame) it runs on a timeout instead; a frame that hasn't
// come within FALLBACK_MS runs it too. The page going hidden runs whatever
// is waiting at once, before anyone else hears of it (a capturing listener
// on the window): whoever saves state as the app goes to the background
// (DirectoryBloc) sees it up to date.
const FALLBACK_MS = 100;

const pending = new Set<() => void>();
let listening = false;

function listenForHidden(): void {
  if (listening || typeof window === 'undefined' || typeof document === 'undefined') return;
  listening = true;
  window.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden') return;
    for (const run of Array.from(pending)) run();
  }, true);
}

export function onNextFrame(fn: () => void): void {
  let done = false;
  let frame: number | null = null;
  const run = (): void => {
    if (done) return;
    done = true;
    pending.delete(run);
    if (frame !== null) cancelAnimationFrame(frame);
    clearTimeout(timer);
    fn();
  };
  const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
  if (!hidden && typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(run);
  const timer = setTimeout(run, frame === null ? 0 : FALLBACK_MS);
  pending.add(run);
  listenForHidden();
}
