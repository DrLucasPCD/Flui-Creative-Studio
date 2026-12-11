// Compare short utterances locally. These features are for phrase matching, not speaker identification.
const VoiceMemory = (() => {
  const bands = 24;
  const width = 12;
  const windowSize = 400;
  const taper = Float32Array.from(
    { length: windowSize },
    (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (windowSize - 1)),
  );
  // Goertzel filter bank on a mel scale, three samples per band.
  const filters = Float32Array.from({ length: bands * 3 }, (_, i) => {
    const frequency = 800 * Math.pow(9, i / (bands * 3 - 1)) - 700;
    return 2 * Math.cos((2 * Math.PI * frequency) / 16000);
  });
  const cosine = Array.from({ length: width }, (_, k) =>
    Float32Array.from({ length: bands }, (_, i) => Math.cos((Math.PI * (k + 1) * (i + 0.5)) / bands)),
  );

  function features(audio) {
    if (audio.length < 4800 || audio.length > 128000) return null;
    const frame = new Float32Array(windowSize);
    const power = new Float32Array(bands);
    const frames = [];
    let peak = 0;
    for (let pos = 0; pos + windowSize <= audio.length; pos += 480) {
      let energy = 0;
      for (let i = 0; i < windowSize; i++) {
        const x = audio[pos + i];
        energy += x * x;
        frame[i] = taper[i] * (x - 0.97 * (audio[pos + i - 1] || 0));
      }
      peak = Math.max(peak, energy);
      if (energy < 0.0004) continue;
      power.fill(0);
      for (let j = 0; j < filters.length; j++) {
        const coefficient = filters[j];
        let a = 0,
          b = 0;
        for (let i = 0; i < frame.length; i++) {
          const next = frame[i] + coefficient * a - b;
          b = a;
          a = next;
        }
        power[Math.floor(j / 3)] += a * a + b * b - coefficient * a * b;
      }
      for (let j = 0; j < bands; j++) power[j] = Math.log(1e-10 + power[j]);
      const vector = cosine.map((row) => row.reduce((sum, c, j) => sum + c * power[j], 0));
      frames.push({ energy, vector });
    }
    const voiced = frames.filter((f) => f.energy >= peak * 0.003);
    if (voiced.length < 9) return null;
    // Smooth adjacent spectra, remove constant channel coloration and quantize.
    const center = cosine.map((_, k) => voiced.reduce((s, f) => s + f.vector[k], 0) / voiced.length);
    return voiced.map((f, i) => {
      const v = f.vector.map(
        (x, k) => (2 * x + (voiced[i - 1] || f).vector[k] + (voiced[i + 1] || f).vector[k]) / 4 - center[k],
      );
      const length = Math.hypot(...v) || 1;
      return v.map((x) => Math.round((100 * x) / length));
    });
  }

  // Banded dynamic time warping, with a small penalty for stretching either recording.
  function distance(a, b) {
    if (!a || !b || Math.min(a.length, b.length) < Math.max(a.length, b.length) * 0.65) return Infinity;
    let prior = new Float64Array(b.length + 1).fill(Infinity);
    let row = prior.slice();
    prior[0] = 0;
    const radius = Math.ceil(b.length * 0.2);
    for (let i = 1; i <= a.length; i++) {
      row.fill(Infinity);
      const mid = Math.round((i * b.length) / a.length);
      for (let j = Math.max(1, mid - radius); j <= Math.min(mid + radius, b.length); j++) {
        let dot = 0;
        for (let k = 0; k < width; k++) dot += a[i - 1][k] * b[j - 1][k];
        row[j] = Math.max(0, 1 - dot / 10000) + Math.min(prior[j - 1], prior[j] + 0.05, row[j - 1] + 0.05);
      }
      [row, prior] = [prior, row];
    }
    return prior[b.length] / Math.max(a.length, b.length);
  }

  function suggest(sample, examples) {
    if (!sample) return "";
    const scores = examples
      .map((e) => ({ text: e.text, score: distance(sample, e.frames) }))
      .sort((a, b) => a.score - b.score);
    const best = scores[0];
    if (!best || best.score > 0.24 || scores.some((s) => s.text !== best.text && s.score < best.score + 0.06))
      return "";
    return best.text;
  }
  return { features, distance, suggest };
})();
if (typeof module !== "undefined") module.exports = VoiceMemory;
