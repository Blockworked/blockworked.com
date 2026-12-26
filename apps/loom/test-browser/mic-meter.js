// Study 135. Planar input stays on the audio thread. Each window is 20 ms.
export class Meter {
  constructor(rate, publish) {
    if (!Number.isInteger(rate) || rate < 8000 || rate > 192000) throw Error("Unsupported sample rate");
    this.rate = rate;
    this.publish = publish;
    this.phase = this.frames = this.energy = this.sequence = 0;
    this.adjust(10);
  }

  adjust(value) {
    this.held = this.noisy = false;
    this.streak = this.peak = this.calibration = 0;
    if (value === "calibrate") this.calibration = 50;
    else if (Number.isInteger(value)) this.threshold = Math.max(2, Math.min(80, value));
  }

  feed(channels) {
    const frames = channels[0]?.length;
    if (!frames || channels.length > 8 || frames > this.rate / 4 ||
        channels.some((channel) => channel.length !== frames)) throw Error("Invalid input buffer");
    for (let i = 0; i < frames; i++) {
      let sum = 0;
      for (const channel of channels) {
        const sample = channel[i];
        if (!Number.isFinite(sample)) throw Error("Invalid input sample");
        sum += Math.max(-1, Math.min(sample, 1));
      }
      this.energy += (sum / channels.length) ** 2;
      this.frames++;
      this.phase += 50;
      if (this.phase >= this.rate) {
        this.phase -= this.rate;
        this.window(Math.sqrt(this.energy / this.frames));
        this.energy = this.frames = 0;
      }
    }
  }

  window(rms) {
    if (this.calibration) {
      this.peak = Math.max(this.peak, rms);
      if (!--this.calibration) {
        this.noisy = this.peak > 0.4;
        if (!this.noisy) this.threshold = Math.max(2, Math.ceil(this.peak * 200));
      }
    } else if (!this.noisy) {
      const on = this.threshold / 100;
      const crossed = this.held ? rms < on * 0.63 : rms > on;
      this.streak = crossed ? this.streak + 1 : 0;
      if (this.streak === (this.held ? 5 : 2)) {
        this.held = !this.held;
        this.streak = 0;
      }
    }
    this.publish({
      sequence: ++this.sequence,
      level: Math.round(rms * 100),
      held: this.held,
      threshold: this.threshold,
      calibrating: this.calibration > 0,
      noisy: this.noisy,
    });
  }
}

if (typeof registerProcessor === "function") {
  class WindmillMeter extends AudioWorkletProcessor {
    constructor() {
      super();
      this.meter = new Meter(sampleRate, (reading) => this.port.postMessage(reading));
      this.port.onmessage = ({ data }) => this.meter.adjust(data);
    }
    process([channels]) {
      if (channels.length) this.meter.feed(channels);
      return true;
    }
  }
  registerProcessor("windmill-meter", WindmillMeter);
}
