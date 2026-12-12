const test = require("node:test");
const assert = require("node:assert/strict");
const speech = require("../speech-captions.js");
const memory = require("../voice-memory.js");

const span = (start, end) => ({ start, end });
const phrase = "Você acha que o sarampo acabou? Então presta atenção.";
const words = (list) => list.map((w) => w.text).join(" ");

test("silêncio não gera fala e uma pausa separa as frases", () => {
  const audio = new Float32Array(16000 * 6);
  assert.deepEqual(speech.intervals(audio), []);
  assert.deepEqual(speech.timedWords({ text: "texto inventado" }, []), []);
  audio.fill(0.2, 8000, 48000);
  audio.fill(0.045, 64000, 88000);
  const spans = speech.intervals(audio);
  assert.equal(spans.length, 2);
  const cues = speech.groupWords(speech.distribute(phrase, spans), "balanced");
  assert.equal(words(cues), phrase);
  assert.equal(cues.length, 2);
  assert.ok(cues[0].start > 0.4 && cues[0].end < 3.1 && cues[1].start > 3.9);
});

test("destaque segue o início real e acompanha a duração editada", () => {
  const entries = speech.timedWords(
    {
      chunks: [
        { text: "Hoje", timestamp: [1, 1.2] },
        { text: "é", timestamp: [1.2, 1.35] },
        { text: "sexta.", timestamp: [1.35, 2.5] },
      ],
    },
    [span(0, 3)],
  );
  const [cue] = speech.groupWords(entries);
  assert.equal(speech.wordIndex(cue, 1.4, 3), 2);
  assert.equal(speech.wordIndex({ ...cue, start: 10, end: 13 }, 10.4, 3), 1);
  assert.equal(speech.wordIndex(cue, 1.4, 4), 1);
  assert.equal(speech.wordIndex(span(1, 2), 1.9, 2), 1);
});

test("preserva repetições, horários coincidentes, ausentes e fora do arquivo", () => {
  const list = speech.timedWords(
    {
      chunks: [
        { text: "Não,", timestamp: [0, 0.3] },
        { text: "não", timestamp: [0.3, 0.3] },
        { text: "é", timestamp: [0.3, 0.7] },
        { text: "isso", timestamp: [0.7, null] },
        { text: "aqui.", timestamp: [7.5, null] },
      ],
    },
    [span(0, 2)],
  );
  assert.equal(words(list), "Não, não é isso aqui.");
  assert.equal(list[1].start, 0.3);
  assert.ok(list.every((w, i) => w.end > w.start && w.end <= 2 && (!i || w.start >= list[i - 1].end)));
});

test("regras explícitas preservam pontuação e evitam substituições parciais ou em cascata", () => {
  const input = speech.distribute("Saranpo? Saranpos. Para lisia cerebral.", [span(0, 5)]);
  const rules = speech.rules("saranpo => sarampo\nsarampo => outro\npara lisia => paralisia\npara => erro");
  const corrected = speech.correct(input, rules);
  assert.equal(words(corrected), "sarampo? Saranpos. paralisia cerebral.");
  assert.equal(corrected[2].start, input[2].start);
  assert.equal(corrected[2].end, input[3].end);
  assert.equal(speech.rules("nada => "), null);
  assert.equal(speech.rules("sem par"), null);
});

test("aplica deslocamento, velocidade e cortes sem repetir a palavra cortada", () => {
  const list = ["antes", "uma", "duas", "três", "fim"].map((text, i) => ({ text, start: i, end: i + 1 }));
  const mapped = speech.project(list, { start: 10, offset: 1, rate: 2 }, [span(10, 10.3), span(10.4, 11.5)]);
  assert.equal(words(mapped), "uma duas três");
  assert.equal(mapped[0].end, 10.3);
  assert.equal(mapped.at(-1).end, 11.5);
  assert.equal(speech.groupWords(mapped).length, 2);
  const cut = speech.project(list, { start: 0, offset: 0, rate: 1 }, [span(0, 1), { ...span(1, 3), removed: 2 }]);
  assert.equal(words(cut), "antes três fim");
});

test("a memória sugere uma repetição, rejeita silêncio, outro som e exemplos ambíguos", () => {
  const tones = (freq, speed = 1) =>
    Float32Array.from(
      { length: Math.round(16000 / speed) },
      (_, i) => Math.sin((2 * Math.PI * i * freq[Math.floor((i * speed) / 4000)]) / 16000) * 0.2,
    );
  const a = [200, 450, 800, 320];
  const frames = memory.features(tones(a));
  const saved = [{ text: "frase", frames }];
  assert.equal(memory.suggest(memory.features(tones(a, 1.08)), saved), "frase");
  assert.equal(memory.suggest(memory.features(tones([980, 250, 520, 1600])), saved), "");
  assert.equal(memory.suggest(frames, [...saved, { text: "outra", frames }]), "");
  assert.equal(memory.features(new Float32Array(16000)), null);
});

test("junta sufixos e pontuação soltos sem cortar o artigo antes de uma palavra longa", () => {
  const list = speech.timedWords(
    {
      chunks: [
        { text: " Disseram", timestamp: [0, 0.4] },
        { text: "-me", timestamp: [0.4, 0.5] },
        { text: " isso", timestamp: [0.5, 0.8] },
        { text: "!", timestamp: [0.8, 1] },
      ],
    },
    [span(0, 1)],
  );
  assert.equal(words(list), "Disseram-me isso!");
  const cues = speech.groupWords(speech.distribute("Essa frase apresenta a neurociência", [span(0, 2)]), "short");
  assert.equal(cues.at(-1).text, "a neurociência");
});

test("importa tempos de SRT e VTT com milissegundos e texto em várias linhas", () => {
  const srt = "\ufeff1\r\n00:00:01,250 --> 00:00:02,300\r\nOi,\r\ntudo bem?";
  const vtt = "WEBVTT\n\n01\n00:01.250 --> 00:02.300 align:start\n<i>Oi, tudo bem?</i>";
  for (const source of [srt, vtt]) {
    assert.deepEqual(speech.readSubtitles(source, 3), [{start: 1.25, end: 2.3, text: "Oi, tudo bem?"}]);
  }
  assert.throws(() => speech.readSubtitles(srt, 1), /duração/);
  assert.throws(() => speech.readSubtitles(vtt + "\n\n00:02.200 --> 00:03.000\nMais", 3), /sobreposição/);
  assert.throws(() => speech.readSubtitles("Inválido", 3));
});

const adapter = require("../voice-adapter.js");

test("aplica as matrizes somente durante a geração e restaura o Whisper em caso de erro", async () => {
  const size = 64 * 768;
  const input = new Uint8Array(8 + size * 8 + 32);
  input.set(new TextEncoder().encode("FLUIV002"));
  const weights = new Float32Array(input.buffer, 8, size * 2);
  weights[0] = 1;
  weights[size] = 2;
  input.set(require("node:crypto").createHash("sha256").update(input.subarray(0, -32)).digest(), input.length - 32);
  const valid = await adapter.read(new Blob([input]));
  input[24] ^= 1;
  await assert.rejects(adapter.read(new Blob([input])), /corrompido/);
  await assert.rejects(adapter.read(new Blob(["x"])), /compatível/);
  const method = "_prepare_encoder_decoder_kwargs_for_generation";
  const original = async () => {
    const data = new Float32Array(768);
    data[0] = 1;
    return {encoder_outputs: {data, dims: [1, 1, 768]}};
  };
  const model = {config: {d_model: 768}, [method]: original};
  const predict = async () => (await model[method]()).encoder_outputs.data[0];
  assert.ok(Math.abs(await adapter.run({model}, valid, predict) - 1.42067237) < 0.000001);
  assert.equal(model[method], original);
  assert.equal(await adapter.run({model}, null, predict), 1);
  await assert.rejects(adapter.run({model}, valid, async () => {throw Error("teste");}), /teste/);
  assert.equal(model[method], original);
  await assert.rejects(adapter.run({model}, valid, async () => []), /aplicar/);
});
