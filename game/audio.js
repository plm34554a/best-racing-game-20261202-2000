// audio.js — every sound is synthesised with WebAudio at run time: an
// engine hum that follows speed, a scrape for the wall, countdown
// beeps and a small finish fanfare. No audio files, no network, and
// nothing starts until the player first interacts (browser autoplay
// rules), so the module is silent until ensure() is called from a
// gesture.

export function createAudio() {
  const audio = {
    ctx: null,
    muted: false,
    engine: null,
    engineGain: null,
    noise: null,
    noiseGain: null,
    noiseFilter: null,
  };

  /** Build the graph on first user gesture; safe to call repeatedly. */
  audio.ensure = () => {
    if (audio.ctx) {
      if (audio.ctx.state === 'suspended') void audio.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    audio.ctx = ctx;

    // Engine: a sawtooth plus a detuned square, low-passed.
    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    const osc2 = ctx.createOscillator();
    osc2.type = 'square';
    const engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 900;
    const engineGain = ctx.createGain();
    engineGain.gain.value = 0;
    osc1.connect(engineFilter);
    osc2.connect(engineFilter);
    engineFilter.connect(engineGain);
    engineGain.connect(ctx.destination);
    osc1.start();
    osc2.start();
    audio.engine = { osc1, osc2, filter: engineFilter };
    audio.engineGain = engineGain;

    // Skid/scrape: looped white noise through a band-pass.
    const len = ctx.sampleRate;
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;
    const noiseFilter = ctx.createBiquadFilter();
    noiseFilter.type = 'bandpass';
    noiseFilter.frequency.value = 900;
    noiseFilter.Q.value = 0.8;
    const noiseGain = ctx.createGain();
    noiseGain.gain.value = 0;
    noise.connect(noiseFilter);
    noiseFilter.connect(noiseGain);
    noiseGain.connect(ctx.destination);
    noise.start();
    audio.noise = noise;
    audio.noiseGain = noiseGain;
    audio.noiseFilter = noiseFilter;
  };

  /** Called every frame while racing: pitch follows speed. */
  audio.setEngine = (speed01, drifting, scraping, racing) => {
    if (!audio.ctx || !audio.engine) return;
    const t = audio.ctx.currentTime;
    const target = audio.muted || !racing ? 0 : 0.045 + speed01 * 0.05;
    audio.engineGain.gain.setTargetAtTime(target, t, 0.08);
    const freq = 55 + speed01 * 165 + (drifting ? 18 : 0);
    audio.engine.osc1.frequency.setTargetAtTime(freq, t, 0.06);
    audio.engine.osc2.frequency.setTargetAtTime(freq * 1.5 + 3, t, 0.06);
    audio.engine.filter.frequency.setTargetAtTime(500 + speed01 * 1400, t, 0.1);
    const noiseTarget =
      audio.muted || !racing ? 0 : scraping ? 0.16 : drifting ? 0.07 : 0;
    audio.noiseGain.gain.setTargetAtTime(noiseTarget, t, 0.06);
    audio.noiseFilter.frequency.setTargetAtTime(scraping ? 500 : 1100, t, 0.08);
  };

  function beep(freq, when, duration, volume) {
    if (!audio.ctx || audio.muted) return;
    const t = audio.ctx.currentTime + when;
    const osc = audio.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = freq;
    const gain = audio.ctx.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(volume, t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, t + duration);
    osc.connect(gain);
    gain.connect(audio.ctx.destination);
    osc.start(t);
    osc.stop(t + duration + 0.05);
  }

  /** Countdown: one short beep per light, a higher one for GO. */
  audio.countdownBeep = (light) => {
    if (light < 3) beep(440, 0, 0.16, 0.25);
    else beep(880, 0, 0.45, 0.3);
  };

  /** Finish: a rising four-note jingle. */
  audio.fanfare = () => {
    if (!audio.ctx) return;
    [523, 659, 784, 1047].forEach((f, i) => beep(f, i * 0.13, 0.32, 0.22));
  };

  audio.setMuted = (muted) => {
    audio.muted = muted;
    if (audio.ctx && audio.engineGain) {
      audio.engineGain.gain.setTargetAtTime(0, audio.ctx.currentTime, 0.05);
      audio.noiseGain.gain.setTargetAtTime(0, audio.ctx.currentTime, 0.05);
    }
  };

  return audio;
}
