import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { armAudio, playSound, __audioContextForTest, __resetAudioForTest } from './audio';
import { chime, __resetChimeForTest } from './chime';
import { startRing, stopRing } from '../../screens/Friends/ring';
import { Notifier, type NotifyEvent } from '../ui/notifier';
import { __resetNotificationSettingsCache } from '../ui/notifications.store';

// A stand-in AudioContext that counts constructions and sounds played.
class FakeAudioContext {
  static made = 0;
  static oscillators = 0;
  state: 'suspended' | 'running' = 'running';
  currentTime = 0;
  destination = {};
  resume = vi.fn(async () => { this.state = 'running'; });
  constructor() { FakeAudioContext.made++; }
  createOscillator() {
    FakeAudioContext.oscillators++;
    return { type: '', frequency: { value: 0 }, connect: (g: unknown) => g, start: () => {}, stop: () => {} };
  }
  createGain() {
    return {
      gain: { setValueAtTime: () => {}, linearRampToValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
      connect: (d: unknown) => d,
    };
  }
}

// requestIdleCallback under test control.
let idle: Array<() => void> = [];
const runIdle = (): void => { const due = idle; idle = []; for (const fn of due) fn(); };

const g = globalThis as Record<string, unknown>;
let savedAC: unknown;
let savedRIC: unknown;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  savedAC = g.AudioContext;
  savedRIC = g.requestIdleCallback;
  g.AudioContext = FakeAudioContext;
  g.requestIdleCallback = (fn: () => void) => { idle.push(fn); return idle.length; };
  FakeAudioContext.made = 0;
  FakeAudioContext.oscillators = 0;
  idle = [];
  __resetAudioForTest();
  __resetChimeForTest();
});

afterEach(() => {
  stopRing();
  __resetAudioForTest();
  g.AudioContext = savedAC;
  g.requestIdleCallback = savedRIC;
  vi.useRealTimers();
});

describe('notification chime', () => {
  it('never constructs the AudioContext while handling a notification', () => {
    localStorage.clear();
    __resetNotificationSettingsCache();
    const n = new Notifier();
    n.setFocusedForTest(true); // a toast + chime, no OS banner
    const ev: NotifyEvent = { serverId: 's1', channel: '#general', from: 'alice', text: 'hey', kind: 'mention' };
    n.notify(ev);
    expect(FakeAudioContext.made).toBe(0);
    expect(FakeAudioContext.oscillators).toBe(0);
    // Made (and the chime played) from an idle callback, off the event path.
    runIdle();
    expect(FakeAudioContext.made).toBe(1);
    expect(FakeAudioContext.oscillators).toBe(2);
  });

  it('is made after the first gesture, from an idle callback, not in the handler', () => {
    armAudio();
    window.dispatchEvent(new Event('pointerdown'));
    expect(FakeAudioContext.made).toBe(0);
    runIdle();
    expect(FakeAudioContext.made).toBe(1);
    // A later chime reuses it and plays from a task of its own.
    chime();
    expect(FakeAudioContext.oscillators).toBe(0);
    vi.advanceTimersByTime(0);
    expect(FakeAudioContext.oscillators).toBe(2);
    expect(FakeAudioContext.made).toBe(1);
    expect(idle).toHaveLength(0);
  });

  it('resumes a context the autoplay policy left suspended on the next gesture', () => {
    chime();
    runIdle();
    const ac = __audioContextForTest() as unknown as FakeAudioContext;
    ac.state = 'suspended';
    ac.resume.mockClear();
    window.dispatchEvent(new Event('keydown'));
    expect(ac.resume).toHaveBeenCalledOnce();
  });

  it('plays one chime for a burst of notifications', () => {
    chime();
    chime();
    runIdle();
    expect(FakeAudioContext.oscillators).toBe(2);
  });

  it('is silent without Web Audio', () => {
    g.AudioContext = undefined;
    playSound('x', () => { throw new Error('should not play'); });
    runIdle();
    vi.advanceTimersByTime(10);
    expect(__audioContextForTest()).toBeNull();
  });
});

describe('call ring', () => {
  it('does not construct the AudioContext inline, and a ring stopped first stays silent', () => {
    startRing();
    expect(FakeAudioContext.made).toBe(0);
    stopRing();
    runIdle();
    expect(FakeAudioContext.oscillators).toBe(0);
  });

  it('rings once the context exists, then every two seconds', () => {
    startRing();
    runIdle();
    expect(FakeAudioContext.oscillators).toBe(2);
    vi.advanceTimersByTime(2_001);
    expect(FakeAudioContext.oscillators).toBe(4);
    stopRing();
    vi.advanceTimersByTime(4_000);
    expect(FakeAudioContext.oscillators).toBe(4);
    expect(FakeAudioContext.made).toBe(1);
  });
});
