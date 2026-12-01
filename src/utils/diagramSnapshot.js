function sorted(value) {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sorted(value[key])]),
    );
  return value;
}

export function snapshotKey(name, document) {
  const normalized = {
    ...document,
    database: document.database || "generic",
    references: document.references || document.relationships || [],
    areas: document.areas || document.subjectAreas || [],
    notes: document.notes || [],
    tables: document.tables || [],
    enums: document.enums || [],
    types: document.types || [],
  };
  delete normalized.relationships;
  delete normalized.subjectAreas;
  delete normalized.pan;
  delete normalized.zoom;
  return JSON.stringify(sorted({ name, document: normalized }));
}
