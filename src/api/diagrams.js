const JSON_HEADERS = { "Content-Type": "application/json" };

async function request(url, options) {
  const response = await fetch(url, options);
  if (response.status === 204) return null;
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(
      body.error || `Request failed (${response.status})`,
    );
    error.status = response.status;
    error.diagram = body.diagram;
    throw error;
  }
  return body;
}

export const diagramApi = {
  me() {
    return request("/api/me");
  },
  async list() {
    const result = await request("/api/diagrams");
    return result.diagrams;
  },
  get(id) {
    return request(`/api/diagrams/${encodeURIComponent(id)}`);
  },
  create({ id, name, document }) {
    return request("/api/diagrams", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ id, name, document }),
    });
  },
  update(
    id,
    { name, document, baseVersion, operationId = crypto.randomUUID() },
  ) {
    return request(`/api/diagrams/${encodeURIComponent(id)}`, {
      method: "PUT",
      headers: JSON_HEADERS,
      body: JSON.stringify({ name, document, baseVersion, operationId }),
    });
  },
  history(id, { before, limit = 30 } = {}) {
    const query = new URLSearchParams({ limit: String(limit) });
    if (before) query.set("before", String(before));
    return request(`/api/diagrams/${encodeURIComponent(id)}/history?${query}`);
  },
  historyRevision(id, version) {
    return request(
      `/api/diagrams/${encodeURIComponent(id)}/history/${version}`,
    );
  },
  previewHistory(id, action) {
    return request(`/api/diagrams/${encodeURIComponent(id)}/history/preview`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify(action),
    }).then((preview) => ({ ...preview, operationId: crypto.randomUUID() }));
  },
  confirmHistory(id, action) {
    return request(`/api/diagrams/${encodeURIComponent(id)}/history/confirm`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify(action),
    });
  },
  delete(id) {
    return request(`/api/diagrams/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },
};
