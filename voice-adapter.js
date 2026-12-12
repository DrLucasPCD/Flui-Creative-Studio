// Flui voice adapter v2. Only the two projection matrices travel between devices.
const VoiceAdapter = (() => {
  const width = 768;
  const rank = 64;
  const count = width * rank;
  const bytes = 8 + 2 * count * 4 + 32;

  async function read(file) {
    if (file.size !== bytes) throw new Error("Escolha um arquivo .fluivoz compatível.");
    const buffer = await file.arrayBuffer();
    const header = new TextDecoder().decode(new Uint8Array(buffer, 0, 8));
    if (header !== "FLUIV002") throw new Error("Versão do modelo de voz incompatível.");
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(buffer, 0, bytes - 32)));
    const checksum = new Uint8Array(buffer, bytes - 32);
    if (!checksum.every((b, i) => b === hash[i])) throw new Error("Arquivo de voz corrompido.");
    const weights = new Float32Array(buffer, 8, count * 2);
    if (!weights.every((x) => Number.isFinite(x) && Math.abs(x) < 100)) throw new Error("Pesos de voz inválidos.");
    return {down: weights.subarray(0, count), up: weights.subarray(count)};
  }

  // GELU with an approximation of erf. Keep the same scaling as AudioAdapter in voice_model.py.
  function gelu(x) {
    const z = Math.abs(x) * Math.SQRT1_2;
    const t = 1 / (1 + 0.3275911 * z);
    const p = ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
    return 0.5 * x * (1 + Math.sign(x) * (1 - p * Math.exp(-z * z)));
  }

  function apply(tensor, {down, up}) {
    const data = tensor?.data;
    if (tensor?.dims?.at(-1) !== width || !(data instanceof Float32Array) || !data.length || data.length % width) {
      throw new Error("O modelo de voz requer o Whisper Small compatível.");
    }
    const hidden = new Float32Array(rank);
    for (let offset = 0; offset < data.length; offset += width) {
      for (let j = 0; j < rank; j++) {
        let sum = 0;
        for (let k = 0; k < width; k++) sum += down[j * width + k] * data[offset + k];
        hidden[j] = gelu(sum);
      }
      for (let j = 0; j < width; j++) {
        let sum = 0;
        for (let k = 0; k < rank; k++) sum += up[j * rank + k] * hidden[k];
        data[offset + j] += 0.25 * sum;
      }
    }
  }

  // Transformers.js 3.8.1 calls this once per audio window, before autoregressive decoding.
  // Restore the shared Small pipeline even if timestamp extraction or generation fails.
  async function run(pipeline, weights, transcribe) {
    if (!weights) return transcribe();
    const model = pipeline.model;
    const method = "_prepare_encoder_decoder_kwargs_for_generation";
    const prepare = model?.[method];
    if (typeof prepare !== "function" || model.config?.d_model !== width) {
      throw new Error("Este reconhecedor não aceita o arquivo de voz.");
    }
    let used = false;
    model[method] = async function (...args) {
      const inputs = await prepare.apply(this, args);
      apply(inputs.encoder_outputs, weights);
      used = true;
      return inputs;
    };
    try {
      const output = await transcribe();
      if (!used) throw new Error("Não foi possível aplicar o modelo de voz.");
      return output;
    } finally {
      model[method] = prepare;
    }
  }

  return {read, run};
})();
if (typeof module !== "undefined") module.exports = VoiceAdapter;
