async function requestJson(fetchImpl, url, options = {}) {
  const response = await fetchImpl(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) throw new Error(data.error || "HTTP " + response.status);
  return data;
}

/**
 * Generic asset/model provider.
 * Content packs reference ids; the host resolves them.
 */
export function createHttpProvider({ baseUrl = "", fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== "function") throw new Error("fetch is required");
  const url = (pathname) => baseUrl.replace(/\/$/, "") + pathname;

  return {
    async listCharacters() {
      return (await requestJson(fetchImpl, url("/api/characters"))).characters || [];
    },
    async uploadCharacter(character) {
      return (await requestJson(fetchImpl, url("/api/characters"), {
        method: "POST",
        body: JSON.stringify(character)
      })).character;
    },
    async deleteCharacter(id) {
      return requestJson(fetchImpl, url("/api/characters/" + encodeURIComponent(id)), { method: "DELETE" });
    },
    async listWorldbooks() {
      return (await requestJson(fetchImpl, url("/api/worldbooks"))).worldbooks || [];
    },
    async getWorldbook(id) {
      return (await requestJson(fetchImpl, url("/api/worldbooks/" + encodeURIComponent(id)))).worldbook;
    },
    async importWorldbook(worldbook) {
      return (await requestJson(fetchImpl, url("/api/worldbooks"), {
        method: "POST",
        body: JSON.stringify(worldbook)
      })).worldbook;
    },
    async deleteWorldbook(id) {
      return requestJson(fetchImpl, url("/api/worldbooks/" + encodeURIComponent(id)), { method: "DELETE" });
    },
    async listModels({ refresh = false } = {}) {
      return requestJson(fetchImpl, url("/api/models" + (refresh ? "?refresh=1" : "")));
    },
    async selectModel(model) {
      return requestJson(fetchImpl, url("/api/models"), {
        method: "POST",
        body: JSON.stringify({ model })
      });
    }
  };
}
