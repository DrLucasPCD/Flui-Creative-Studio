// Pure helpers shared by video, narration and the local voice example library.
const SpeechCaptions = (() => {
  const rate = 16000;
  const limits = { short: [30, 3.2], balanced: [46, 4.4], long: [64, 5.8] };
  const tokens = (text) =>
    String(text || "")
      .trim()
      .split(/\s+/u)
      .filter(Boolean);
  const key = (text) =>
    text
      .normalize("NFC")
      .toLocaleLowerCase("pt-BR")
      .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
  const endsSentence = (text) => /[.!?…:]["”')]*$/u.test(text) && !/^(dr|dra|sr|sra|prof)\.$/iu.test(text);
  const weight = (text) => 1 + Math.min(12, key(text).length) * 0.35;
  const gap = 0.55;
  const connectors = new Set(
    "a o os as um uma uns umas de da do das dos em no na nos nas para por ao à com e que".split(" "),
  );

  // Energy is only a timing hint. Do not gate quieter syllables out of the ASR input.
  function intervals(audio) {
    const levels = [];
    for (let i = 0; i < audio.length; i += 320) {
      let energy = 0;
      for (let j = i; j < Math.min(i + 320, audio.length); j++) energy += audio[j] ** 2;
      levels.push(Math.sqrt(energy / 320));
    }
    const sorted = [...levels].sort((a, b) => a - b);
    const loud = sorted[Math.floor(levels.length * 0.9)] || sorted.at(-1) || 0;
    const threshold = Math.max(
      0.001,
      Math.min(loud * 0.22, Math.max(loud * 0.045, (sorted[Math.floor(levels.length * 0.1)] || 0) * 2)),
    );
    const spans = [];
    levels.forEach((level, i) => {
      if (level < threshold) return;
      const last = spans.at(-1);
      const start = i * 0.02;
      if (!last || start - last.end >= gap) spans.push({ start, end: start + 0.02, frames: 1 });
      else {
        last.end = start + 0.02;
        last.frames++;
      }
    });
    return spans
      .filter((span) => span.frames >= 4)
      .map((span) => ({
        start: Math.max(0, span.start - 0.06),
        end: Math.min(audio.length / rate, span.end + 0.08),
      }));
  }

  // Distribute only over audible spans, preferring sentence boundaries near pauses.
  function distribute(text, spans) {
    const words = tokens(text);
    const total = spans.reduce((sum, span) => sum + span.end - span.start, 0);
    if (!words.length || total <= 0) return [];
    const weights = words.map(weight);
    const size = weights.reduce((a, b) => a + b, 0);
    const result = [];
    let index = 0;
    let elapsed = 0;
    let used = 0;
    for (const span of spans) {
      elapsed += span.end - span.start;
      let endIndex = index;
      let sum = used;
      const target = (size * elapsed) / total;
      while (endIndex < words.length && sum + weights[endIndex] / 2 <= target) sum += weights[endIndex++];
      if (span === spans.at(-1)) endIndex = words.length;
      else if (endIndex > index && endIndex < words.length && !endsSentence(words[endIndex - 1])) {
        if (endIndex > index + 1 && endsSentence(words[endIndex - 2])) endIndex--;
        else if (endIndex + 1 < words.length && endsSentence(words[endIndex])) endIndex++;
      }
      const partSize = weights.slice(index, endIndex).reduce((a, b) => a + b, 0);
      let start = span.start;
      while (index < endIndex) {
        const end =
          index + 1 === endIndex ? span.end : start + ((span.end - span.start) * weights[index]) / partSize;
        result.push({ text: words[index], start, end });
        start = end;
        used += weights[index++];
      }
    }
    return result;
  }

  function timedWords(result, spans) {
    if (!spans.length) return [];
    const chunks = [];
    for (const chunk of result?.chunks || []) {
      const text = chunk.text?.trim();
      if (!text) continue;
      // The tokenizer sometimes returns a hyphenated suffix or punctuation separately.
      const previous = chunks.at(-1);
      if (previous && (/^[.,;:!?…]+$/u.test(text) || /^[-’']\p{L}/u.test(chunk.text))) {
        previous.text += text;
        previous.timestamp[1] = chunk.timestamp?.[1] ?? previous.timestamp[1];
      } else chunks.push({ text, timestamp: [...(chunk.timestamp || [])] });
    }
    const fallback = () => distribute(chunks.length ? chunks.map((c) => c.text).join(" ") : result?.text, spans);
    const lastEnd = spans.at(-1).end;
    if (!chunks.length) return fallback();
    // Keep reliable anchors even when a few tokens point into silence or past the file.
    const aligned = [];
    let pending = [];
    let cursor = 0;
    let active = 0;
    for (const chunk of chunks) {
      const start = chunk.timestamp?.[0];
      if (Number.isFinite(start) && start < lastEnd) {
        while (active < spans.length && spans[active].end <= start) active++;
      }
      if (!Number.isFinite(start) || start < cursor || start >= lastEnd || start < spans[active]?.start - 0.16) {
        pending.push(chunk.text.trim());
        continue;
      }
      if (pending.length) {
        if (aligned.length) {
          const prior = aligned.at(-1);
          prior.text += " " + pending.join(" ");
          prior.timestamp[1] = start;
        } else {
          aligned.push({ text: pending.join(" "), timestamp: [spans[0].start, start] });
        }
        pending = [];
      }
      cursor = start;
      aligned.push({ text: chunk.text.trim(), timestamp: [...chunk.timestamp] });
    }
    if (!aligned.length) return fallback();
    if (pending.length) {
      aligned.at(-1).text += " " + pending.join(" ");
      aligned.at(-1).timestamp[1] = lastEnd;
    }
    const words = [];
    let spanIndex = 0;
    for (let i = 0; i < aligned.length; i++) {
      const chunk = aligned[i];
      const [from, to] = chunk.timestamp;
      const next = aligned[i + 1]?.timestamp[0] ?? lastEnd;
      // Whisper can give several tokens one timestamp. Share the next usable interval.
      let text = chunk.text.trim();
      let boundary = next;
      while (boundary === from && i + 1 < aligned.length) {
        text += " " + aligned[++i].text.trim();
        boundary = aligned[i + 1]?.timestamp[0] ?? lastEnd;
      }
      const rawEnd = aligned[i] === chunk ? to : aligned[i].timestamp[1];
      const until = Number.isFinite(rawEnd) && rawEnd > from ? Math.min(boundary, rawEnd) : boundary;
      if (until <= from) return fallback();
      while (spanIndex + 1 < spans.length && spans[spanIndex].end <= from) spanIndex++;
      const regions = [];
      for (let j = spanIndex; j < spans.length && spans[j].start < until; j++) {
        const start = Math.max(from, spans[j].start);
        const end = Math.min(until, spans[j].end);
        if (end > start) regions.push({ start, end });
      }
      if (!regions.length) return fallback();
      if (tokens(text).length === 1) {
        const best = regions.reduce((a, b) => (b.end - b.start > a.end - a.start ? b : a));
        words.push({ text, ...best });
      } else words.push(...distribute(text, regions));
    }
    return words;
  }

  function rules(value) {
    const list = [];
    for (const line of value.split("\n")) {
      if (!line.trim()) continue;
      const [source, replacement, ...extra] = line.split("=>").map((item) => item.trim());
      const match = tokens(source).map(key);
      if (!source || !replacement || extra.length || match.some((item) => !item)) return null;
      list.push({ match, replacement });
    }
    return list.sort((a, b) => b.match.length - a.match.length);
  }

  function correct(words, list) {
    if (!list.length) return words;
    const out = [];
    const keys = words.map((w) => key(w.text));
    for (let i = 0; i < words.length;) {
      const rule = list.find(({ match }) =>
        match.every(
          (term, j) =>
            keys[i + j] === term &&
            (!j ||
              (!words[i + j].breakBefore &&
                !endsSentence(words[i + j - 1].text) &&
                words[i + j].start - words[i + j - 1].end < gap)),
        ),
      );
      if (!rule) {
        out.push(words[i++]);
        continue;
      }
      const group = words.slice(i, i + rule.match.length);
      const tail = group.at(-1);
      const punctuation = tail.text.match(/[.,;:!?…]+$/u)?.[0] || "";
      const text = rule.replacement + (/[.,;:!?…]$/u.test(rule.replacement) ? "" : punctuation);
      const replacement = tokens(text);
      if (replacement.length === group.length) group.forEach((w, j) => out.push({ ...w, text: replacement[j] }));
      else out.push(...distribute(text, [{ start: group[0].start, end: tail.end }]));
      i += group.length;
    }
    return out;
  }

  function groupWords(words, mode) {
    const [chars, seconds] = limits[mode] || limits.balanced;
    const cues = [];
    let group = [];
    function flush() {
      if (!group.length) return;
      const start = group[0].start;
      const end = group.at(-1).end;
      if (end > start)
        cues.push({
          text: group.map((w) => w.text).join(" "),
          start,
          end,
          // Fractions stay valid when the user moves or stretches the cue.
          wordStarts: group.map((w) => (w.start - start) / (end - start)),
        });
      group = [];
    }
    for (const word of words) {
      const last = group.at(-1);
      if (last && (word.breakBefore || endsSentence(last.text) || word.start - last.end >= gap - 0.14)) {
        flush();
      } else if (
        last &&
        (word.end - group[0].start > seconds ||
          group.reduce((sum, w) => sum + w.text.length + 1, word.text.length) > chars)
      ) {
        const carry =
          group.length > 1 &&
          connectors.has(last.text.toLocaleLowerCase("pt-BR")) &&
          word.end - last.start <= seconds &&
          last.text.length + word.text.length + 1 <= chars;
        if (carry) group.pop();
        flush();
        if (carry) group.push(last);
      }
      group.push(word);
    }
    flush();
    return cues;
  }

  function wordIndex(cue, time, count) {
    if (!count || cue.end <= cue.start) return 0;
    const progress = Math.max(0, Math.min(1, (time - cue.start) / (cue.end - cue.start)));
    if (cue.wordStarts?.length === count) {
      for (let i = count - 1; i > 0; i--) if (progress + 1e-8 >= cue.wordStarts[i]) return i;
      return 0;
    }
    return Math.min(count - 1, Math.floor(progress * count));
  }

  function project(items, clip, segments) {
    const mapped = [];
    const seen = new Set();
    for (const segment of segments) {
      let first = true;
      const origin = clip.start - clip.offset / clip.rate - (segment.removed || 0);
      for (const item of items) {
        if (item.text && seen.has(item)) continue;
        const start = Math.max(segment.start, origin + item.start / clip.rate);
        const end = Math.min(segment.end, origin + item.end / clip.rate);
        if (end <= start) continue;
        mapped.push({ ...item, start, end, breakBefore: first });
        if (item.text) seen.add(item);
        first = false;
      }
    }
    return mapped;
  }

  function readSubtitles(source, duration) {
    const timing = /^((?:\d+:)?[0-5]\d:[0-5]\d[.,]\d{3})\s+-->\s+((?:\d+:)?[0-5]\d:[0-5]\d[.,]\d{3})(?:\s+.*)?$/;
    const seconds = (time) => time.replace(",", ".").split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
    const cues = [];
    for (const block of source.replace(/\r\n?/g, "\n").trim().split(/\n[ \t]*\n+/)) {
      const lines = block.trim().split("\n");
      if (/^(WEBVTT|NOTE|STYLE|REGION)(\s|$)/.test(lines[0])) continue;
      if (!lines[0].includes("-->")) lines.shift();
      const match = timing.exec(lines.shift()?.trim() || "");
      const text = lines.join(" ").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
      if (!match || !text) throw new Error("Confira o texto e os tempos da legenda " + (cues.length + 1) + ".");
      const start = seconds(match[1]);
      const end = seconds(match[2]);
      if (start < (cues.at(-1)?.end ?? 0) || end <= start) {
        throw new Error("Confira a ordem e a sobreposição dos tempos na legenda " + (cues.length + 1) + ".");
      }
      if (start >= duration || end > duration + 0.1) throw new Error("A legenda ultrapassa a duração do projeto.");
      cues.push({start, end: Math.min(duration, end), text});
    }
    if (!cues.length) throw new Error("Nenhuma legenda encontrada.");
    return cues;
  }

  return { intervals, distribute, timedWords, rules, correct, groupWords, wordIndex, project, readSubtitles };
})();
if (typeof module !== "undefined") module.exports = SpeechCaptions;
