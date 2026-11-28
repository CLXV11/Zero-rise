import type { AircraftId } from '../types/flight';

export type ScrapeSurface = 'building' | 'ground' | 'carrier' | 'aircraft';

export class FlightAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;

  // Persistent zero-GC multi-band aviation engine audio graph
  private rumbleGain: GainNode | null = null;
  private rumbleFilter: BiquadFilterNode | null = null;
  private washGain: GainNode | null = null;
  private washFilter: BiquadFilterNode | null = null;
  private chopGain: GainNode | null = null;
  private chopBaseGain: GainNode | null = null;
  private chopLfo: OscillatorNode | null = null;
  private chopDepth: GainNode | null = null;
  private turbineOsc: OscillatorNode | null = null;
  private turbineOsc2: OscillatorNode | null = null;
  private turbineGain: GainNode | null = null;
  private turbine2Gain: GainNode | null = null;
  private subOsc: OscillatorNode | null = null;
  private subFilter: BiquadFilterNode | null = null;
  private subGain: GainNode | null = null;
  private abCrackleFilter: BiquadFilterNode | null = null;
  private abCrackleGain: GainNode | null = null;
  private abCrackleBaseGain: GainNode | null = null;
  private abCrackleLfo: OscillatorNode | null = null;
  private abCrackleDepth: GainNode | null = null;
  private rollGain: GainNode | null = null;
  private rollFilter: BiquadFilterNode | null = null;
  private tireScrubFilter: BiquadFilterNode | null = null;
  private tireScrubGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;

  // Real-time external jet flyby Doppler & jet wash crackle channel
  private flybyTurbineOsc: OscillatorNode | null = null;
  private flybyTurbineFilter: BiquadFilterNode | null = null;
  private flybyTurbineGain: GainNode | null = null;
  private flybyAirFilter: BiquadFilterNode | null = null;
  private flybyAirGain: GainNode | null = null;
  private flybyWashFilter: BiquadFilterNode | null = null;
  private flybyWashGain: GainNode | null = null;
  private flybyCrackleFilter: BiquadFilterNode | null = null;
  private flybyCrackleModGain: GainNode | null = null;
  private flybyCrackleGain: GainNode | null = null;
  private flybyCrackleLfo: OscillatorNode | null = null;
  private flybyPanner: StereoPannerNode | null = null;

  // Procedural stereo reverb send & saturation curve
  private reverbSend: GainNode | null = null;
  private shockCurve: Float32Array<ArrayBuffer> | null = null;

  // Persistent interactive metallic friction & scrape synth channel
  private scrapeOsc1: OscillatorNode | null = null;
  private scrapeOsc2: OscillatorNode | null = null;
  private scrapeResFilter: BiquadFilterNode | null = null;
  private scrapeSynthGain: GainNode | null = null;
  private scrapeNoiseFilter: BiquadFilterNode | null = null;
  private scrapeNoiseGain: GainNode | null = null;

  // Underwater / swimming continuous ambience channel
  private waterFilter: BiquadFilterNode | null = null;
  private waterGain: GainNode | null = null;

  private noiseBuffer: AudioBuffer | null = null;
  private whiteNoiseBuffer: AudioBuffer | null = null;
  private outputFilter: BiquadFilterNode | null = null;
  private activeVoices: { endTime: number; priority: number; nodes: AudioNode[]; sources: AudioScheduledSourceNode[] }[] = [];
  private static readonly MAX_VOICES = 4;
  private muted = false;
  private lastStallBeep = 0;
  private lastLockBeep = 0;
  private lastGBreath = 0;
  private lastSparkCrackle = 0;
  private lastSparkBounce = 0;
  private lastTireScreech = 0;
  private lastMetallicImpact = 0;
  private lastOverGBeep = 0;
  private lastFlutterSound = 0;
  private lastEngineSputter = 0;
  private lastSonicBoom = 0;
  private lastGearWarning = 0;

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(m ? 0 : 0.45, this.ctx.currentTime, 0.05);
    }
  }

  private pruneVoices(now: number): void {
    for (let i = this.activeVoices.length - 1; i >= 0; i--) {
      if (this.activeVoices[i].endTime <= now) {
        const v = this.activeVoices[i];
        for (const n of v.nodes) {
          try { n.disconnect(); } catch { /* noop */ }
        }
        this.activeVoices.splice(i, 1);
      }
    }
  }

  private acquireVoice(endTime: number, priority = 1): {
    nodes: AudioNode[];
    sources: AudioScheduledSourceNode[];
    release: () => void;
  } | null {
    if (!this.ctx) return null;
    const now = this.ctx.currentTime;
    this.pruneVoices(now);

    if (this.activeVoices.length >= FlightAudio.MAX_VOICES) {
      // Find lowest-priority (or oldest) voice to steal if incoming voice has higher priority
      let stealIdx = -1;
      let lowestPri = priority;
      for (let i = 0; i < this.activeVoices.length; i++) {
        if (this.activeVoices[i].priority < lowestPri) {
          lowestPri = this.activeVoices[i].priority;
          stealIdx = i;
        }
      }
      if (stealIdx === -1) return null;
      const stolen = this.activeVoices[stealIdx];
      for (const s of stolen.sources) {
        try { s.stop(); } catch { /* noop */ }
      }
      for (const n of stolen.nodes) {
        try { n.disconnect(); } catch { /* noop */ }
      }
      this.activeVoices.splice(stealIdx, 1);
    }

    const entry: { endTime: number; priority: number; nodes: AudioNode[]; sources: AudioScheduledSourceNode[] } = {
      endTime,
      priority,
      nodes: [],
      sources: [],
    };
    this.activeVoices.push(entry);

    const release = () => {
      const idx = this.activeVoices.indexOf(entry);
      if (idx !== -1) this.activeVoices.splice(idx, 1);
      for (const n of entry.nodes) {
        try { n.disconnect(); } catch { /* noop */ }
      }
      entry.nodes.length = 0;
      entry.sources.length = 0;
    };

    return { nodes: entry.nodes, sources: entry.sources, release };
  }

  public unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const master = ctx.createGain();
    // Master protective lowpass filter + dynamics compressor before audioCtx.destination to eliminate clipping/static
    const outputFilter = ctx.createBiquadFilter();
    outputFilter.type = 'lowpass';
    outputFilter.frequency.value = 4800;
    outputFilter.Q.value = 0.65;
    this.outputFilter = outputFilter;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -20;
    comp.knee.value = 24;
    comp.ratio.value = 8;
    comp.attack.value = 0.004;
    comp.release.value = 0.18;
    master.gain.value = this.muted ? 0 : 0.4;
    master.connect(outputFilter);
    outputFilter.connect(comp);
    comp.connect(ctx.destination);

    // Seamless crossfaded Pink + Soft-Filtered Noise Buffers (zero loop-seam clicks or harsh hiss)
    const bufSize = Math.floor(ctx.sampleRate * 3.0);
    const fadeLen = Math.floor(ctx.sampleRate * 0.12);
    const totalLen = bufSize + fadeLen;
    const rawPink = new Float32Array(totalLen);
    const rawSoft = new Float32Array(totalLen);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let lpSoft = 0;
    for (let i = 0; i < totalLen; i++) {
      const white = Math.random() * 2 - 1;
      lpSoft = lpSoft * 0.56 + white * 0.44;
      rawSoft[i] = lpSoft * 0.62;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      const pink = (b0 + b1 + b2 + b3 + white * 0.04) * 0.18;
      rawPink[i] = Math.max(-1, Math.min(1, pink));
    }

    const noiseBuf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
    const whiteBuf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    const whiteData = whiteBuf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) {
      if (i < fadeLen) {
        const w = i / fadeLen;
        const gIn = Math.sin(w * Math.PI * 0.5);
        const gOut = Math.cos(w * Math.PI * 0.5);
        data[i] = rawPink[i] * gIn + rawPink[bufSize + i] * gOut;
        whiteData[i] = rawSoft[i] * gIn + rawSoft[bufSize + i] * gOut;
      } else {
        data[i] = rawPink[i];
        whiteData[i] = rawSoft[i];
      }
    }
    this.noiseBuffer = noiseBuf;
    this.whiteNoiseBuffer = whiteBuf;

    // 1. Deep Lowpass Rumble Layer (Jet Afterburner / Heavy Exhaust)
    const rumbleSrc = ctx.createBufferSource();
    rumbleSrc.buffer = noiseBuf;
    rumbleSrc.loop = true;
    const rumbleFilter = ctx.createBiquadFilter();
    rumbleFilter.type = 'lowpass';
    rumbleFilter.frequency.value = 140;
    rumbleFilter.Q.value = 0.7;
    const rumbleGain = ctx.createGain();
    rumbleGain.gain.value = 0;
    rumbleSrc.connect(rumbleFilter);
    rumbleFilter.connect(rumbleGain);
    rumbleGain.connect(master);
    rumbleSrc.start();

    // 2. Midband Jet Intake / Airflow Wash Layer
    const washSrc = ctx.createBufferSource();
    washSrc.buffer = noiseBuf;
    washSrc.loop = true;
    const washFilter = ctx.createBiquadFilter();
    washFilter.type = 'bandpass';
    washFilter.frequency.value = 440;
    washFilter.Q.value = 0.55;
    const washGain = ctx.createGain();
    washGain.gain.value = 0;
    washSrc.connect(washFilter);
    washFilter.connect(washGain);
    washGain.connect(master);
    washSrc.start(ctx.currentTime + 0.37);

    // 3. Modulated Prop Layer (Turboprop & Piston blade thump)
    const chopSrc = ctx.createBufferSource();
    chopSrc.buffer = noiseBuf;
    chopSrc.loop = true;
    const chopFilter = ctx.createBiquadFilter();
    chopFilter.type = 'lowpass';
    chopFilter.frequency.value = 340;
    chopFilter.Q.value = 0.9;
    const chopGain = ctx.createGain();
    chopGain.gain.value = 0.55;
    const chopBaseGain = ctx.createGain();
    chopBaseGain.gain.value = 0;

    const chopLfo = ctx.createOscillator();
    chopLfo.type = 'sine';
    chopLfo.frequency.value = 20;
    const chopDepth = ctx.createGain();
    chopDepth.gain.value = 0.32;
    chopLfo.connect(chopDepth);
    chopDepth.connect(chopGain.gain);
    chopLfo.start();

    chopSrc.connect(chopFilter);
    chopFilter.connect(chopGain);
    chopGain.connect(chopBaseGain);
    chopBaseGain.connect(master);
    chopSrc.start(ctx.currentTime + 0.81);

    // Soft-clipping shockwave saturation curve for sonic booms & heavy ordnance (warm, zero harsh buzz)
    const curveLen = 512;
    const shockCurve: Float32Array<ArrayBuffer> = new Float32Array(new ArrayBuffer(curveLen * 4));
    for (let i = 0; i < curveLen; i++) {
      const x = (i * 2) / (curveLen - 1) - 1;
      shockCurve[i] = Math.tanh(x * 1.85);
    }
    this.shockCurve = shockCurve;

    // Lightweight Outdoor Echo/Reverb Network (replaces CPU-heavy ConvolverNode to eliminate mobile audio underruns)
    const reverbSend = ctx.createGain();
    reverbSend.gain.value = 0.7;
    const delayA = ctx.createDelay(0.5);
    delayA.delayTime.value = 0.135;
    const delayB = ctx.createDelay(0.5);
    delayB.delayTime.value = 0.215;
    const reverbLp = ctx.createBiquadFilter();
    reverbLp.type = 'lowpass';
    reverbLp.frequency.value = 1350;
    const reverbFb = ctx.createGain();
    reverbFb.gain.value = 0.28;
    const reverbWet = ctx.createGain();
    reverbWet.gain.value = 0.22;
    reverbSend.connect(delayA);
    delayA.connect(reverbLp);
    reverbLp.connect(delayB);
    delayB.connect(reverbFb);
    reverbFb.connect(delayA);
    reverbLp.connect(reverbWet);
    reverbWet.connect(master);
    this.reverbSend = reverbSend;

    // 4. Clean Dual-Spool Sine Turbine & Fan Harmonics (zero harsh upper-harmonic buzz)
    const turbineOsc = ctx.createOscillator();
    turbineOsc.type = 'sine';
    turbineOsc.frequency.value = 220;
    const turbineGain = ctx.createGain();
    turbineGain.gain.value = 0;
    turbineOsc.connect(turbineGain);
    turbineGain.connect(master);
    turbineOsc.start();

    const turbineOsc2 = ctx.createOscillator();
    turbineOsc2.type = 'sine';
    turbineOsc2.frequency.value = 340;
    const turbine2Filter = ctx.createBiquadFilter();
    turbine2Filter.type = 'lowpass';
    turbine2Filter.frequency.value = 950;
    const turbine2Gain = ctx.createGain();
    turbine2Gain.gain.value = 0;
    turbineOsc2.connect(turbine2Filter);
    turbine2Filter.connect(turbine2Gain);
    turbine2Gain.connect(master);
    turbineOsc2.start();

    // 5. Warm Deep Sub-Bass Turbine Core (pure sine)
    const subOsc = ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.value = 46;
    const subFilter = ctx.createBiquadFilter();
    subFilter.type = 'lowpass';
    subFilter.frequency.value = 140;
    const subGain = ctx.createGain();
    subGain.gain.value = 0;
    subOsc.connect(subFilter);
    subFilter.connect(subGain);
    subGain.connect(master);
    subOsc.start();

    // 5b. Smooth Low-Passed Pink-Noise Afterburner Thrust Swell (zero sawtooth LFO crackle)
    const abCrackleSrc = ctx.createBufferSource();
    abCrackleSrc.buffer = noiseBuf;
    abCrackleSrc.loop = true;
    const abCrackleFilter = ctx.createBiquadFilter();
    abCrackleFilter.type = 'lowpass';
    abCrackleFilter.frequency.value = 240;
    abCrackleFilter.Q.value = 0.6;
    const abCrackleGain = ctx.createGain();
    abCrackleGain.gain.value = 1.0;
    const abCrackleBaseGain = ctx.createGain();
    abCrackleBaseGain.gain.value = 0;
    const abCrackleLfo = null;
    const abCrackleDepth = ctx.createGain();
    abCrackleDepth.gain.value = 0;
    abCrackleSrc.connect(abCrackleFilter);
    abCrackleFilter.connect(abCrackleGain);
    abCrackleGain.connect(abCrackleBaseGain);
    abCrackleBaseGain.connect(master);
    abCrackleSrc.start(ctx.currentTime + 0.47);

    // 6. Runway Tire Roll Rumble + Soft Asphalt Scrub (Pink Noise, zero harsh crackle)
    const rollSrc = ctx.createBufferSource();
    rollSrc.buffer = noiseBuf;
    rollSrc.loop = true;
    const rollFilter = ctx.createBiquadFilter();
    rollFilter.type = 'lowpass';
    rollFilter.frequency.value = 120;
    rollFilter.Q.value = 0.7;
    const rollGain = ctx.createGain();
    rollGain.gain.value = 0;
    rollSrc.connect(rollFilter);
    rollFilter.connect(rollGain);
    rollGain.connect(master);
    rollSrc.start(ctx.currentTime + 1.13);

    const tireScrubSrc = ctx.createBufferSource();
    tireScrubSrc.buffer = noiseBuf;
    tireScrubSrc.loop = true;
    const tireScrubFilter = ctx.createBiquadFilter();
    tireScrubFilter.type = 'bandpass';
    tireScrubFilter.frequency.value = 340;
    tireScrubFilter.Q.value = 0.7;
    const tireScrubGain = ctx.createGain();
    tireScrubGain.gain.value = 0;
    tireScrubSrc.connect(tireScrubFilter);
    tireScrubFilter.connect(tireScrubGain);
    tireScrubGain.connect(master);
    tireScrubSrc.start(ctx.currentTime + 0.61);

    // 6b. Velvety Airframe Wind Rush (Pink-Noise Bandpass modulated smoothly by airspeed)
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = noiseBuf;
    windSrc.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 260;
    windFilter.Q.value = 0.55;
    const windGain = ctx.createGain();
    windGain.gain.value = 0;
    windSrc.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(master);
    windSrc.start(ctx.currentTime + 0.19);

    // 6c. Real-Time Jet Flyby Doppler & Smooth Jet Wash Channel
    const flybyPanner = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    const flybyOut: AudioNode = flybyPanner || master;
    if (flybyPanner) {
      flybyPanner.connect(master);
      flybyPanner.connect(reverbSend);
    }

    const flybyTurbineOsc = ctx.createOscillator();
    flybyTurbineOsc.type = 'sine';
    flybyTurbineOsc.frequency.value = 260;
    const flybyTurbineFilter = ctx.createBiquadFilter();
    flybyTurbineFilter.type = 'lowpass';
    flybyTurbineFilter.frequency.value = 1400;
    flybyTurbineFilter.Q.value = 0.8;
    const flybyTurbineGain = ctx.createGain();
    flybyTurbineGain.gain.value = 0;
    flybyTurbineOsc.connect(flybyTurbineFilter);
    flybyTurbineFilter.connect(flybyTurbineGain);
    flybyTurbineGain.connect(flybyOut);
    flybyTurbineOsc.start();

    const flybyAirSrc = ctx.createBufferSource();
    flybyAirSrc.buffer = whiteBuf;
    flybyAirSrc.loop = true;
    const flybyAirFilter = ctx.createBiquadFilter();
    flybyAirFilter.type = 'bandpass';
    flybyAirFilter.frequency.value = 640;
    flybyAirFilter.Q.value = 0.7;
    const flybyAirGain = ctx.createGain();
    flybyAirGain.gain.value = 0;
    flybyAirSrc.connect(flybyAirFilter);
    flybyAirFilter.connect(flybyAirGain);
    flybyAirGain.connect(flybyOut);
    flybyAirSrc.start(ctx.currentTime + 0.29);

    const flybyWashSrc = ctx.createBufferSource();
    flybyWashSrc.buffer = noiseBuf;
    flybyWashSrc.loop = true;
    const flybyWashFilter = ctx.createBiquadFilter();
    flybyWashFilter.type = 'lowpass';
    flybyWashFilter.frequency.value = 340;
    flybyWashFilter.Q.value = 0.65;
    const flybyWashGain = ctx.createGain();
    flybyWashGain.gain.value = 0;
    flybyWashSrc.connect(flybyWashFilter);
    flybyWashFilter.connect(flybyWashGain);
    flybyWashGain.connect(flybyOut);
    flybyWashSrc.start(ctx.currentTime + 0.73);

    const flybyCrackleSrc = ctx.createBufferSource();
    flybyCrackleSrc.buffer = noiseBuf;
    flybyCrackleSrc.loop = true;
    const flybyCrackleFilter = ctx.createBiquadFilter();
    flybyCrackleFilter.type = 'bandpass';
    flybyCrackleFilter.frequency.value = 520;
    flybyCrackleFilter.Q.value = 0.6;
    const flybyCrackleModGain = ctx.createGain();
    flybyCrackleModGain.gain.value = 1.0;
    const flybyCrackleGain = ctx.createGain();
    flybyCrackleGain.gain.value = 0;
    const flybyCrackleLfo = null;
    flybyCrackleSrc.connect(flybyCrackleFilter);
    flybyCrackleFilter.connect(flybyCrackleModGain);
    flybyCrackleModGain.connect(flybyCrackleGain);
    flybyCrackleGain.connect(flybyOut);
    flybyCrackleSrc.start(ctx.currentTime + 1.07);

    // 7. Continuous Interactive Friction & Impact Scrape Channel (smooth non-harsh waveforms)
    const scrapeOsc1 = ctx.createOscillator();
    scrapeOsc1.type = 'triangle';
    scrapeOsc1.frequency.value = 520;
    const scrapeOsc2 = ctx.createOscillator();
    scrapeOsc2.type = 'sine';
    scrapeOsc2.frequency.value = 840;
    const scrapeResFilter = ctx.createBiquadFilter();
    scrapeResFilter.type = 'bandpass';
    scrapeResFilter.frequency.value = 720;
    scrapeResFilter.Q.value = 1.1;
    const scrapeSynthGain = ctx.createGain();
    scrapeSynthGain.gain.value = 0;
    scrapeOsc1.connect(scrapeResFilter);
    scrapeOsc2.connect(scrapeResFilter);
    scrapeResFilter.connect(scrapeSynthGain);
    scrapeSynthGain.connect(master);
    scrapeOsc1.start();
    scrapeOsc2.start();

    const scrapeNoiseSrc = ctx.createBufferSource();
    scrapeNoiseSrc.buffer = noiseBuf;
    scrapeNoiseSrc.loop = true;
    const scrapeNoiseFilter = ctx.createBiquadFilter();
    scrapeNoiseFilter.type = 'bandpass';
    scrapeNoiseFilter.frequency.value = 460;
    scrapeNoiseFilter.Q.value = 0.7;
    const scrapeNoiseGain = ctx.createGain();
    scrapeNoiseGain.gain.value = 0;
    scrapeNoiseSrc.connect(scrapeNoiseFilter);
    scrapeNoiseFilter.connect(scrapeNoiseGain);
    scrapeNoiseGain.connect(master);
    scrapeNoiseSrc.start(ctx.currentTime + 1.57);

    // 8. Continuous Underwater / Swimming Ambience
    const waterSrc = ctx.createBufferSource();
    waterSrc.buffer = noiseBuf;
    waterSrc.loop = true;
    const waterFilter = ctx.createBiquadFilter();
    waterFilter.type = 'lowpass';
    waterFilter.frequency.value = 180;
    waterFilter.Q.value = 0.65;
    const waterGain = ctx.createGain();
    waterGain.gain.value = 0;
    waterSrc.connect(waterFilter);
    waterFilter.connect(waterGain);
    waterGain.connect(master);
    waterSrc.start(ctx.currentTime + 0.43);

    this.ctx = ctx;
    this.master = master;
    this.rumbleGain = rumbleGain;
    this.rumbleFilter = rumbleFilter;
    this.washGain = washGain;
    this.washFilter = washFilter;
    this.chopGain = chopGain;
    this.chopBaseGain = chopBaseGain;
    this.chopLfo = chopLfo;
    this.chopDepth = chopDepth;
    this.turbineOsc = turbineOsc;
    this.turbineOsc2 = turbineOsc2;
    this.turbineGain = turbineGain;
    this.turbine2Gain = turbine2Gain;
    this.subOsc = subOsc;
    this.subFilter = subFilter;
    this.subGain = subGain;
    this.abCrackleFilter = abCrackleFilter;
    this.abCrackleGain = abCrackleGain;
    this.abCrackleBaseGain = abCrackleBaseGain;
    this.abCrackleLfo = abCrackleLfo;
    this.abCrackleDepth = abCrackleDepth;
    this.rollGain = rollGain;
    this.rollFilter = rollFilter;
    this.tireScrubFilter = tireScrubFilter;
    this.tireScrubGain = tireScrubGain;
    this.windFilter = windFilter;
    this.windGain = windGain;
    this.flybyTurbineOsc = flybyTurbineOsc;
    this.flybyTurbineFilter = flybyTurbineFilter;
    this.flybyTurbineGain = flybyTurbineGain;
    this.flybyAirFilter = flybyAirFilter;
    this.flybyAirGain = flybyAirGain;
    this.flybyWashFilter = flybyWashFilter;
    this.flybyWashGain = flybyWashGain;
    this.flybyCrackleFilter = flybyCrackleFilter;
    this.flybyCrackleModGain = flybyCrackleModGain;
    this.flybyCrackleGain = flybyCrackleGain;
    this.flybyCrackleLfo = flybyCrackleLfo;
    this.flybyPanner = flybyPanner;
    this.scrapeOsc1 = scrapeOsc1;
    this.scrapeOsc2 = scrapeOsc2;
    this.scrapeResFilter = scrapeResFilter;
    this.scrapeSynthGain = scrapeSynthGain;
    this.scrapeNoiseFilter = scrapeNoiseFilter;
    this.scrapeNoiseGain = scrapeNoiseGain;
    this.waterFilter = waterFilter;
    this.waterGain = waterGain;
  }

  public updateEngine(
    active: boolean,
    aircraftId: AircraftId,
    throttle: number,
    speedMs: number,
    stalling: boolean,
    onGround = false,
    gLoad = 1.0,
    hoverMode = false,
    tankMode = false
  ): void {
    if (
      !this.ctx ||
      !this.rumbleGain ||
      !this.rumbleFilter ||
      !this.washGain ||
      !this.washFilter ||
      !this.chopBaseGain ||
      !this.chopLfo ||
      !this.chopDepth ||
      !this.turbineOsc ||
      !this.turbineGain ||
      !this.subOsc ||
      !this.subFilter ||
      !this.subGain ||
      !this.rollGain ||
      !this.rollFilter ||
      !this.tireScrubFilter ||
      !this.tireScrubGain ||
      !this.windFilter ||
      !this.windGain
    ) {
      return;
    }
    const now = this.ctx.currentTime;
    if (!active || this.muted) {
      this.rumbleGain.gain.setTargetAtTime(0, now, 0.08);
      this.washGain.gain.setTargetAtTime(0, now, 0.08);
      this.chopBaseGain.gain.setTargetAtTime(0, now, 0.08);
      this.turbineGain.gain.setTargetAtTime(0, now, 0.08);
      this.turbine2Gain?.gain.setTargetAtTime(0, now, 0.08);
      this.subGain.gain.setTargetAtTime(0, now, 0.08);
      this.abCrackleBaseGain?.gain.setTargetAtTime(0, now, 0.06);
      this.rollGain.gain.setTargetAtTime(0, now, 0.08);
      this.tireScrubGain.gain.setTargetAtTime(0, now, 0.08);
      this.windGain.gain.setTargetAtTime(0, now, 0.08);
      return;
    }

    // Deep runway tire rumble + asphalt scrub noise (zero whistling oscillators)
    const groundSpd = onGround && speedMs > 4 ? Math.min(1, (speedMs - 4) / 85) : 0;
    const rollVol = groundSpd * 0.19;
    this.rollFilter.frequency.setTargetAtTime(95 + groundSpd * 85, now, 0.06);
    this.rollGain.gain.setTargetAtTime(rollVol, now, 0.06);
    this.tireScrubFilter.frequency.setTargetAtTime(310 + groundSpd * 340, now, 0.06);
    this.tireScrubGain.gain.setTargetAtTime(groundSpd * 0.045, now, 0.06);

    // Bandpass-filtered velvety airflow wind rush driven by airspeed & G-load
    const gExcess = Math.max(0, Math.abs(gLoad - 1) - 0.35);
    const windHz = Math.min(620, 145 + speedMs * 1.45 + Math.min(180, gExcess * 28));
    const windVol = Math.min(
      0.16,
      Math.max(0, speedMs - 16) * 0.00036 + (!onGround ? Math.min(0.08, gExcess * 0.011) : 0)
    );
    this.windFilter.frequency.setTargetAtTime(windHz, now, 0.08);
    this.windGain.gain.setTargetAtTime(windVol, now, 0.08);

    const spdFactor = Math.min(1, speedMs / 350);
    const ab = throttle > 0.72 ? (throttle - 0.72) / 0.28 : 0;

    if (
      aircraftId === 'f18' ||
      aircraftId === 'sukhoi' ||
      aircraftId === 'f22' ||
      aircraftId === 'rafale' ||
      aircraftId === 'f14' ||
      aircraftId === 'f15' ||
      aircraftId === 'typhoon' ||
      aircraftId === 'su57' ||
      aircraftId === 'mig29' ||
      aircraftId === 'f4'
    ) {
      // Smooth heavy twin-engine fighter turbine + deep jet exhaust roar
      const heavyTwin = aircraftId === 'f14' || aircraftId === 'f15' || aircraftId === 'su57' || aircraftId === 'f4';
      this.rumbleFilter.frequency.setTargetAtTime((heavyTwin ? 90 : 98) + throttle * 112 + ab * 130, now, 0.08);
      this.rumbleGain.gain.setTargetAtTime((heavyTwin ? 0.13 : 0.11) + throttle * 0.2 + ab * 0.18, now, 0.08);

      this.washFilter.Q.setTargetAtTime(0.45, now, 0.08);
      this.washFilter.frequency.setTargetAtTime(215 + throttle * 360 + spdFactor * 320, now, 0.08);
      this.washGain.gain.setTargetAtTime(0.048 + throttle * 0.105 + spdFactor * 0.075 + ab * 0.045, now, 0.08);

      const tHz = (heavyTwin ? 162 : 178) + throttle * 142;
      this.turbineOsc.frequency.setTargetAtTime(tHz, now, 0.09);
      this.turbineGain.gain.setTargetAtTime(0.008 + throttle * 0.011, now, 0.09);
      this.turbineOsc2?.frequency.setTargetAtTime(tHz * 1.5, now, 0.09);
      this.turbine2Gain?.gain.setTargetAtTime(0.004 + throttle * 0.007 + ab * 0.002, now, 0.09);

      this.chopBaseGain.gain.setTargetAtTime(0, now, 0.06);
      this.subOsc.frequency.setTargetAtTime((heavyTwin ? 35 : 38) + throttle * 22, now, 0.09);
      this.subFilter.frequency.setTargetAtTime(118, now, 0.09);
      this.subGain.gain.setTargetAtTime((heavyTwin ? 0.032 : 0.026) + throttle * 0.048 + ab * 0.038, now, 0.09);

      this.abCrackleFilter?.frequency.setTargetAtTime(205 + ab * 140, now, 0.08);
      this.abCrackleBaseGain?.gain.setTargetAtTime(ab > 0.02 ? 0.032 + ab * 0.12 : 0, now, 0.08);
    } else if (aircraftId === 'f35' || aircraftId === 'f16' || aircraftId === 'gripen') {
      // Crisp single-engine high-thrust afterburning fighter turbine
      const isF35 = aircraftId === 'f35';
      this.rumbleFilter.frequency.setTargetAtTime((isF35 ? 86 : 98) + throttle * 108 + ab * 118, now, 0.08);
      this.rumbleGain.gain.setTargetAtTime(0.115 + throttle * 0.2 + ab * 0.18, now, 0.08);

      this.washFilter.Q.setTargetAtTime(0.48, now, 0.08);
      this.washFilter.frequency.setTargetAtTime((isF35 ? 195 : 225) + throttle * 330 + spdFactor * 290, now, 0.08);
      this.washGain.gain.setTargetAtTime(0.044 + throttle * 0.1 + spdFactor * 0.07 + ab * 0.045, now, 0.08);

      const tHz = (isF35 ? 155 : 194) + throttle * 138;
      this.turbineOsc.frequency.setTargetAtTime(tHz, now, 0.09);
      this.turbineGain.gain.setTargetAtTime(0.007 + throttle * 0.01, now, 0.09);
      this.turbineOsc2?.frequency.setTargetAtTime(tHz * 2.0, now, 0.09);
      this.turbine2Gain?.gain.setTargetAtTime(0.0025 + throttle * 0.005, now, 0.09);

      this.chopBaseGain.gain.setTargetAtTime(0, now, 0.06);
      this.subOsc.frequency.setTargetAtTime((isF35 ? 34 : 40) + throttle * 20, now, 0.09);
      this.subFilter.frequency.setTargetAtTime(isF35 ? 105 : 115, now, 0.09);
      this.subGain.gain.setTargetAtTime((isF35 ? 0.03 : 0.025) + throttle * 0.045 + ab * 0.038, now, 0.09);

      this.abCrackleFilter?.frequency.setTargetAtTime((isF35 ? 185 : 215) + ab * 130, now, 0.08);
      this.abCrackleBaseGain?.gain.setTargetAtTime(ab > 0.02 ? 0.028 + ab * 0.11 : 0, now, 0.08);
    } else if (aircraftId === 'megatron') {
      if (tankMode) {
        // Armored Cybertronian Tank: heavy diesel-fusion engine growl + rhythmic metal tread clatter
        const tankDrive = Math.min(1, speedMs / 38.9);
        this.rumbleFilter.frequency.setTargetAtTime(58 + throttle * 64 + tankDrive * 55, now, 0.09);
        this.rumbleGain.gain.setTargetAtTime(0.18 + throttle * 0.14 + tankDrive * 0.12, now, 0.09);

        this.washFilter.Q.setTargetAtTime(0.62, now, 0.09);
        this.washFilter.frequency.setTargetAtTime(140 + tankDrive * 190 + throttle * 80, now, 0.09);
        this.washGain.gain.setTargetAtTime(0.035 + tankDrive * 0.085, now, 0.09);

        // Low mechanical tread pulse using chop channel smoothly filtered
        this.chopLfo.frequency.setTargetAtTime(7.5 + tankDrive * 18.0, now, 0.08);
        this.chopDepth.gain.setTargetAtTime(tankDrive * 0.04, now, 0.08);
        this.chopBaseGain.gain.setTargetAtTime(tankDrive > 0.04 ? 0.02 + tankDrive * 0.055 : 0, now, 0.08);

        const tHz = 78 + throttle * 46 + tankDrive * 32;
        this.turbineOsc.frequency.setTargetAtTime(tHz, now, 0.09);
        this.turbineGain.gain.setTargetAtTime(0.015 + throttle * 0.012, now, 0.09);
        this.turbineOsc2?.frequency.setTargetAtTime(tHz * 0.5, now, 0.09);
        this.turbine2Gain?.gain.setTargetAtTime(0.014 + tankDrive * 0.014, now, 0.09);

        this.subOsc.frequency.setTargetAtTime(28 + throttle * 16 + tankDrive * 12, now, 0.09);
        this.subFilter.frequency.setTargetAtTime(92, now, 0.09);
        this.subGain.gain.setTargetAtTime(0.068 + throttle * 0.055 + tankDrive * 0.04, now, 0.09);
        this.abCrackleBaseGain?.gain.setTargetAtTime(0, now, 0.06);

        if (onGround && tankDrive > 0.05) {
          this.rollFilter.frequency.setTargetAtTime(115 + tankDrive * 95, now, 0.06);
          this.rollGain.gain.setTargetAtTime(tankDrive * 0.24, now, 0.06);
          this.tireScrubFilter.frequency.setTargetAtTime(240 + tankDrive * 220, now, 0.06);
          this.tireScrubGain.gain.setTargetAtTime(tankDrive * 0.065, now, 0.06);
        }
      } else {
        // Deep Cybertronian twin-fusion reactor energy hum + low-frequency plasma pulse
        const hoverBoost = hoverMode ? 1 : 0;
        this.rumbleFilter.frequency.setTargetAtTime(72 + throttle * 90 + ab * 125 + hoverBoost * 28, now, 0.09);
        this.rumbleGain.gain.setTargetAtTime(0.14 + throttle * 0.19 + ab * 0.18 + hoverBoost * 0.04, now, 0.09);

        this.washFilter.Q.setTargetAtTime(0.55, now, 0.09);
        this.washFilter.frequency.setTargetAtTime(165 + throttle * 260 + spdFactor * 280 + ab * 120, now, 0.09);
        this.washGain.gain.setTargetAtTime(
          (0.042 + throttle * 0.088 + spdFactor * 0.075 + ab * 0.045) * (hoverMode ? 0.38 : 1.0),
          now,
          0.09
        );

        const tHz = 104 + throttle * 94 + hoverBoost * 16;
        this.turbineOsc.frequency.setTargetAtTime(tHz, now, 0.09);
        this.turbineGain.gain.setTargetAtTime(0.016 + throttle * 0.017 + hoverBoost * 0.008, now, 0.09);
        this.turbineOsc2?.frequency.setTargetAtTime(tHz * (hoverMode ? 0.5 : 1.5), now, 0.09);
        this.turbine2Gain?.gain.setTargetAtTime(0.014 + throttle * 0.016 + ab * 0.006 + hoverBoost * 0.009, now, 0.09);

        this.chopBaseGain.gain.setTargetAtTime(0, now, 0.06);
        this.subOsc.frequency.setTargetAtTime(30 + throttle * 22 + hoverBoost * 8, now, 0.09);
        this.subFilter.frequency.setTargetAtTime(108 + ab * 30, now, 0.09);
        this.subGain.gain.setTargetAtTime(0.056 + throttle * 0.064 + ab * 0.046 + hoverBoost * 0.032, now, 0.09);

        this.abCrackleFilter?.frequency.setTargetAtTime(170 + ab * 110, now, 0.09);
        this.abCrackleBaseGain?.gain.setTargetAtTime(ab > 0.02 ? 0.022 + ab * 0.075 : 0, now, 0.09);
      }
    } else if (aircraftId === 'concorde' || aircraftId === 'sr71' || aircraftId === 'tu160') {
      // Deep 4-engine / twin supersonic bomber & cruiser thunder
      const isTu160 = aircraftId === 'tu160';
      const isConcorde = aircraftId === 'concorde';
      this.rumbleFilter.frequency.setTargetAtTime((isTu160 ? 74 : 84) + throttle * 102 + ab * 130, now, 0.08);
      this.rumbleGain.gain.setTargetAtTime((isTu160 ? 0.16 : 0.12) + throttle * 0.22 + ab * 0.2, now, 0.08);

      this.washFilter.Q.setTargetAtTime(0.45, now, 0.08);
      this.washFilter.frequency.setTargetAtTime((isTu160 ? 175 : 195) + throttle * 310 + spdFactor * 330, now, 0.08);
      this.washGain.gain.setTargetAtTime(0.055 + throttle * 0.11 + spdFactor * 0.08 + ab * 0.05, now, 0.08);

      const tHz = (isTu160 ? 148 : isConcorde ? 165 : 205) + throttle * 130;
      this.turbineOsc.frequency.setTargetAtTime(tHz, now, 0.09);
      this.turbineGain.gain.setTargetAtTime(0.007 + throttle * 0.01, now, 0.09);
      this.turbineOsc2?.frequency.setTargetAtTime(tHz * 0.5, now, 0.09);
      this.turbine2Gain?.gain.setTargetAtTime((isTu160 ? 0.011 : 0.007) + throttle * 0.01, now, 0.09);

      this.chopBaseGain.gain.setTargetAtTime(0, now, 0.06);
      this.subOsc.frequency.setTargetAtTime((isTu160 ? 27 : 30) + throttle * 18, now, 0.09);
      this.subFilter.frequency.setTargetAtTime(isTu160 ? 105 : 98, now, 0.09);
      this.subGain.gain.setTargetAtTime((isTu160 ? 0.048 : 0.032) + throttle * 0.054 + ab * 0.044, now, 0.09);

      this.abCrackleFilter?.frequency.setTargetAtTime((isTu160 ? 168 : 190) + ab * 120, now, 0.08);
      this.abCrackleBaseGain?.gain.setTargetAtTime(ab > 0.02 ? 0.032 + ab * 0.12 : 0, now, 0.08);
    } else if (aircraftId === 'a10' || aircraftId === 'airliner' || aircraftId === 'c17') {
      // Smooth High-Bypass 2- or 4-Engine Cargo & Airliner Turbofan
      const isC17 = aircraftId === 'c17';
      const fanSpd = Math.min(1, speedMs / 260);
      this.rumbleFilter.frequency.setTargetAtTime((isC17 ? 74 : 82) + throttle * 94, now, 0.09);
      this.rumbleGain.gain.setTargetAtTime((isC17 ? 0.12 : 0.085) + throttle * 0.19, now, 0.09);

      this.washFilter.Q.setTargetAtTime(0.5, now, 0.09);
      this.washFilter.frequency.setTargetAtTime((isC17 ? 185 : 200) + throttle * 320 + fanSpd * 280, now, 0.09);
      this.washGain.gain.setTargetAtTime(0.045 + throttle * 0.11 + fanSpd * 0.065, now, 0.09);

      const fanHz = (aircraftId === 'a10' ? 245 : isC17 ? 188 : 210) + throttle * 180;
      this.turbineOsc.frequency.setTargetAtTime(fanHz, now, 0.09);
      this.turbineGain.gain.setTargetAtTime(0.008 + throttle * 0.011, now, 0.09);
      this.turbineOsc2?.frequency.setTargetAtTime(fanHz * (isC17 ? 1.5 : 2.0), now, 0.09);
      this.turbine2Gain?.gain.setTargetAtTime(0.004 + throttle * 0.006, now, 0.09);

      this.chopBaseGain.gain.setTargetAtTime(0, now, 0.06);
      this.abCrackleBaseGain?.gain.setTargetAtTime(0, now, 0.06);
      this.subOsc.frequency.setTargetAtTime((isC17 ? 31 : 36) + throttle * 18, now, 0.09);
      this.subFilter.frequency.setTargetAtTime(112, now, 0.09);
      this.subGain.gain.setTargetAtTime((isC17 ? 0.032 : 0.018) + throttle * 0.038, now, 0.09);
    } else if (aircraftId === 'b2' || aircraftId === 'f117') {
      // Hushed Stealth Ducted Turbofan Rumble
      const fanSpd = Math.min(1, speedMs / 250);
      this.rumbleFilter.frequency.setTargetAtTime(76 + throttle * 82, now, 0.09);
      this.rumbleGain.gain.setTargetAtTime(0.08 + throttle * 0.16, now, 0.09);

      this.washFilter.Q.setTargetAtTime(0.5, now, 0.09);
      this.washFilter.frequency.setTargetAtTime(175 + throttle * 260 + fanSpd * 240, now, 0.09);
      this.washGain.gain.setTargetAtTime(0.035 + throttle * 0.095 + fanSpd * 0.06, now, 0.09);

      this.turbineOsc.frequency.setTargetAtTime(140 + throttle * 90, now, 0.09);
      this.turbineGain.gain.setTargetAtTime(0.003 + throttle * 0.005, now, 0.09);
      this.turbine2Gain?.gain.setTargetAtTime(0, now, 0.09);

      this.chopBaseGain.gain.setTargetAtTime(0, now, 0.06);
      this.abCrackleBaseGain?.gain.setTargetAtTime(0, now, 0.06);
      this.subOsc.frequency.setTargetAtTime(34 + throttle * 16, now, 0.09);
      this.subFilter.frequency.setTargetAtTime(98, now, 0.09);
      this.subGain.gain.setTargetAtTime(0.02 + throttle * 0.036, now, 0.09);
    } else {
      // Smooth V12 Warbird (P-51), 4-Engine Turboprop (C-130), & Light/Aerobatic Piston
      const isHercules = aircraftId === 'hercules';
      const isP51 = aircraftId === 'p51';
      const rpm = isHercules ? 26 + throttle * 24 : isP51 ? 22 + throttle * 28 : 18 + throttle * 22;
      this.chopLfo.frequency.setTargetAtTime(rpm, now, 0.07);
      this.chopDepth.gain.setTargetAtTime(isHercules ? 0.3 : isP51 ? 0.28 : 0.25, now, 0.07);
      this.chopBaseGain.gain.setTargetAtTime((isHercules ? 0.12 : isP51 ? 0.13 : 0.1) + throttle * 0.17, now, 0.08);

      this.rumbleFilter.frequency.setTargetAtTime((isP51 ? 110 : 96) + throttle * 96, now, 0.09);
      this.rumbleGain.gain.setTargetAtTime((isP51 ? 0.095 : 0.07) + throttle * 0.13, now, 0.09);

      this.washFilter.Q.setTargetAtTime(0.5, now, 0.09);
      this.washFilter.frequency.setTargetAtTime(190 + speedMs * 2.8, now, 0.09);
      this.washGain.gain.setTargetAtTime(Math.min(0.14, 0.024 + throttle * 0.06 + speedMs * 0.0009), now, 0.09);

      this.turbineOsc.frequency.setTargetAtTime(isP51 ? 92 + throttle * 64 : 185 + throttle * 85, now, 0.09);
      this.turbineGain.gain.setTargetAtTime(isHercules ? 0.005 + throttle * 0.007 : isP51 ? 0.008 + throttle * 0.01 : 0, now, 0.09);
      this.turbineOsc2?.frequency.setTargetAtTime(isP51 ? 184 + throttle * 128 : 370 + throttle * 160, now, 0.09);
      this.turbine2Gain?.gain.setTargetAtTime(isHercules ? 0.002 + throttle * 0.004 : isP51 ? 0.004 + throttle * 0.005 : 0, now, 0.09);

      this.abCrackleBaseGain?.gain.setTargetAtTime(0, now, 0.06);
      this.subOsc.frequency.setTargetAtTime(rpm * 1.5, now, 0.08);
      this.subFilter.frequency.setTargetAtTime(125, now, 0.08);
      this.subGain.gain.setTargetAtTime((isP51 ? 0.055 : 0.042) + throttle * 0.068, now, 0.08);
    }

    if (stalling && now - this.lastStallBeep > 0.65) {
      this.lastStallBeep = now;
      this.playTone(540, 0.11, 'sine', 0.13);
      setTimeout(() => this.playTone(440, 0.11, 'sine', 0.1), 110);
    }
  }

  public updateFlyby(
    active: boolean,
    distM: number,
    closingSpeedMs: number,
    aircraftSpeedMs: number,
    throttle: number,
    isMilitaryJet: boolean,
    pan = 0
  ): void {
    if (
      !this.ctx ||
      !this.flybyTurbineOsc ||
      !this.flybyTurbineFilter ||
      !this.flybyTurbineGain ||
      !this.flybyAirFilter ||
      !this.flybyAirGain ||
      !this.flybyWashFilter ||
      !this.flybyWashGain ||
      !this.flybyCrackleFilter ||
      !this.flybyCrackleGain
    ) {
      return;
    }
    const now = this.ctx.currentTime;
    if (!active || this.muted || distM > 1800 || aircraftSpeedMs < 25) {
      this.flybyTurbineGain.gain.setTargetAtTime(0, now, 0.09);
      this.flybyAirGain.gain.setTargetAtTime(0, now, 0.09);
      this.flybyWashGain.gain.setTargetAtTime(0, now, 0.09);
      this.flybyCrackleGain.gain.setTargetAtTime(0, now, 0.09);
      return;
    }

    if (this.flybyPanner) {
      this.flybyPanner.pan.setTargetAtTime(Math.max(-0.92, Math.min(0.92, pan)), now, 0.05);
    }

    // Acoustic Doppler Shift + Air-Absorption Lowpass + Smooth Jet Wash
    const c = 343;
    const clampedClosing = Math.max(-290, Math.min(295, closingSpeedMs));
    const doppler = Math.max(0.52, Math.min(1.85, c / (c - clampedClosing)));
    const rawAtt = Math.max(0, Math.min(1, 1 - distM / 1800));
    const att = rawAtt * rawAtt * Math.min(1.15, 0.45 + aircraftSpeedMs / 240);

    const approachRatio = Math.max(0, Math.min(1, (clampedClosing + 30) / Math.max(80, aircraftSpeedMs)));
    const exhaustRatio = Math.max(0, Math.min(1, 1 - clampedClosing / Math.max(70, aircraftSpeedMs * 0.7)));
    const airAbsorptionHz = Math.max(360, Math.min(3400, 3200 * Math.pow(rawAtt, 0.65) * (0.7 + 0.4 * doppler)));

    const baseWhine = (isMilitaryJet ? 240 : 185) + throttle * 135;
    this.flybyTurbineOsc.frequency.setTargetAtTime(baseWhine * doppler, now, 0.05);
    this.flybyTurbineFilter.frequency.setTargetAtTime(airAbsorptionHz, now, 0.05);
    this.flybyTurbineGain.gain.setTargetAtTime(
      att * (0.01 + approachRatio * 0.018) * (isMilitaryJet ? 1.1 : 0.72),
      now,
      0.06
    );

    this.flybyAirFilter.frequency.setTargetAtTime(Math.min(2400, (520 + aircraftSpeedMs * 2.1) * doppler), now, 0.05);
    this.flybyAirGain.gain.setTargetAtTime(att * (0.032 + approachRatio * 0.11), now, 0.06);

    this.flybyWashFilter.frequency.setTargetAtTime(
      Math.max(170, Math.min(980, (260 + throttle * 360 + exhaustRatio * 240) * Math.min(1.15, doppler))),
      now,
      0.06
    );
    this.flybyWashGain.gain.setTargetAtTime(att * (0.055 + exhaustRatio * (0.2 + throttle * 0.11)), now, 0.06);

    this.flybyCrackleFilter.frequency.setTargetAtTime(480 + exhaustRatio * 340, now, 0.06);
    const washMidAmp = isMilitaryJet ? att * exhaustRatio * (0.05 + throttle * 0.08) : att * exhaustRatio * 0.025;
    this.flybyCrackleGain.gain.setTargetAtTime(washMidAmp, now, 0.06);
  }

  public updateSkydiveWind(active: boolean, speedMs: number, parachuteOpen: boolean): void {
    if (
      !this.ctx ||
      !this.rumbleGain ||
      !this.washGain ||
      !this.washFilter ||
      !this.chopBaseGain ||
      !this.turbineGain ||
      !this.subGain ||
      !this.rollGain ||
      !this.tireScrubGain ||
      !this.windFilter ||
      !this.windGain
    ) {
      return;
    }
    const now = this.ctx.currentTime;
    this.rumbleGain.gain.setTargetAtTime(0, now, 0.08);
    this.chopBaseGain.gain.setTargetAtTime(0, now, 0.08);
    this.turbineGain.gain.setTargetAtTime(0, now, 0.08);
    this.turbine2Gain?.gain.setTargetAtTime(0, now, 0.08);
    this.abCrackleBaseGain?.gain.setTargetAtTime(0, now, 0.06);
    this.subGain.gain.setTargetAtTime(0, now, 0.08);
    this.rollGain.gain.setTargetAtTime(0, now, 0.08);
    this.tireScrubGain.gain.setTargetAtTime(0, now, 0.08);
    if (this.scrapeSynthGain) this.scrapeSynthGain.gain.setTargetAtTime(0, now, 0.05);
    if (this.scrapeNoiseGain) this.scrapeNoiseGain.gain.setTargetAtTime(0, now, 0.05);

    if (!active || this.muted) {
      this.washGain.gain.setTargetAtTime(0, now, 0.08);
      this.windGain.gain.setTargetAtTime(0, now, 0.08);
      return;
    }
    this.washFilter.Q.setTargetAtTime(0.55, now, 0.08);
    const windPitch = parachuteOpen ? 210 + speedMs * 8 : 280 + speedMs * 11;
    this.washFilter.frequency.setTargetAtTime(Math.min(1200, windPitch), now, 0.08);
    const vol = parachuteOpen
      ? Math.min(0.12, speedMs * 0.0045)
      : Math.min(0.24, speedMs * 0.004);
    this.washGain.gain.setTargetAtTime(vol, now, 0.08);
    this.windFilter.frequency.setTargetAtTime(Math.min(1100, 190 + speedMs * 9), now, 0.08);
    this.windGain.gain.setTargetAtTime(Math.min(0.22, speedMs * 0.0038), now, 0.08);
  }

  public playTone(freq: number, dur: number, type: OscillatorType = 'sine', vol = 0.2): void {
    if (!this.ctx || !this.master || this.muted) return;
    const now = this.ctx.currentTime;
    const voice = this.acquireVoice(now + dur + 0.04, 1);
    if (!voice) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(vol, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(g);
    g.connect(this.master);
    voice.nodes.push(osc, g);
    voice.sources.push(osc);
    osc.onended = voice.release;
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  private playNoiseBurst(
    dur: number,
    filterType: BiquadFilterType,
    startFreq: number,
    endFreq: number,
    vol: number,
    useWhite = false,
    q = 1.0,
    priority = 1
  ): void {
    const buf = useWhite && this.whiteNoiseBuffer ? this.whiteNoiseBuffer : this.noiseBuffer;
    if (!this.ctx || !this.master || !buf || this.muted) return;
    const now = this.ctx.currentTime;
    const voice = this.acquireVoice(now + dur + 0.04, priority);
    if (!voice) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(startFreq, now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), now + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(vol, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.master);
    voice.nodes.push(src, filter, g);
    voice.sources.push(src);
    src.onended = voice.release;
    src.start(now);
    src.stop(now + dur + 0.02);
  }

  public playMissileLaunch(distanceScale = 1, distanceM = 0): void {
    if (this.muted || !this.ctx || !this.master) return;
    const d = Math.max(0.16, Math.min(1, distanceScale));
    const delay = Math.min(2.2, Math.max(0, distanceM) / 343);
    const t0 = this.ctx.currentTime + delay;
    const tIgnite = t0 + 0.085;
    const voice = this.acquireVoice(tIgnite + 2.0, 3);
    if (!voice) return;

    // 1) Crisp tactical pylon rail snap + pneumatic eject kick
    const snapOsc = this.ctx.createOscillator();
    const snapGain = this.ctx.createGain();
    snapOsc.type = 'triangle';
    snapOsc.frequency.setValueAtTime(240, t0);
    snapOsc.frequency.exponentialRampToValueAtTime(52, t0 + 0.085);
    snapGain.gain.setValueAtTime(0.001, t0);
    snapGain.gain.linearRampToValueAtTime(0.32 * d, t0 + 0.005);
    snapGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.095);
    snapOsc.connect(snapGain);
    snapGain.connect(this.master);
    voice.nodes.push(snapOsc, snapGain);
    voice.sources.push(snapOsc);
    snapOsc.start(t0);
    snapOsc.stop(t0 + 0.1);

    // 2) Solid rocket motor ignition sub-bass thump (chest-punching low sweep)
    const igSub = this.ctx.createOscillator();
    const igSubGain = this.ctx.createGain();
    igSub.type = 'sine';
    igSub.frequency.setValueAtTime(135, tIgnite);
    igSub.frequency.exponentialRampToValueAtTime(36, tIgnite + 0.45);
    igSubGain.gain.setValueAtTime(0.001, tIgnite);
    igSubGain.gain.linearRampToValueAtTime(0.48 * d, tIgnite + 0.018);
    igSubGain.gain.exponentialRampToValueAtTime(0.001, tIgnite + 0.52);
    igSub.connect(igSubGain);
    igSubGain.connect(this.master);
    voice.nodes.push(igSub, igSubGain);
    voice.sources.push(igSub);
    igSub.start(tIgnite);
    igSub.stop(tIgnite + 0.55);

    // 3) Rich multi-band solid rocket propellant whoosh & receding supersonic tail
    const rocketBuf = this.noiseBuffer || this.whiteNoiseBuffer;
    let cleanupNode: AudioScheduledSourceNode = igSub;
    if (rocketBuf) {
      const nSrc = this.ctx.createBufferSource();
      nSrc.buffer = rocketBuf;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 0.72;
      lp.frequency.setValueAtTime(2100, tIgnite);
      lp.frequency.exponentialRampToValueAtTime(920, tIgnite + 0.35);
      lp.frequency.exponentialRampToValueAtTime(190, tIgnite + 1.85);

      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.001, tIgnite);
      ng.gain.linearRampToValueAtTime(0.56 * d, tIgnite + 0.032);
      ng.gain.setValueAtTime(0.42 * d, tIgnite + 0.28);
      ng.gain.exponentialRampToValueAtTime(0.001, tIgnite + 1.9);
      nSrc.connect(lp);
      lp.connect(ng);
      ng.connect(this.master);
      if (this.reverbSend) ng.connect(this.reverbSend);
      voice.nodes.push(nSrc, lp, ng);
      voice.sources.push(nSrc);
      cleanupNode = nSrc;
      nSrc.start(tIgnite);
      nSrc.stop(tIgnite + 1.95);
    }

    // 4) Smooth swept mid-roar body (triangle wave filtered warmly — zero harsh static)
    const bodyOsc = this.ctx.createOscillator();
    const bodyFilt = this.ctx.createBiquadFilter();
    const bodyGain = this.ctx.createGain();
    bodyOsc.type = 'triangle';
    bodyOsc.frequency.setValueAtTime(125, tIgnite);
    bodyOsc.frequency.exponentialRampToValueAtTime(280, tIgnite + 0.18);
    bodyOsc.frequency.exponentialRampToValueAtTime(78, tIgnite + 1.35);
    bodyFilt.type = 'lowpass';
    bodyFilt.Q.value = 0.9;
    bodyFilt.frequency.setValueAtTime(920, tIgnite);
    bodyFilt.frequency.exponentialRampToValueAtTime(220, tIgnite + 1.35);
    bodyGain.gain.setValueAtTime(0.001, tIgnite);
    bodyGain.gain.linearRampToValueAtTime(0.24 * d, tIgnite + 0.03);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, tIgnite + 1.38);
    bodyOsc.connect(bodyFilt);
    bodyFilt.connect(bodyGain);
    bodyGain.connect(this.master);
    if (this.reverbSend) bodyGain.connect(this.reverbSend);
    voice.nodes.push(bodyOsc, bodyFilt, bodyGain);
    voice.sources.push(bodyOsc);
    bodyOsc.onended = null;
    cleanupNode.onended = voice.release;
    bodyOsc.start(tIgnite);
    bodyOsc.stop(tIgnite + 1.42);
  }

  public playMegatronMissileLaunch(distanceScale = 1, distanceM = 0): void {
    if (this.muted || !this.ctx || !this.master) return;
    const d = Math.max(0.18, Math.min(1, distanceScale));
    const delay = Math.min(2.2, Math.max(0, distanceM) / 343);
    const t0 = this.ctx.currentTime + delay;
    const tIgnite = t0 + 0.14;
    const voice = this.acquireVoice(tIgnite + 1.85, 4);
    if (!voice) return;

    // 1) Heavy Cybertronian rail-lock slam + metallic breech ring
    const slam = this.ctx.createOscillator();
    const clang = this.ctx.createOscillator();
    const slamGain = this.ctx.createGain();
    slam.type = 'triangle';
    slam.frequency.setValueAtTime(148, t0);
    slam.frequency.exponentialRampToValueAtTime(36, t0 + 0.13);
    clang.type = 'sine';
    clang.frequency.setValueAtTime(840, t0);
    clang.frequency.exponentialRampToValueAtTime(220, t0 + 0.14);
    slamGain.gain.setValueAtTime(0.001, t0);
    slamGain.gain.linearRampToValueAtTime(0.42 * d, t0 + 0.006);
    slamGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.16);
    slam.connect(slamGain);
    clang.connect(slamGain);
    slamGain.connect(this.master);
    voice.nodes.push(slam, clang, slamGain);
    voice.sources.push(slam, clang);
    slam.start(t0);
    clang.start(t0);
    slam.stop(t0 + 0.17);
    clang.stop(t0 + 0.17);

    // 2) Beastly Alien Plasma Booster Roar + Sub-Bass Shock
    const rocketBuf = this.whiteNoiseBuffer || this.noiseBuffer;
    let cleanupNode: AudioScheduledSourceNode = slam;
    if (rocketBuf) {
      const nSrc = this.ctx.createBufferSource();
      nSrc.buffer = rocketBuf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 0.85;
      bp.frequency.setValueAtTime(2400, tIgnite);
      bp.frequency.exponentialRampToValueAtTime(980, tIgnite + 0.28);
      bp.frequency.exponentialRampToValueAtTime(240, tIgnite + 1.7);
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.001, tIgnite);
      ng.gain.linearRampToValueAtTime(0.52 * d, tIgnite + 0.024);
      ng.gain.exponentialRampToValueAtTime(0.001, tIgnite + 1.72);
      nSrc.connect(bp);
      bp.connect(ng);
      ng.connect(this.master);
      if (this.reverbSend) ng.connect(this.reverbSend);
      voice.nodes.push(nSrc, bp, ng);
      voice.sources.push(nSrc);
      cleanupNode = nSrc;
      nSrc.start(tIgnite);
      nSrc.stop(tIgnite + 1.76);
    }

    const scream = this.ctx.createOscillator();
    const subRoar = this.ctx.createOscillator();
    const filt = this.ctx.createBiquadFilter();
    const sGain = this.ctx.createGain();
    scream.type = 'sawtooth';
    scream.frequency.setValueAtTime(98, tIgnite);
    scream.frequency.exponentialRampToValueAtTime(590, tIgnite + 0.22);
    scream.frequency.exponentialRampToValueAtTime(165, tIgnite + 1.55);
    subRoar.type = 'sine';
    subRoar.frequency.setValueAtTime(92, tIgnite);
    subRoar.frequency.exponentialRampToValueAtTime(34, tIgnite + 1.2);
    filt.type = 'lowpass';
    filt.Q.value = 1.65;
    filt.frequency.setValueAtTime(1950, tIgnite);
    filt.frequency.exponentialRampToValueAtTime(340, tIgnite + 1.55);
    sGain.gain.setValueAtTime(0.001, tIgnite);
    sGain.gain.linearRampToValueAtTime(0.32 * d, tIgnite + 0.025);
    sGain.gain.exponentialRampToValueAtTime(0.001, tIgnite + 1.58);
    scream.connect(filt);
    subRoar.connect(filt);
    filt.connect(sGain);
    sGain.connect(this.master);
    if (this.reverbSend) sGain.connect(this.reverbSend);
    voice.nodes.push(scream, subRoar, filt, sGain);
    voice.sources.push(scream, subRoar);
    cleanupNode.onended = voice.release;
    scream.start(tIgnite);
    subRoar.start(tIgnite);
    scream.stop(tIgnite + 1.62);
    subRoar.stop(tIgnite + 1.25);
  }

  public playExplosion(distanceScale = 1, distanceM = 0): void {
    if (this.muted || !this.ctx || !this.master) return;
    const d = Math.max(0.14, Math.min(1, distanceScale));
    const delay = Math.min(2.6, Math.max(0, distanceM) / 343);
    const t0 = this.ctx.currentTime + delay;
    const voice = this.acquireVoice(t0 + 2.0, 4);
    if (!voice) return;

    // 1) Chest-thumping sub-bass shockwave (100Hz -> 18Hz exponential pitch drop)
    const osc = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(100, t0);
    osc.frequency.exponentialRampToValueAtTime(18, t0 + 0.92);
    subGain.gain.setValueAtTime(0.001, t0);
    subGain.gain.linearRampToValueAtTime(0.54 * d, t0 + 0.012);
    subGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.98);
    osc.connect(subGain);
    subGain.connect(this.master);
    voice.nodes.push(osc, subGain);
    voice.sources.push(osc);
    let lastNode: AudioScheduledSourceNode = osc;
    osc.start(t0);
    osc.stop(t0 + 1.02);

    // 2) Mid-range saturated fire roar
    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = 0.85;
      filter.frequency.setValueAtTime(980 * (0.55 + 0.45 * d), t0);
      filter.frequency.exponentialRampToValueAtTime(42, t0 + 1.85);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.55 * d, t0 + 0.018);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 1.9);
      src.connect(filter);
      if (this.shockCurve) {
        const shaper = this.ctx.createWaveShaper();
        shaper.curve = this.shockCurve;
        filter.connect(shaper);
        shaper.connect(g);
        voice.nodes.push(shaper);
      } else {
        filter.connect(g);
      }
      g.connect(this.master);
      if (this.reverbSend) g.connect(this.reverbSend);
      voice.nodes.push(src, filter, g);
      voice.sources.push(src);
      lastNode = src;
      src.start(t0);
      src.stop(t0 + 1.95);
    }

    // 3) High-frequency debris & shrapnel crackle bursts
    const crackleBuf = this.whiteNoiseBuffer || this.noiseBuffer;
    if (crackleBuf) {
      const cSrc = this.ctx.createBufferSource();
      cSrc.buffer = crackleBuf;
      const cFilter = this.ctx.createBiquadFilter();
      cFilter.type = 'bandpass';
      cFilter.Q.value = 1.25;
      cFilter.frequency.setValueAtTime(2400 * (0.45 + 0.55 * d), t0);
      cFilter.frequency.exponentialRampToValueAtTime(210, t0 + 1.35);
      const cg = this.ctx.createGain();
      cg.gain.setValueAtTime(0.001, t0);
      cg.gain.linearRampToValueAtTime(0.28 * d, t0 + 0.008);
      cg.gain.setValueAtTime(0.2 * d, t0 + 0.16);
      cg.gain.exponentialRampToValueAtTime(0.001, t0 + 1.4);
      cSrc.connect(cFilter);
      cFilter.connect(cg);
      cg.connect(this.master);
      if (this.reverbSend) cg.connect(this.reverbSend);
      voice.nodes.push(cSrc, cFilter, cg);
      voice.sources.push(cSrc);
      cSrc.start(t0);
      cSrc.stop(t0 + 1.45);
    }
    lastNode.onended = voice.release;
  }

  public playNuclearExplosion(distanceM = 0): void {
    if (this.muted || !this.ctx || !this.master) return;
    const delay = Math.min(3.5, Math.max(0, distanceM) / 343);
    const t0 = this.ctx.currentTime + delay;
    const voice = this.acquireVoice(t0 + 4.4, 5);
    if (!voice) return;

    // 1) Massive seismic sub-bass pressure wave (72Hz -> 14Hz over 3.2s)
    const sub1 = this.ctx.createOscillator();
    const sub1Gain = this.ctx.createGain();
    sub1.type = 'sine';
    sub1.frequency.setValueAtTime(76, t0);
    sub1.frequency.exponentialRampToValueAtTime(14, t0 + 3.1);
    sub1Gain.gain.setValueAtTime(0.001, t0);
    sub1Gain.gain.linearRampToValueAtTime(0.82, t0 + 0.024);
    sub1Gain.gain.setValueAtTime(0.68, t0 + 0.65);
    sub1Gain.gain.exponentialRampToValueAtTime(0.001, t0 + 3.4);
    sub1.connect(sub1Gain);
    sub1Gain.connect(this.master);
    voice.nodes.push(sub1, sub1Gain);
    voice.sources.push(sub1);
    let lastNode: AudioScheduledSourceNode = sub1;
    sub1.start(t0);
    sub1.stop(t0 + 3.45);

    // 2) Secondary shockwave double-thump at t+0.26s
    const sub2 = this.ctx.createOscillator();
    const sub2Gain = this.ctx.createGain();
    sub2.type = 'triangle';
    sub2.frequency.setValueAtTime(58, t0 + 0.24);
    sub2.frequency.exponentialRampToValueAtTime(19, t0 + 2.2);
    sub2Gain.gain.setValueAtTime(0.001, t0 + 0.24);
    sub2Gain.gain.linearRampToValueAtTime(0.48, t0 + 0.28);
    sub2Gain.gain.exponentialRampToValueAtTime(0.001, t0 + 2.3);
    sub2.connect(sub2Gain);
    sub2Gain.connect(this.master);
    voice.nodes.push(sub2, sub2Gain);
    voice.sources.push(sub2);
    sub2.start(t0 + 0.24);
    sub2.stop(t0 + 2.35);

    // 3) Towering multi-second nuclear fireball roar & atmospheric rolling thunder
    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 0.7;
      lp.frequency.setValueAtTime(1250, t0);
      lp.frequency.exponentialRampToValueAtTime(320, t0 + 0.9);
      lp.frequency.exponentialRampToValueAtTime(52, t0 + 4.1);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.75, t0 + 0.03);
      g.gain.setValueAtTime(0.58, t0 + 1.0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 4.25);
      src.connect(lp);
      if (this.shockCurve) {
        const shaper = this.ctx.createWaveShaper();
        shaper.curve = this.shockCurve;
        lp.connect(shaper);
        shaper.connect(g);
        voice.nodes.push(shaper);
      } else {
        lp.connect(g);
      }
      g.connect(this.master);
      if (this.reverbSend) g.connect(this.reverbSend);
      voice.nodes.push(src, lp, g);
      voice.sources.push(src);
      lastNode = src;
      src.start(t0);
      src.stop(t0 + 4.3);
    }
    lastNode.onended = voice.release;
  }

  public playWaterSplash(intensity = 1): void {
    if (this.muted || !this.ctx || !this.master) return;
    const s = Math.max(0.2, Math.min(1.4, intensity));
    this.playNoiseBurst(0.48 + s * 0.28, 'bandpass', 780, 140, Math.min(0.45, 0.22 + s * 0.16), false, 0.65, 2);
    this.playTone(95, 0.18, 'sine', Math.min(0.32, 0.14 + s * 0.12));
  }

  public updateWaterAmbience(inWater: boolean, underwater: boolean, swimSpeed = 0): void {
    if (!this.ctx || !this.waterFilter || !this.waterGain) return;
    const now = this.ctx.currentTime;
    if (!inWater || this.muted) {
      this.waterGain.gain.setTargetAtTime(0, now, 0.08);
      return;
    }
    const spd = Math.min(1, swimSpeed / 8);
    this.waterFilter.frequency.setTargetAtTime(underwater ? 140 + spd * 90 : 280 + spd * 240, now, 0.1);
    this.waterGain.gain.setTargetAtTime(underwater ? 0.16 + spd * 0.08 : 0.04 + spd * 0.09, now, 0.1);
  }

  public playParachuteOpen(): void {
    if (this.muted) return;
    this.playNoiseBurst(0.32, 'bandpass', 580, 170, 0.4);
    this.playTone(90, 0.18, 'sine', 0.22);
  }

  public playRingChime(): void {
    if (this.muted) return;
    this.playTone(587.33, 0.14, 'sine', 0.2);
    setTimeout(() => this.playTone(880, 0.22, 'sine', 0.18), 70);
  }

  public playTouchdown(): void {
    if (this.muted) return;
    this.playNoiseBurst(0.18, 'lowpass', 240, 70, 0.34);
    this.playTone(75, 0.14, 'sine', 0.22);
  }

  public playCrash(): void {
    if (this.muted) return;
    this.playExplosion(1);
  }

  public updateMetallicFriction(
    active: boolean,
    intensity = 0,
    speedMs = 0,
    surface: ScrapeSurface = 'ground',
    distScale = 1
  ): void {
    if (
      !this.ctx ||
      !this.scrapeOsc1 ||
      !this.scrapeOsc2 ||
      !this.scrapeResFilter ||
      !this.scrapeSynthGain ||
      !this.scrapeNoiseFilter ||
      !this.scrapeNoiseGain
    ) {
      return;
    }
    const now = this.ctx.currentTime;
    if (!active || this.muted || intensity <= 0.02 || speedMs < 3) {
      this.scrapeSynthGain.gain.setTargetAtTime(0, now, 0.035);
      this.scrapeNoiseGain.gain.setTargetAtTime(0, now, 0.035);
      return;
    }
    const isTireSurface = surface === 'ground' || surface === 'carrier';
    const d = Math.max(0.15, Math.min(1, distScale));
    const clampInt = Math.max(0.08, Math.min(1, intensity));
    const spdNorm = Math.min(1, speedMs / 85);

    if (isTireSurface) {
      // Pure bandpass-filtered white/pink noise rumble for tire/belly ground friction (no whistling oscillators)
      this.scrapeNoiseFilter.Q.setTargetAtTime(0.8, now, 0.04);
      this.scrapeNoiseFilter.frequency.setTargetAtTime(340 + spdNorm * 420 + clampInt * 120, now, 0.035);
      const noiseVol = (0.08 + clampInt * 0.15 + spdNorm * 0.08) * d;
      this.scrapeSynthGain.gain.setTargetAtTime(0, now, 0.025);
      this.scrapeNoiseGain.gain.setTargetAtTime(noiseVol, now, 0.025);
      return;
    }

    const surfaceBase = surface === 'aircraft' ? 780 : 620;
    const f1 = surfaceBase + spdNorm * 380 + clampInt * 140;
    const f2 = f1 * 1.63 + spdNorm * 180;
    this.scrapeOsc1.frequency.setTargetAtTime(f1, now, 0.03);
    this.scrapeOsc2.frequency.setTargetAtTime(f2, now, 0.03);
    this.scrapeResFilter.frequency.setTargetAtTime(f1 * 1.25, now, 0.035);
    this.scrapeNoiseFilter.Q.setTargetAtTime(1.1, now, 0.04);
    this.scrapeNoiseFilter.frequency.setTargetAtTime(1400 + spdNorm * 1800, now, 0.035);

    const synthVol = (0.022 + clampInt * 0.048 + spdNorm * 0.02) * d;
    const noiseVol = (0.075 + clampInt * 0.14 + spdNorm * 0.07) * d;
    this.scrapeSynthGain.gain.setTargetAtTime(synthVol, now, 0.025);
    this.scrapeNoiseGain.gain.setTargetAtTime(noiseVol, now, 0.025);
  }

  public playSparkCrackle(intensity = 0.6, count = 4, distScale = 1): void {
    if (!this.ctx || !this.master || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    if (now - this.lastSparkCrackle < 0.065) return;
    this.lastSparkCrackle = now;

    const d = Math.max(0.15, Math.min(1, distScale));
    const clampInt = Math.max(0.2, Math.min(1, intensity));
    const pops = Math.min(2, Math.max(1, Math.round(count * 0.3)));
    const voice = this.acquireVoice(now + 0.08, 0);
    if (!voice) return;

    let lastSrc: AudioScheduledSourceNode | null = null;
    for (let i = 0; i < pops; i++) {
      const t0 = now + i * 0.018;
      const dur = 0.02 + Math.random() * 0.015;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = 3.0;
      const startHz = 2800 + Math.random() * 2400;
      filter.frequency.setValueAtTime(startHz, t0);
      filter.frequency.exponentialRampToValueAtTime(1200, t0 + dur);

      const g = this.ctx.createGain();
      const vol = (0.07 + clampInt * 0.11) * d;
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(vol, t0 + 0.004);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);

      src.connect(filter);
      filter.connect(g);
      g.connect(this.master);
      voice.nodes.push(src, filter, g);
      voice.sources.push(src);
      lastSrc = src;
      src.start(t0, Math.random() * 1.4);
      src.stop(t0 + dur + 0.01);
    }
    if (lastSrc) lastSrc.onended = voice.release;
  }

  public playSparkBounce(distScale = 1, speedFactor = 0.5): void {
    if (!this.ctx || !this.master || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    if (now - this.lastSparkBounce < 0.09) return;
    this.lastSparkBounce = now;
    const voice = this.acquireVoice(now + 0.04, 0);
    if (!voice) return;

    const d = Math.max(0.15, Math.min(1, distScale));
    const spd = Math.max(0.2, Math.min(1, speedFactor));
    const dur = 0.022;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 3.8;
    filter.frequency.setValueAtTime(3800 + Math.random() * 1800, now);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.065 * d * spd, now + 0.003);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(filter);
    filter.connect(g);
    g.connect(this.master);
    voice.nodes.push(src, filter, g);
    voice.sources.push(src);
    src.onended = voice.release;
    src.start(now, Math.random() * 1.5);
    src.stop(now + dur + 0.01);
  }

  public playMetallicImpact(
    intensity = 0.6,
    surface: ScrapeSurface = 'building',
    speedMs = 30,
    distScale = 1
  ): void {
    if (!this.ctx || !this.master || this.muted) return;
    const now = this.ctx.currentTime;
    const clampInt = Math.max(0.2, Math.min(1, intensity));
    if (clampInt < 0.72 && now - this.lastMetallicImpact < 0.11) return;
    this.lastMetallicImpact = now;
    const voice = this.acquireVoice(now + 0.25, 2);
    if (!voice) return;

    const d = Math.max(0.18, Math.min(1, distScale));
    const spdNorm = Math.min(1, speedMs / 95);

    const thumpOsc = this.ctx.createOscillator();
    const thumpGain = this.ctx.createGain();
    thumpOsc.type = 'triangle';
    thumpOsc.frequency.setValueAtTime(145 + clampInt * 55, now);
    thumpOsc.frequency.exponentialRampToValueAtTime(42, now + 0.11);
    thumpGain.gain.setValueAtTime((0.16 + clampInt * 0.16) * d, now);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    thumpOsc.connect(thumpGain);
    thumpGain.connect(this.master);
    voice.nodes.push(thumpOsc, thumpGain);
    voice.sources.push(thumpOsc);
    thumpOsc.start(now);
    thumpOsc.stop(now + 0.14);

    const freq =
      surface === 'carrier' || surface === 'aircraft'
        ? 840 + spdNorm * 220
        : surface === 'building'
          ? 680 + spdNorm * 190
          : 520 + spdNorm * 170;

    const osc = this.ctx.createOscillator();
    const filt = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.72, now + 0.14);
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(freq * 1.15, now);
    filt.Q.value = 3.4;
    const amp = 0.095 * clampInt * d;
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(amp, now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.14 + clampInt * 0.06);
    osc.connect(filt);
    filt.connect(g);
    g.connect(this.master);
    voice.nodes.push(osc, filt, g);
    voice.sources.push(osc);
    osc.onended = voice.release;
    osc.start(now);
    osc.stop(now + 0.22);
  }

  public playTireScreech(intensity = 0.65, speedMs = 45, distScale = 1): void {
    if (!this.ctx || !this.master || this.muted) return;
    const now = this.ctx.currentTime;
    if (now - this.lastTireScreech < 0.095) return;
    this.lastTireScreech = now;

    const d = Math.max(0.18, Math.min(1, distScale));
    const clampInt = Math.max(0.25, Math.min(1, intensity));
    const spdNorm = Math.min(1, speedMs / 95);
    const dur = 0.16 + clampInt * 0.08;
    const voice = this.acquireVoice(now + dur + 0.04, 0);
    if (!voice) return;

    // Filtered white-noise tire rubber scrub & low suspension rumble inside a single pooled voice
    const buf = this.whiteNoiseBuffer || this.noiseBuffer;
    if (buf) {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 0.95;
      bp.frequency.setValueAtTime(480 + spdNorm * 280, now);
      bp.frequency.exponentialRampToValueAtTime(240, now + dur);
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.001, now);
      ng.gain.linearRampToValueAtTime(0.22 * clampInt * d, now + 0.015);
      ng.gain.exponentialRampToValueAtTime(0.001, now + dur);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(this.master);
      voice.nodes.push(src, bp, ng);
      voice.sources.push(src);
      src.start(now, Math.random() * 1.4);
      src.stop(now + dur + 0.02);
    }

    const thump = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(88 + clampInt * 24, now);
    thump.frequency.exponentialRampToValueAtTime(38, now + 0.09);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.11 * clampInt * d, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    thump.connect(g);
    g.connect(this.master);
    voice.nodes.push(thump, g);
    voice.sources.push(thump);
    if (!buf) {
      thump.onended = voice.release;
    } else {
      voice.sources[0].onended = voice.release;
    }
    thump.start(now);
    thump.stop(now + 0.12);
  }

  public playScrape(
    intensity = 0.5,
    surface: ScrapeSurface = 'building',
    speedMs = 28,
    distScale = 1
  ): void {
    this.playMetallicImpact(intensity, surface, speedMs, distScale);
  }

  public playBombDrop(): void {
    if (this.muted || !this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    this.playNoiseBurst(0.18, 'lowpass', 300, 85, 0.25);
    const voice = this.acquireVoice(now + 0.2, 1);
    if (!voice) return;

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.14);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.22, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(g);
    g.connect(this.master);
    voice.nodes.push(osc, g);
    voice.sources.push(osc);
    osc.onended = voice.release;
    osc.start(now);
    osc.stop(now + 0.18);
  }

  public playBombWhistle(distanceScale = 1, dur = 1.6): void {
    if (this.muted || !this.ctx || !this.master) return;
    const d = Math.max(0.12, Math.min(1, distanceScale));
    const sweepDur = Math.max(0.75, Math.min(2.6, dur));
    const now = this.ctx.currentTime;
    const voice = this.acquireVoice(now + sweepDur + 0.06, 1);
    if (!voice) return;

    // Descending aerodynamic whistle (1400Hz -> 550Hz)
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1400, now);
    osc.frequency.exponentialRampToValueAtTime(550, now + sweepDur);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.08 * d, now + 0.14);
    g.gain.linearRampToValueAtTime(0.15 * d, now + sweepDur * 0.88);
    g.gain.exponentialRampToValueAtTime(0.001, now + sweepDur);
    osc.connect(g);
    g.connect(this.master);
    voice.nodes.push(osc, g);
    voice.sources.push(osc);
    osc.onended = voice.release;
    osc.start(now);
    osc.stop(now + sweepDur + 0.04);

    // Resonant air-shearing whistle layer
    const buf = this.whiteNoiseBuffer || this.noiseBuffer;
    if (buf) {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 8.5;
      bp.frequency.setValueAtTime(1400, now);
      bp.frequency.exponentialRampToValueAtTime(550, now + sweepDur);
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.001, now);
      ng.gain.linearRampToValueAtTime(0.09 * d, now + 0.16);
      ng.gain.exponentialRampToValueAtTime(0.001, now + sweepDur);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(this.master);
      voice.nodes.push(src, bp, ng);
      voice.sources.push(src);
      src.start(now);
      src.stop(now + sweepDur + 0.04);
    }
  }

  public playBombExplosion(distanceScale = 1, distanceM = 0): void {
    if (this.muted || !this.ctx || !this.master) return;
    const d = Math.max(0.16, Math.min(1, distanceScale));
    const delay = Math.min(2.6, Math.max(0, distanceM) / 343);
    const t0 = this.ctx.currentTime + delay;
    const voice = this.acquireVoice(t0 + 2.65, 3);
    if (!voice) return;

    // 1) Window-rattling sub-bass concussion (100Hz -> 18Hz exponential pitch drop)
    const osc = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(100, t0);
    osc.frequency.exponentialRampToValueAtTime(18, t0 + 1.32);
    subGain.gain.setValueAtTime(0.001, t0);
    subGain.gain.linearRampToValueAtTime(0.78 * d, t0 + 0.016);
    subGain.gain.exponentialRampToValueAtTime(0.001, t0 + 1.42);
    osc.connect(subGain);
    subGain.connect(this.master);
    voice.nodes.push(osc, subGain);
    voice.sources.push(osc);
    if (!this.noiseBuffer) osc.onended = voice.release;
    osc.start(t0);
    osc.stop(t0 + 1.48);

    // 2) Heavy earth-shaking saturated low-pass blast wave + stereo reverb tail
    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 0.9;
      lp.frequency.setValueAtTime(1020 * (0.55 + 0.45 * d), t0);
      lp.frequency.exponentialRampToValueAtTime(32, t0 + 2.45);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.76 * d, t0 + 0.022);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 2.55);
      src.connect(lp);
      voice.nodes.push(src, lp, g);
      voice.sources.push(src);
      if (this.shockCurve) {
        const shaper = this.ctx.createWaveShaper();
        shaper.curve = this.shockCurve;
        lp.connect(shaper);
        shaper.connect(g);
        voice.nodes.push(shaper);
      } else {
        lp.connect(g);
      }
      g.connect(this.master);
      if (this.reverbSend) g.connect(this.reverbSend);
      src.onended = voice.release;
      src.start(t0);
      src.stop(t0 + 2.6);
    }

    // 3) High-frequency debris & ground shockwave crackle
    const crackleBuf = this.whiteNoiseBuffer || this.noiseBuffer;
    if (crackleBuf) {
      const cSrc = this.ctx.createBufferSource();
      cSrc.buffer = crackleBuf;
      const cFilter = this.ctx.createBiquadFilter();
      cFilter.type = 'bandpass';
      cFilter.Q.value = 1.3;
      cFilter.frequency.setValueAtTime(2850 * (0.45 + 0.55 * d), t0);
      cFilter.frequency.exponentialRampToValueAtTime(125, t0 + 1.75);
      const cg = this.ctx.createGain();
      cg.gain.setValueAtTime(0.001, t0);
      cg.gain.linearRampToValueAtTime(0.4 * d, t0 + 0.012);
      cg.gain.setValueAtTime(0.28 * d, t0 + 0.22);
      cg.gain.exponentialRampToValueAtTime(0.001, t0 + 1.85);
      cSrc.connect(cFilter);
      cFilter.connect(cg);
      cg.connect(this.master);
      if (this.reverbSend) cg.connect(this.reverbSend);
      voice.nodes.push(cSrc, cFilter, cg);
      voice.sources.push(cSrc);
      cSrc.start(t0);
      cSrc.stop(t0 + 1.9);
    }
  }

  public updateMissileWarning(alert: 'none' | 'lock' | 'incoming', distM: number): void {
    if (!this.ctx || !this.master || this.muted || alert === 'none') return;
    const now = this.ctx.currentTime;
    const interval =
      alert === 'incoming'
        ? Math.max(0.14, Math.min(0.42, distM / 1700))
        : 0.65;
    if (now - this.lastLockBeep < interval) return;
    this.lastLockBeep = now;

    if (alert === 'incoming') {
      this.playTone(980, 0.07, 'sine', 0.16);
      setTimeout(() => this.playTone(740, 0.06, 'sine', 0.13), 55);
    } else {
      this.playTone(780, 0.08, 'sine', 0.12);
    }
  }

  public playFlareDeploy(): void {
    if (this.muted || !this.ctx || !this.master) return;
    for (let i = 0; i < 3; i++) {
      setTimeout(() => {
        this.playNoiseBurst(0.13, 'bandpass', 1750, 520, 0.22);
      }, i * 65);
    }
  }

  public playArrestorTrap(): void {
    if (this.muted || !this.ctx || !this.master) return;
    this.playNoiseBurst(0.45, 'bandpass', 1250, 190, 0.4);
    const now = this.ctx.currentTime;
    const voice = this.acquireVoice(now + 0.62, 2);
    if (!voice) return;

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.52);
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.56);
    osc.connect(g);
    g.connect(this.master);
    voice.nodes.push(osc, g);
    voice.sources.push(osc);
    osc.onended = voice.release;
    osc.start(now);
    osc.stop(now + 0.6);
  }

  public playSonicBoom(distanceScale = 1, distanceM = 0): void {
    if (this.muted || !this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    if (now - this.lastSonicBoom < 0.55) return;
    this.lastSonicBoom = now;

    const d = Math.max(0.18, Math.min(1, distanceScale));
    const travelDelay = distanceM > 20 ? Math.min(2.2, distanceM / 343) : 0;
    const tBase = now + travelDelay;
    const voice = this.acquireVoice(tBase + 0.94, 4);
    if (!voice) return;

    let tailSrc: AudioScheduledSourceNode | null = null;
    // Authentic N-Wave Double Sonic Boom (BOOM-BOOM separated by 90ms)
    for (const [offset, startHz, endHz, amp] of [
      [0, 130, 20, 0.64],
      [0.09, 112, 20, 0.54],
    ] as const) {
      const tBang = tBase + offset;

      // Sub-bass pressure drop (130Hz -> 20Hz)
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(startHz, tBang);
      osc.frequency.exponentialRampToValueAtTime(endHz, tBang + 0.58);
      g.gain.setValueAtTime(0.001, tBang);
      g.gain.linearRampToValueAtTime(amp * d, tBang + 0.009);
      g.gain.exponentialRampToValueAtTime(0.001, tBang + 0.64);
      osc.connect(g);
      g.connect(this.master);
      voice.nodes.push(osc, g);
      voice.sources.push(osc);
      tailSrc = osc;
      osc.start(tBang);
      osc.stop(tBang + 0.68);

      // Saturated low-pass shock noise routed to master + procedural stereo reverb
      const buf = this.noiseBuffer || this.whiteNoiseBuffer;
      if (buf) {
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        const lp = this.ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.Q.value = 0.85;
        lp.frequency.setValueAtTime(1750 * (0.55 + 0.45 * d), tBang);
        lp.frequency.exponentialRampToValueAtTime(58, tBang + 0.72);
        const ng = this.ctx.createGain();
        ng.gain.setValueAtTime(0.001, tBang);
        ng.gain.linearRampToValueAtTime(amp * 0.88 * d, tBang + 0.01);
        ng.gain.exponentialRampToValueAtTime(0.001, tBang + 0.78);
        src.connect(lp);
        voice.nodes.push(src, lp, ng);
        voice.sources.push(src);
        tailSrc = src;
        if (this.shockCurve) {
          const shaper = this.ctx.createWaveShaper();
          shaper.curve = this.shockCurve;
          lp.connect(shaper);
          shaper.connect(ng);
          voice.nodes.push(shaper);
        } else {
          lp.connect(ng);
        }
        ng.connect(this.master);
        if (this.reverbSend) ng.connect(this.reverbSend);
        src.start(tBang);
        src.stop(tBang + 0.82);
      }
    }
    if (tailSrc) tailSrc.onended = voice.release;
  }

  public playGearOverspeedWarning(): void {
    if (!this.ctx || !this.master || this.muted) return;
    const now = this.ctx.currentTime;
    if (now - this.lastGearWarning < 0.75) return;
    this.lastGearWarning = now;
    this.playNoiseBurst(0.16, 'bandpass', 620, 210, 0.16);
    this.playTone(460, 0.07, 'triangle', 0.09);
  }

  public updateGForce(gLoad: number): void {
    if (!this.ctx || !this.master || this.muted) return;
    if (Math.abs(gLoad) < 6.4) return;
    const now = this.ctx.currentTime;
    const breathInterval = Math.max(0.65, 1.35 - Math.min(0.6, Math.abs(gLoad - 6.0) * 0.12));
    if (now - this.lastGBreath < breathInterval) return;
    this.lastGBreath = now;
    this.playNoiseBurst(0.24, 'bandpass', 460, 210, 0.14);
  }

  public playRefuelContact(connected: boolean, complete = false): void {
    if (this.muted) return;
    if (complete) {
      this.playTone(523.25, 0.14, 'sine', 0.2);
      setTimeout(() => this.playTone(659.25, 0.16, 'sine', 0.2), 90);
      setTimeout(() => this.playTone(783.99, 0.24, 'sine', 0.2), 180);
      return;
    }
    if (connected) {
      this.playTone(440, 0.08, 'sine', 0.14);
      setTimeout(() => this.playTone(660, 0.12, 'sine', 0.15), 65);
    } else {
      this.playTone(300, 0.12, 'sine', 0.12);
    }
  }

  public playOverGWarning(): void {
    if (!this.ctx || !this.master || this.muted) return;
    const now = this.ctx.currentTime;
    if (now - this.lastOverGBeep < 0.42) return;
    this.lastOverGBeep = now;
    this.playTone(960, 0.08, 'sawtooth', 0.18);
    setTimeout(() => this.playTone(720, 0.09, 'sawtooth', 0.16), 75);
  }

  public playStructuralSnap(): void {
    if (!this.ctx || !this.master || this.muted) return;
    const now = this.ctx.currentTime;
    // Violent structural metal tearing noise
    this.playNoiseBurst(0.48, 'bandpass', 3800, 320, 0.65);
    this.playNoiseBurst(0.35, 'lowpass', 620, 45, 0.55);
    const voice = this.acquireVoice(now + 0.4, 3);
    if (!voice) return;

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(480, now);
    osc.frequency.exponentialRampToValueAtTime(75, now + 0.32);
    g.gain.setValueAtTime(0.38, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
    osc.connect(g);
    g.connect(this.master);
    voice.nodes.push(osc, g);
    voice.sources.push(osc);
    osc.onended = voice.release;
    osc.start(now);
    osc.stop(now + 0.38);
  }

  public playEngineSputter(): void {
    if (!this.ctx || !this.master || this.muted) return;
    const now = this.ctx.currentTime;
    if (now - this.lastEngineSputter < 0.35) return;
    this.lastEngineSputter = now;

    this.playNoiseBurst(0.18, 'bandpass', 850, 160, 0.32);
    const voice = this.acquireVoice(now + 0.26, 1);
    if (!voice) return;

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(85, now);
    osc.frequency.exponentialRampToValueAtTime(32, now + 0.2);
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(g);
    g.connect(this.master);
    voice.nodes.push(osc, g);
    voice.sources.push(osc);
    osc.onended = voice.release;
    osc.start(now);
    osc.stop(now + 0.24);
  }

  public playFlutterWarning(): void {
    if (!this.ctx || !this.master || this.muted) return;
    const now = this.ctx.currentTime;
    if (now - this.lastFlutterSound < 0.28) return;
    this.lastFlutterSound = now;

    this.playNoiseBurst(0.22, 'bandpass', 1200, 240, 0.24);
    const voice = this.acquireVoice(now + 0.26, 1);
    if (!voice) return;

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.exponentialRampToValueAtTime(80, now + 0.2);
    g.gain.setValueAtTime(0.12, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(g);
    g.connect(this.master);
    voice.nodes.push(osc, g);
    voice.sources.push(osc);
    osc.onended = voice.release;
    osc.start(now);
    osc.stop(now + 0.24);
  }

  public playThunder(intensity = 1, distanceM = 0): void {
    if (!this.ctx || !this.master || this.muted) return;
    const d = Math.max(0.22, Math.min(1.15, intensity));
    const delay = Math.min(1.2, Math.max(0, distanceM) / 600);
    const t0 = this.ctx.currentTime + delay;
    const voice = this.acquireVoice(t0 + 2.78, 3);
    if (!voice) return;

    // 1. Sharp lightning snap crackle
    const crackBuf = this.whiteNoiseBuffer || this.noiseBuffer;
    if (crackBuf) {
      const snap = this.ctx.createBufferSource();
      snap.buffer = crackBuf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 1.1;
      bp.frequency.setValueAtTime(3200, t0);
      bp.frequency.exponentialRampToValueAtTime(420, t0 + 0.28);
      const sg = this.ctx.createGain();
      sg.gain.setValueAtTime(0.001, t0);
      sg.gain.linearRampToValueAtTime(0.45 * d, t0 + 0.008);
      sg.gain.exponentialRampToValueAtTime(0.001, t0 + 0.34);
      snap.connect(bp);
      bp.connect(sg);
      sg.connect(this.master);
      if (this.reverbSend) sg.connect(this.reverbSend);
      voice.nodes.push(snap, bp, sg);
      voice.sources.push(snap);
      snap.start(t0, Math.random() * 0.8);
      snap.stop(t0 + 0.38);
    }

    // 2. Deep rolling storm thunder rumble
    if (this.noiseBuffer) {
      const rumble = this.ctx.createBufferSource();
      rumble.buffer = this.noiseBuffer;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 0.9;
      lp.frequency.setValueAtTime(460, t0 + 0.05);
      lp.frequency.exponentialRampToValueAtTime(42, t0 + 2.5);
      const rg = this.ctx.createGain();
      rg.gain.setValueAtTime(0.001, t0 + 0.04);
      rg.gain.linearRampToValueAtTime(0.66 * d, t0 + 0.12);
      rg.gain.setValueAtTime(0.42 * d, t0 + 0.55);
      rg.gain.exponentialRampToValueAtTime(0.001, t0 + 2.65);
      rumble.connect(lp);
      voice.nodes.push(rumble, lp, rg);
      voice.sources.push(rumble);
      if (this.shockCurve) {
        const shaper = this.ctx.createWaveShaper();
        shaper.curve = this.shockCurve;
        lp.connect(shaper);
        shaper.connect(rg);
        voice.nodes.push(shaper);
      } else {
        lp.connect(rg);
      }
      rg.connect(this.master);
      if (this.reverbSend) rg.connect(this.reverbSend);
      rumble.onended = voice.release;
      rumble.start(t0 + 0.03);
      rumble.stop(t0 + 2.75);
    }

    // 3. Sub-bass thunder thump
    const sub = this.ctx.createOscillator();
    const subG = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(76, t0 + 0.02);
    sub.frequency.exponentialRampToValueAtTime(22, t0 + 0.95);
    subG.gain.setValueAtTime(0.001, t0 + 0.02);
    subG.gain.linearRampToValueAtTime(0.48 * d, t0 + 0.05);
    subG.gain.exponentialRampToValueAtTime(0.001, t0 + 1.05);
    sub.connect(subG);
    subG.connect(this.master);
    voice.nodes.push(sub, subG);
    voice.sources.push(sub);
    if (!this.noiseBuffer) sub.onended = voice.release;
    sub.start(t0 + 0.02);
    sub.stop(t0 + 1.1);
  }

  public playMeteorImpact(distanceScale = 1): void {
    if (!this.ctx || !this.master || this.muted) return;
    const d = Math.max(0.25, Math.min(1.2, distanceScale));
    const t0 = this.ctx.currentTime;
    const voice = this.acquireVoice(t0 + 2.88, 4);
    if (!voice) return;

    const sub = this.ctx.createOscillator();
    const sg = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(125, t0);
    sub.frequency.exponentialRampToValueAtTime(16, t0 + 1.65);
    sg.gain.setValueAtTime(0.001, t0);
    sg.gain.linearRampToValueAtTime(0.92 * d, t0 + 0.015);
    sg.gain.exponentialRampToValueAtTime(0.001, t0 + 1.75);
    sub.connect(sg);
    sg.connect(this.master);
    voice.nodes.push(sub, sg);
    voice.sources.push(sub);
    if (!this.noiseBuffer) sub.onended = voice.release;
    sub.start(t0);
    sub.stop(t0 + 1.8);

    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1400, t0);
      lp.frequency.exponentialRampToValueAtTime(34, t0 + 2.7);
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.001, t0);
      ng.gain.linearRampToValueAtTime(0.86 * d, t0 + 0.02);
      ng.gain.exponentialRampToValueAtTime(0.001, t0 + 2.8);
      src.connect(lp);
      voice.nodes.push(src, lp, ng);
      voice.sources.push(src);
      if (this.shockCurve) {
        const shaper = this.ctx.createWaveShaper();
        shaper.curve = this.shockCurve;
        lp.connect(shaper);
        shaper.connect(ng);
        voice.nodes.push(shaper);
      } else {
        lp.connect(ng);
      }
      ng.connect(this.master);
      if (this.reverbSend) ng.connect(this.reverbSend);
      src.onended = voice.release;
      src.start(t0);
      src.stop(t0 + 2.85);
    }

    this.playSparkCrackle(0.95, 8, d);
  }

  public playMegatronTransformStage(stage: number): void {
    if (!this.ctx || !this.master || this.muted) return;
    const t0 = this.ctx.currentTime;
    const voice = this.acquireVoice(t0 + 0.48, 3);
    if (!voice) return;

    // Cybertronian rhythmic servo ratchet + heavy hydraulic lock clunk
    const seq =
      stage === 0
        ? [280, 420, 310, 520]
        : stage === 1
          ? [220, 340, 190, 460]
          : stage === 2
            ? [360, 560, 290, 680]
            : [190, 320, 480, 140];

    seq.forEach((freq, idx) => {
      if (!this.ctx || !this.master) return;
      const st = t0 + idx * 0.078;
      const osc = this.ctx.createOscillator();
      const filt = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = idx % 2 === 0 ? 'sawtooth' : 'square';
      osc.frequency.setValueAtTime(freq, st);
      osc.frequency.exponentialRampToValueAtTime(freq * (idx % 2 === 0 ? 1.48 : 0.62), st + 0.068);
      filt.type = 'bandpass';
      filt.Q.value = 3.6;
      filt.frequency.setValueAtTime(freq * 1.4, st);
      g.gain.setValueAtTime(0.001, st);
      g.gain.linearRampToValueAtTime(0.24, st + 0.008);
      g.gain.exponentialRampToValueAtTime(0.001, st + 0.072);
      osc.connect(filt);
      filt.connect(g);
      g.connect(this.master);
      if (this.reverbSend) g.connect(this.reverbSend);
      voice.nodes.push(osc, filt, g);
      voice.sources.push(osc);
      osc.start(st);
      osc.stop(st + 0.08);
    });

    // Heavy metallic lock-clunk at end of stage
    const lockT = t0 + 0.28;
    const clunk = this.ctx.createOscillator();
    const cg = this.ctx.createGain();
    clunk.type = 'triangle';
    clunk.frequency.setValueAtTime(145, lockT);
    clunk.frequency.exponentialRampToValueAtTime(36, lockT + 0.14);
    cg.gain.setValueAtTime(0.001, lockT);
    cg.gain.linearRampToValueAtTime(0.38, lockT + 0.008);
    cg.gain.exponentialRampToValueAtTime(0.001, lockT + 0.16);
    clunk.connect(cg);
    cg.connect(this.master);
    voice.nodes.push(clunk, cg);
    voice.sources.push(clunk);
    clunk.onended = voice.release;
    clunk.start(lockT);
    clunk.stop(lockT + 0.18);

    this.playSparkCrackle(0.75, 5, 1);
  }

  public playMegatronRoar(): void {
    if (!this.ctx || !this.master || this.muted) return;
    const t0 = this.ctx.currentTime;
    const dur = 1.95;
    const voice = this.acquireVoice(t0 + dur + 0.08, 4);
    if (!voice) return;

    // 1. Dual detuned low metallic cybernetic growl oscillators + FM ring texture
    const mod = this.ctx.createOscillator();
    const modGain = this.ctx.createGain();
    mod.type = 'sawtooth';
    mod.frequency.setValueAtTime(34, t0);
    mod.frequency.linearRampToValueAtTime(21, t0 + dur);
    modGain.gain.setValueAtTime(52, t0);
    modGain.gain.exponentialRampToValueAtTime(14, t0 + dur);

    const formant = this.ctx.createBiquadFilter();
    formant.type = 'bandpass';
    formant.Q.value = 2.4;
    formant.frequency.setValueAtTime(320, t0);
    formant.frequency.exponentialRampToValueAtTime(1080, t0 + 0.36);
    formant.frequency.exponentialRampToValueAtTime(210, t0 + dur);

    const roarGain = this.ctx.createGain();
    roarGain.gain.setValueAtTime(0.001, t0);
    roarGain.gain.linearRampToValueAtTime(0.56, t0 + 0.12);
    roarGain.gain.setValueAtTime(0.52, t0 + 0.95);
    roarGain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);

    voice.nodes.push(mod, modGain, formant, roarGain);
    voice.sources.push(mod);

    for (const baseHz of [56, 84.5]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(baseHz, t0);
      osc.frequency.linearRampToValueAtTime(baseHz * 1.45, t0 + 0.28);
      osc.frequency.exponentialRampToValueAtTime(baseHz * 0.62, t0 + dur);
      mod.connect(modGain);
      modGain.connect(osc.frequency);
      osc.connect(formant);
      voice.nodes.push(osc);
      voice.sources.push(osc);
      osc.start(t0);
      osc.stop(t0 + dur + 0.05);
    }

    if (this.shockCurve) {
      const shaper = this.ctx.createWaveShaper();
      shaper.curve = this.shockCurve;
      formant.connect(shaper);
      shaper.connect(roarGain);
      voice.nodes.push(shaper);
    } else {
      formant.connect(roarGain);
    }
    roarGain.connect(this.master);
    if (this.reverbSend) roarGain.connect(this.reverbSend);
    mod.onended = voice.release;
    mod.start(t0);
    mod.stop(t0 + dur + 0.05);

    // 2. Breath/hydraulic roar air wash + sub-bass stomp tremor
    if (this.noiseBuffer) {
      const nSrc = this.ctx.createBufferSource();
      nSrc.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 1.2;
      bp.frequency.setValueAtTime(480, t0);
      bp.frequency.exponentialRampToValueAtTime(140, t0 + dur);
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.001, t0);
      ng.gain.linearRampToValueAtTime(0.45, t0 + 0.12);
      ng.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
      nSrc.connect(bp);
      bp.connect(ng);
      ng.connect(this.master);
      if (this.reverbSend) ng.connect(this.reverbSend);
      voice.nodes.push(nSrc, bp, ng);
      voice.sources.push(nSrc);
      nSrc.start(t0);
      nSrc.stop(t0 + dur + 0.05);
    }

    const sub = this.ctx.createOscillator();
    const sg = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(64, t0);
    sub.frequency.exponentialRampToValueAtTime(20, t0 + 1.2);
    sg.gain.setValueAtTime(0.001, t0);
    sg.gain.linearRampToValueAtTime(0.6, t0 + 0.04);
    sg.gain.exponentialRampToValueAtTime(0.001, t0 + 1.25);
    sub.connect(sg);
    sg.connect(this.master);
    voice.nodes.push(sub, sg);
    voice.sources.push(sub);
    sub.start(t0);
    sub.stop(t0 + 1.3);
  }

  public playFusionCannonCharge(): void {
    if (!this.ctx || !this.master || this.muted) return;
    const t0 = this.ctx.currentTime;
    const dur = 0.92;
    const voice = this.acquireVoice(t0 + dur + 0.08, 2);
    if (!voice) return;

    const osc = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc2.type = 'sine';
    osc.frequency.setValueAtTime(175, t0);
    osc.frequency.exponentialRampToValueAtTime(1240, t0 + dur);
    osc2.frequency.setValueAtTime(350, t0);
    osc2.frequency.exponentialRampToValueAtTime(2480, t0 + dur);

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(600, t0);
    lp.frequency.exponentialRampToValueAtTime(3400, t0 + dur);

    g.gain.setValueAtTime(0.001, t0);
    g.gain.linearRampToValueAtTime(0.24, t0 + dur * 0.85);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur + 0.04);

    osc.connect(lp);
    osc2.connect(lp);
    lp.connect(g);
    g.connect(this.master);
    if (this.reverbSend) g.connect(this.reverbSend);
    voice.nodes.push(osc, osc2, lp, g);
    voice.sources.push(osc, osc2);
    osc.onended = voice.release;
    osc.start(t0);
    osc2.start(t0);
    osc.stop(t0 + dur + 0.06);
    osc2.stop(t0 + dur + 0.06);
  }

  public playFusionCannonFire(distanceScale = 1): void {
    if (!this.ctx || !this.master || this.muted) return;
    const d = Math.max(0.2, Math.min(1.05, distanceScale));
    const t0 = this.ctx.currentTime;
    const voice = this.acquireVoice(t0 + 0.52, 3);
    if (!voice) return;

    // Punchy Cybertronian Plasma Jet Cannon: resonant metallic snap + deep energy kick (zero harsh buzz)
    const plasma = this.ctx.createOscillator();
    const metal = this.ctx.createOscillator();
    const sub = this.ctx.createOscillator();
    const lp = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();

    plasma.type = 'triangle';
    plasma.frequency.setValueAtTime(640, t0);
    plasma.frequency.exponentialRampToValueAtTime(72, t0 + 0.28);

    metal.type = 'sine';
    metal.frequency.setValueAtTime(1180, t0);
    metal.frequency.exponentialRampToValueAtTime(290, t0 + 0.16);

    sub.type = 'sine';
    sub.frequency.setValueAtTime(145, t0);
    sub.frequency.exponentialRampToValueAtTime(32, t0 + 0.36);

    lp.type = 'lowpass';
    lp.Q.value = 1.8;
    lp.frequency.setValueAtTime(1850, t0);
    lp.frequency.exponentialRampToValueAtTime(220, t0 + 0.36);

    g.gain.setValueAtTime(0.001, t0);
    g.gain.linearRampToValueAtTime(0.46 * d, t0 + 0.007);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.42);

    plasma.connect(lp);
    metal.connect(lp);
    sub.connect(lp);
    lp.connect(g);
    g.connect(this.master);
    if (this.reverbSend) g.connect(this.reverbSend);

    voice.nodes.push(plasma, metal, sub, lp, g);
    voice.sources.push(plasma, metal, sub);
    sub.onended = voice.release;
    plasma.start(t0);
    metal.start(t0);
    sub.start(t0);
    plasma.stop(t0 + 0.32);
    metal.stop(t0 + 0.2);
    sub.stop(t0 + 0.45);

    this.playNoiseBurst(0.22, 'bandpass', 1450, 210, 0.28 * d, false, 1.3);
  }

  public playMegatronTankCannon(): void {
    if (!this.ctx || !this.master || this.muted) return;
    const t0 = this.ctx.currentTime;
    const voice = this.acquireVoice(t0 + 0.72, 4);
    if (!voice) return;

    // Deep heavy metallic Twin-Barrel Tank Cannon boom + breech ring + sub-bass shock
    const sub = this.ctx.createOscillator();
    const punch = this.ctx.createOscillator();
    const breech = this.ctx.createOscillator();
    const lp = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();

    sub.type = 'sine';
    sub.frequency.setValueAtTime(118, t0);
    sub.frequency.exponentialRampToValueAtTime(24, t0 + 0.56);

    punch.type = 'triangle';
    punch.frequency.setValueAtTime(290, t0);
    punch.frequency.exponentialRampToValueAtTime(48, t0 + 0.34);

    breech.type = 'sawtooth';
    breech.frequency.setValueAtTime(460, t0 + 0.06);
    breech.frequency.exponentialRampToValueAtTime(165, t0 + 0.24);

    lp.type = 'lowpass';
    lp.Q.value = 1.6;
    lp.frequency.setValueAtTime(1350, t0);
    lp.frequency.exponentialRampToValueAtTime(160, t0 + 0.52);

    g.gain.setValueAtTime(0.001, t0);
    g.gain.linearRampToValueAtTime(0.58, t0 + 0.009);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.62);

    sub.connect(lp);
    punch.connect(lp);
    breech.connect(lp);
    lp.connect(g);
    g.connect(this.master);
    if (this.reverbSend) g.connect(this.reverbSend);

    voice.nodes.push(sub, punch, breech, lp, g);
    voice.sources.push(sub, punch, breech);
    sub.onended = voice.release;
    sub.start(t0);
    punch.start(t0);
    breech.start(t0 + 0.05);
    sub.stop(t0 + 0.64);
    punch.stop(t0 + 0.38);
    breech.stop(t0 + 0.28);

    this.playNoiseBurst(0.32, 'lowpass', 980, 140, 0.38, false, 0.9);
  }

  public playTankLandingShockwave(): void {
    if (!this.ctx || !this.master || this.muted) return;
    const t0 = this.ctx.currentTime;
    const voice = this.acquireVoice(t0 + 0.85, 4);
    if (!voice) return;

    const sub = this.ctx.createOscillator();
    const clank = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(76, t0);
    sub.frequency.exponentialRampToValueAtTime(20, t0 + 0.68);
    clank.type = 'triangle';
    clank.frequency.setValueAtTime(220, t0);
    clank.frequency.exponentialRampToValueAtTime(64, t0 + 0.26);
    g.gain.setValueAtTime(0.001, t0);
    g.gain.linearRampToValueAtTime(0.62, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.74);

    sub.connect(g);
    clank.connect(g);
    g.connect(this.master);
    if (this.reverbSend) g.connect(this.reverbSend);

    voice.nodes.push(sub, clank, g);
    voice.sources.push(sub, clank);
    sub.onended = voice.release;
    sub.start(t0);
    clank.start(t0);
    sub.stop(t0 + 0.78);
    clank.stop(t0 + 0.3);

    this.playNoiseBurst(0.45, 'lowpass', 720, 110, 0.42, false, 0.85);
  }

  public playMegatronDefeatExplosion(): void {
    if (!this.ctx || !this.master || this.muted) return;
    this.playMeteorImpact(1.2);
    setTimeout(() => {
      this.playExplosion(1.0, 0);
      this.playThunder(1.0, 0);
    }, 220);
  }
  public dispose(): void {
    const ctx = this.ctx;
    this.ctx = null;
    this.master = null;
    this.activeVoices.length = 0;
    this.noiseBuffer = null;
    this.whiteNoiseBuffer = null;
    this.shockCurve = null;
    if (typeof AudioNode !== 'undefined') {
      const own = this as unknown as Record<string, unknown>;
      for (const key of Object.keys(own)) {
        if (own[key] instanceof AudioNode) own[key] = null;
      }
    }
    if (ctx && ctx.state !== 'closed') {
      void ctx.close().catch(() => undefined);
    }
  }

}
