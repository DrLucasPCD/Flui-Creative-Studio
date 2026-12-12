const PersonalVoice = (() => {
  const endpoint = location.protocol === "http:" && location.hostname === "127.0.0.1";
  let refreshTimer;
  let state;

  async function request(action, body) {
    const options = {cache: "no-store"};
    if (body !== undefined) {
      const binary = body instanceof ArrayBuffer;
      options.method = "POST";
      options.headers = {"Content-Type": binary ? "application/octet-stream" : "application/json"};
      options.body = binary ? body : JSON.stringify(body);
    }
    const response = await fetch("/voice/" + action, options);
    if (action === "export" && response.ok && response.headers.get("Content-Type") === "application/octet-stream") {
      return response.blob();
    }
    if (!response.headers.get("Content-Type")?.includes("application/json")) throw new Error("Abra o editor local no Mac.");
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Falha no serviço de voz.");
    return data;
  }

  function pcm16(audio) {
    const pcm = new ArrayBuffer(audio.length * 2);
    const view = new DataView(pcm);
    for (let i = 0; i < audio.length; i += 1) {
      view.setInt16(i * 2, Math.max(-32768, Math.min(32767, Math.round(audio[i] * 32768))), true);
    }
    return pcm;
  }

  async function sourceId(file) {
    const size = new TextEncoder().encode(String(file.size) + "\n");
    const sample = await new Blob([size, file.slice(0, 65536), file.slice(Math.max(0, file.size - 65536))]).arrayBuffer();
    const hash = await crypto.subtle.digest("SHA-256", sample);
    return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  async function save(file, text, audio, start) {
    if (audio.length < 8000 || audio.length > 320000) throw new Error("Escolha uma fala de 0,5 a 20 segundos.");
    const pcm = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(",")[1]);
      reader.onerror = () => reject(new Error("Não foi possível ler as amostras de áudio."));
      reader.readAsDataURL(new Blob([pcm16(audio)]));
    });
    await request("sample", {source: await sourceId(file), text, pcm, start});
  }

  async function initialize(onUpdate, onError) {
    if (!endpoint) return false;
    async function refresh() {
      clearTimeout(refreshTimer);
      try {
        const next = await request("status");
        if (Array.isArray(next.samples) && JSON.stringify(next) !== JSON.stringify(state)) {
          state = next;
          onUpdate(state);
        }
      } catch (error) {
        if (state) onError(error.message);
      }
      if (state) refreshTimer = setTimeout(refresh, state.progress ? 1200 : 4000);
    }
    await refresh();
    return Boolean(state);
  }

  return {
    initialize, save,
    exportModel: () => request("export", {}),
    train: () => request("train", {}),
    remove: (id) => request("remove", {id}),
    transcribe: (audio) => request("transcribe", pcm16(audio)),
  };
})();
