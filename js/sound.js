/**
 * Zero-asset Web Audio API synthesizer for Japanese karuta & temple sound effects.
 */

class SoundManager {
  constructor() {
    this.enabled = true;
    this.ctx = null;
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
  }

  ensureContext() {
    if (!this.enabled || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  playFlip() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const dur = 0.065;
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (data.length * 0.28));
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1900, now);
    filter.Q.setValueAtTime(1.1, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(now);
  }

  playTone(freq, duration, type = 'triangle', volume = 0.12, delay = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playTono() {
    this.playTone(392, 0.14, 'triangle', 0.09);
  }

  playEmperor() {
    this.playTone(440, 0.18, 'triangle', 0.1);
    this.playTone(587.33, 0.26, 'sine', 0.09, 0.07);
  }

  playHime(isBig) {
    // Japanese Yo pentatonic chime (D - E - G - A - D)
    const notes = isBig ? [587.33, 659.25, 783.99, 880, 1174.66] : [587.33, 783.99, 880];
    notes.forEach((n, idx) => {
      this.playTone(n, isBig ? 0.38 : 0.26, 'triangle', 0.1, idx * 0.065);
    });
  }

  playBozu() {
    // Resonant low temple bell
    this.playTone(130.81, 0.85, 'sine', 0.18);
    this.playTone(261.63, 0.65, 'triangle', 0.06);
    this.playTone(311.13, 0.45, 'sine', 0.035);
  }

  playSemimaru() {
    // Dramatic biwa-inspired chord + deep resonance
    this.playTone(110, 1.0, 'sawtooth', 0.065);
    this.playTone(220, 0.72, 'triangle', 0.11, 0.04);
    this.playTone(329.63, 0.62, 'triangle', 0.09, 0.09);
    this.playTone(440, 0.55, 'sine', 0.07, 0.14);
  }

  playFanfare(won) {
    const notes = won
      ? [523.25, 659.25, 783.99, 1046.5]
      : [440, 392, 349.23, 293.66];
    notes.forEach((n, idx) => {
      this.playTone(n, won ? 0.45 : 0.35, 'triangle', 0.11, idx * 0.09);
    });
  }

  playStamp(tone = 'friendly') {
    switch (tone) {
      case 'friendly':
        this.playTone(523.25, 0.12, 'sine', 0.09);
        this.playTone(659.25, 0.16, 'sine', 0.09, 0.06);
        break;
      case 'praise':
        this.playTone(587.33, 0.09, 'triangle', 0.1);
        this.playTone(880, 0.14, 'triangle', 0.1, 0.055);
        break;
      case 'thanks':
        this.playTone(659.25, 0.14, 'sine', 0.09);
        this.playTone(783.99, 0.16, 'sine', 0.09, 0.06);
        this.playTone(1046.5, 0.22, 'sine', 0.075, 0.12);
        break;
      case 'panic':
        this.playTone(493.88, 0.1, 'sawtooth', 0.045);
        this.playTone(392, 0.16, 'sawtooth', 0.045, 0.06);
        break;
      case 'pray':
        this.playTone(587.33, 0.18, 'triangle', 0.085);
        this.playTone(783.99, 0.22, 'triangle', 0.085, 0.07);
        this.playTone(1174.66, 0.32, 'sine', 0.065, 0.14);
        break;
      case 'steal':
        this.playTone(523.25, 0.1, 'triangle', 0.095);
        this.playTone(659.25, 0.1, 'triangle', 0.095, 0.055);
        this.playTone(783.99, 0.18, 'triangle', 0.1, 0.11);
        break;
      case 'taunt':
        this.playTone(698.46, 0.09, 'square', 0.04);
        this.playTone(880, 0.09, 'square', 0.04, 0.065);
        this.playTone(1046.5, 0.18, 'triangle', 0.085, 0.13);
        break;
      case 'tease':
        this.playTone(523.25, 0.12, 'triangle', 0.085);
        this.playTone(466.16, 0.16, 'sine', 0.08, 0.08);
        break;
      default:
        this.playTone(587.33, 0.12, 'sine', 0.085);
    }
  }
}

export const soundFx = new SoundManager();
