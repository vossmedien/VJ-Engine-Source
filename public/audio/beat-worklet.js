/* global AudioWorkletProcessor, currentTime, registerProcessor */

class BeatWorkletProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.lastPostTime = 0;
  }

  process(inputs) {
    const input = inputs[0];
    const channel = input?.[0];

    if (!channel || channel.length === 0) {
      return true;
    }

    let sum = 0;
    let peak = 0;

    for (let index = 0; index < channel.length; index += 1) {
      const sample = channel[index];
      sum += sample * sample;
      peak = Math.max(peak, Math.abs(sample));
    }

    const rms = Math.sqrt(sum / channel.length);

    if (currentTime - this.lastPostTime >= 1 / 30) {
      this.port.postMessage({
        currentTime,
        rms,
        peak,
      });
      this.lastPostTime = currentTime;
    }

    return true;
  }
}

registerProcessor("beat-worklet-processor", BeatWorkletProcessor);
