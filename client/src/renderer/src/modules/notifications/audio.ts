// The app's one AudioContext, for the little Web Audio sounds (chime.ts, the
// call ring). Kept off the hot path:
//
//   - Constructing the first AudioContext opens the audio device and blocks
//     the main thread for a long time (430–700 ms measured in Chromium). It
//     must never happen inside IRC event handling, so it is only ever made
//     from an idle callback: after the first user gesture (which also lets
//     it start under the autoplay policy), or, when a sound is due before
//     one, off the event path for that sound.
//   - A sound asked for while the context is ready plays from a task of its
//     own, not inline in whatever event asked for it.
//   - A gesture resumes a context the autoplay policy left suspended.
//
// Best effort throughout: silent where the webview won't start audio.

export type Play = (ac: AudioContext) => void;

let ctx: AudioContext | null = null;
let creating = false;
let armed = false;
// Sounds waiting for the context, one per name (a ring's repeats don't pile up).
const waiting = new Map<string, Play>();

type IdleWindow = { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number };

function audioCtor(): typeof AudioContext | undefined {
  const g = globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  return g.AudioContext ?? g.webkitAudioContext;
}

// Run `fn` when the main thread has nothing better to do (soon regardless).
function whenIdle(fn: () => void): void {
  const ric = (globalThis as IdleWindow).requestIdleCallback;
  if (typeof ric === 'function') ric(fn, { timeout: 1_000 });
  else setTimeout(fn, 50);
}

function resume(ac: AudioContext): void {
  if (ac.state === 'running') return;
  try { void ac.resume().catch(() => {}); } catch { /* ignore */ }
}

function create(): void {
  creating = false;
  if (!ctx) {
    const AC = audioCtor();
    if (!AC) { waiting.clear(); return; }
    try { ctx = new AC(); } catch { waiting.clear(); return; }
  }
  const ac = ctx;
  resume(ac);
  const due = Array.from(waiting.values());
  waiting.clear();
  for (const play of due) { try { play(ac); } catch { /* no audio */ } }
}

// Make the context soon, from an idle callback (never inline).
function ensureContext(): void {
  if (ctx || creating || !audioCtor()) return;
  creating = true;
  whenIdle(create);
}

const GESTURES = ['pointerdown', 'keydown'] as const;

function onGesture(): void {
  if (ctx) {
    resume(ctx);
    if (ctx.state === 'running') disarm();
  } else {
    ensureContext();
  }
}

function disarm(): void {
  if (!armed || typeof window === 'undefined') return;
  for (const t of GESTURES) window.removeEventListener(t, onGesture, true);
  armed = false;
}

/**
 * Get the context ready on the user's first gesture (and resume it on later
 * ones while the autoplay policy keeps it suspended). Cheap and idempotent;
 * the context itself is made from an idle callback after the gesture.
 */
export function armAudio(): void {
  if (armed || typeof window === 'undefined' || !audioCtor()) return;
  if (ctx?.state === 'running') return;
  armed = true;
  for (const t of GESTURES) window.addEventListener(t, onGesture, { capture: true, passive: true });
}

/**
 * Play a sound (`name` identifies it: a newer request replaces one still
 * waiting for the context). Never constructs the AudioContext or touches the
 * audio graph inline: it plays from a task of its own, once the context
 * exists.
 */
export function playSound(name: string, play: Play): void {
  if (!audioCtor()) return;
  armAudio();
  if (ctx) {
    const ac = ctx;
    setTimeout(() => {
      resume(ac);
      try { play(ac); } catch { /* no audio */ }
    }, 0);
    return;
  }
  waiting.set(name, play);
  ensureContext();
}

/** Drop a sound still waiting for the context (a ring that stopped). */
export function cancelSound(name: string): void {
  waiting.delete(name);
}

// Test seams.
export function __audioContextForTest(): AudioContext | null { return ctx; }
export function __resetAudioForTest(): void {
  disarm();
  ctx = null;
  creating = false;
  waiting.clear();
}
