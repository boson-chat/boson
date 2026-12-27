// A short, soft two-note chime with an in-app notification (Web Audio, no
// files). Best effort: silent where the webview won't start audio. Called
// from IRC event handling, so it only asks for the sound: audio.ts makes the
// AudioContext and plays it off the event path.
import { playSound, type Play } from './audio';

let last = 0;

const twoNotes: Play = (ac) => {
  const t0 = ac.currentTime;
  for (const [i, f] of [[0, 880], [1, 1320]] as const) {
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = 'sine';
    o.frequency.value = f;
    const t = t0 + i * 0.09;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.045, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
    o.connect(g).connect(ac.destination);
    o.start(t);
    o.stop(t + 0.26);
  }
};

export function chime(): void {
  const now = Date.now();
  if (now - last < 800) return; // a burst of toasts: one chime
  last = now;
  playSound('chime', twoNotes);
}

// Test seam.
export function __resetChimeForTest(): void { last = 0; }
