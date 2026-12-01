import { isDeepStrictEqual } from "node:util";

const collections = new Map([
  ["tables", "table"],
  ["references", "relationship"],
  ["enums", "enum"],
  ["types", "type"],
  ["notes", "note"],
  ["areas", "area"],
  ["fields", "field"],
  ["indices", "index"],
  ["uniqueConstraints", "constraint"],
]);
const structural = new Set([
  "table",
  "relationship",
  "enum",
  "type",
  "field",
  "index",
  "constraint",
]);
const visualProperties = new Set([
  "x",
  "y",
  "color",
  "collapsed",
  "locked",
  "width",
  "height",
]);

export const equal = isDeepStrictEqual;

function normalizedDocument(document) {
  return {
    ...Object.fromEntries(
      Object.entries(document).filter(
        ([key]) => !["relationships", "subjectAreas"].includes(key),
      ),
    ),
    references: document.references || document.relationships || [],
    areas: document.areas || document.subjectAreas || [],
  };
}

function identity(entity, index, collection) {
  if (
    entity?.id !== undefined &&
    !(
      typeof entity.id === "number" &&
      ["indices", "uniqueConstraints"].includes(collection)
    )
  ) {
    return { id: entity.id };
  }
  return entity?.name
    ? { name: entity.name, legacy: entity }
    : { index, value: entity };
}

function matches(entity, index, selector) {
  if (Object.hasOwn(selector, "id")) return entity?.id === selector.id;
  if (selector.name !== undefined) return entity?.name === selector.name;
  return index === selector.index && equal(entity, selector.value);
}

function resolve(root, path) {
  let value = root;
  for (const segment of path) {
    if (typeof segment === "string") value = value?.[segment];
    else
      value = Array.isArray(value)
        ? value.find((entity, index) => matches(entity, index, segment))
        : undefined;
  }
  return value;
}

export function diffDiagrams(before, after) {
  const changes = [];
  const add = (path, previous, next, entityType, label, property) => {
    changes.push({
      id: String(changes.length),
      path,
      kind:
        previous === undefined ? "add" : next === undefined ? "remove" : "edit",
      entityType,
      label,
      property,
      before: previous ?? null,
      after: next ?? null,
      beforeMissing: previous === undefined,
      afterMissing: next === undefined,
      reapplicable:
        structural.has(entityType) && !visualProperties.has(property),
    });
  };
  const visit = (
    previous,
    next,
    path,
    entityType = "diagram",
    label = after.name,
    property = "",
  ) => {
    if (equal(previous, next)) return;
    if (previous === undefined || next === undefined) {
      add(path, previous, next, entityType, label, property);
      return;
    }
    const collection = typeof path.at(-1) === "string" ? path.at(-1) : "";
    if (
      Array.isArray(previous) &&
      Array.isArray(next) &&
      collections.has(collection) &&
      previous.every((entity) => entity && typeof entity === "object") &&
      next.every((entity) => entity && typeof entity === "object")
    ) {
      const used = new Set();
      previous.forEach((entity, index) => {
        const selector = identity(entity, index, collection);
        const nextIndex = next.findIndex(
          (item, i) => !used.has(i) && matches(item, i, selector),
        );
        if (nextIndex >= 0) used.add(nextIndex);
        visit(
          entity,
          nextIndex >= 0 ? next[nextIndex] : undefined,
          [...path, selector],
          collections.get(collection),
          ["fields", "indices", "uniqueConstraints"].includes(collection)
            ? `${label}.${entity.name || next[nextIndex]?.name || selector.id}`
            : entity.name || next[nextIndex]?.name || label,
        );
      });
      if (
        previous.length === next.length &&
        used.size === previous.length &&
        previous.some(
          (entity, index) =>
            !matches(next[index], index, identity(entity, index, collection)),
        )
      ) {
        add(path, previous, next, entityType, label, collection);
      }
      next.forEach((entity, index) => {
        if (!used.has(index))
          visit(
            undefined,
            entity,
            [...path, identity(entity, index, collection)],
            collections.get(collection),
            ["fields", "indices", "uniqueConstraints"].includes(collection)
              ? `${label}.${entity.name || entity.id}`
              : entity.name || label,
          );
      });
      return;
    }
    if (
      previous &&
      next &&
      !Array.isArray(previous) &&
      !Array.isArray(next) &&
      typeof previous === "object" &&
      typeof next === "object"
    ) {
      for (const key of new Set([
        ...Object.keys(previous),
        ...Object.keys(next),
      ])) {
        visit(previous[key], next[key], [...path, key], entityType, label, key);
      }
      return;
    }
    add(path, previous, next, entityType, label, property);
  };
  const normalize = (diagram) => ({
    name: diagram.name,
    document: {
      ...Object.fromEntries(
        Object.entries(diagram.document).filter(
          ([key]) => !["relationships", "subjectAreas"].includes(key),
        ),
      ),
      ...Object.fromEntries(
        ["tables", "references", "enums", "types", "notes", "areas"].map(
          (key) => [
            key,
            (
              diagram.document[key] ||
              (key === "references"
                ? diagram.document.relationships
                : key === "areas"
                  ? diagram.document.subjectAreas
                  : null) ||
              []
            ).map((entity) =>
              key === "tables"
                ? {
                    ...entity,
                    fields: entity.fields || [],
                    indices: entity.indices || [],
                    uniqueConstraints: entity.uniqueConstraints || [],
                  }
                : entity,
            ),
          ],
        ),
      ),
    },
  });
  visit(normalize(before), normalize(after), []);
  for (const change of changes) {
    for (let i = 0; i < change.path.length; i += 1) {
      const selector = change.path[i];
      if (typeof selector !== "object") continue;
      for (const diagram of [before, after]) {
        const siblings = resolve(
          { ...diagram, document: normalizedDocument(diagram.document) },
          change.path.slice(0, i),
        );
        if (
          Array.isArray(siblings) &&
          siblings.filter((entity, index) => matches(entity, index, selector))
            .length > 1
        )
          change.reapplicable = false;
      }
    }
  }
  const relationshipText = (diagram, relationship) => {
    if (!relationship) return "";
    const tables = diagram.document.tables || [];
    const start = tables.find(
      (table) => table.id === relationship.startTableId,
    );
    const end = tables.find((table) => table.id === relationship.endTableId);
    const pairs = relationship.fields?.length
      ? relationship.fields
      : relationship.fieldPairs?.length
        ? relationship.fieldPairs
        : [
            {
              startFieldId: relationship.startFieldId,
              endFieldId: relationship.endFieldId,
            },
          ];
    return pairs
      .map(
        (pair) =>
          `${start?.name || "?"}.${start?.fields?.find((field) => field.id === pair.startFieldId)?.name || "?"} → ${end?.name || "?"}.${end?.fields?.find((field) => field.id === pair.endFieldId)?.name || "?"}`,
      )
      .join(", ");
  };
  for (const change of changes) {
    const referenceIndex = change.path.indexOf("references");
    if (referenceIndex < 0) continue;
    const path = change.path.slice(0, referenceIndex + 2);
    const previousRelationship = resolve(
      { ...before, document: normalizedDocument(before.document) },
      path,
    );
    const nextRelationship = resolve(
      { ...after, document: normalizedDocument(after.document) },
      path,
    );
    change.label =
      relationshipText(after, nextRelationship) ||
      relationshipText(before, previousRelationship);
    change.entityType = "relationship";
    if (change.path.length === path.length) {
      if (!change.beforeMissing)
        change.beforeDisplay = relationshipText(before, previousRelationship);
      if (!change.afterMissing)
        change.afterDisplay = relationshipText(after, nextRelationship);
    } else if (
      [
        "startTableId",
        "endTableId",
        "startFieldId",
        "endFieldId",
        "fields",
        "fieldPairs",
      ].includes(change.property)
    ) {
      if (!change.beforeMissing)
        change.beforeDisplay = relationshipText(before, previousRelationship);
      if (!change.afterMissing)
        change.afterDisplay = relationshipText(after, nextRelationship);
    }
  }
  const customNames = new Set(
    [...(after.document.enums || []), ...(after.document.types || [])].map(
      (type) => type.name?.toLowerCase(),
    ),
  );
  for (const change of changes) {
    const fields =
      change.entityType === "table"
        ? change.after?.fields || []
        : change.entityType === "field" && change.kind === "add"
          ? [change.after]
          : change.entityType === "field" && change.property === "type"
            ? [{ type: change.after }]
            : [];
    change.requiredTypes = fields
      .map((field) => field.type)
      .filter((type) => customNames.has(String(type).toLowerCase()));
  }
  const grouped = new Set();
  for (const rename of changes) {
    if (
      rename.property !== "name" ||
      !["field", "enum", "type"].includes(rename.entityType) ||
      rename.kind !== "edit"
    )
      continue;
    const companions = changes.filter((candidate) => {
      if (candidate === rename) return false;
      if (rename.entityType === "field") {
        return (
          ["index", "constraint"].includes(candidate.entityType) &&
          candidate.property === "fields" &&
          equal(candidate.path.slice(0, 3), rename.path.slice(0, 3)) &&
          Array.isArray(candidate.before) &&
          equal(
            candidate.before.map((name) =>
              name === rename.before ? rename.after : name,
            ),
            candidate.after,
          )
        );
      }
      return (
        candidate.entityType === "field" &&
        candidate.property === "type" &&
        String(candidate.before).toLowerCase() ===
          String(rename.before).toLowerCase() &&
        String(candidate.after).toLowerCase() ===
          String(rename.after).toLowerCase()
      );
    });
    if (companions.length) {
      rename.companions = companions;
      if (companions.some((candidate) => !candidate.reapplicable))
        rename.reapplicable = false;
      companions.forEach((candidate) => grouped.add(candidate));
    }
  }
  return changes.filter((change) => !grouped.has(change));
}

export function changeStatus(diagram, change) {
  const value = resolve(
    { ...diagram, document: normalizedDocument(diagram.document) },
    change.path,
  );
  const companions = (change.companions || []).map((related) =>
    changeStatus(diagram, related),
  );
  if (
    change.kind === "add" &&
    typeof change.path.at(-1) === "object" &&
    value !== undefined
  ) {
    if (change.path.at(-1).legacy && !equal(value, change.after))
      return "conflict";
    return "applied";
  }
  if (
    equal(value, change.afterMissing ? undefined : change.after) &&
    companions.every((status) => status === "applied")
  )
    return "applied";
  if (
    equal(value, change.beforeMissing ? undefined : change.before) &&
    companions.every((status) => status !== "conflict")
  )
    return "absent";
  return "conflict";
}

function referenceIssues(diagram) {
  const document = diagram.document;
  const tables = document.tables || [];
  const issues = new Set();
  for (const relationship of document.references || []) {
    const start = tables.find(
      (table) => table.id === relationship.startTableId,
    );
    const end = tables.find((table) => table.id === relationship.endTableId);
    const pairs = relationship.fields?.length
      ? relationship.fields
      : relationship.fieldPairs?.length
        ? relationship.fieldPairs
        : [
            {
              startFieldId: relationship.startFieldId,
              endFieldId: relationship.endFieldId,
            },
          ];
    if (
      !start ||
      !end ||
      pairs.some(
        (pair) =>
          !(start.fields || []).some(
            (field) => field.id === pair.startFieldId,
          ) ||
          !(end.fields || []).some((field) => field.id === pair.endFieldId),
      )
    ) {
      issues.add(
        `relationship:${relationship.id}:${relationship.startTableId}:${relationship.endTableId}:${JSON.stringify(pairs)}`,
      );
    }
  }
  for (const table of tables) {
    for (const key of ["indices", "uniqueConstraints"]) {
      for (const index of table[key] || []) {
        if (
          (index.fields || []).some(
            (name) =>
              !(table.fields || []).some((field) => field.name === name),
          )
        )
          issues.add(
            `${table.id}:${key}:${index.id}:${index.name}:${JSON.stringify(index.fields)}`,
          );
      }
    }
  }
  return issues;
}

export function reapplyChange(diagram, change, { validate = true } = {}) {
  if (!change?.reapplicable)
    return {
      status: "conflict",
      message: "This change cannot be reapplied individually",
    };
  const status = changeStatus(diagram, change);
  if (status === "applied")
    return {
      status: "already_applied",
      message: "The change is already present",
    };
  if (status !== "absent")
    return {
      status: "conflict",
      message: "The affected value has changed since this edit",
    };
  for (let i = 0; i < change.path.length - 1; i += 1) {
    const selector = change.path[i];
    if (typeof selector !== "object" || !selector.legacy) continue;
    const parent = resolve(
      { ...diagram, document: normalizedDocument(diagram.document) },
      change.path.slice(0, i + 1),
    );
    if (parent && !equal(parent, selector.legacy))
      return {
        status: "conflict",
        message:
          "This legacy entity has changed. Restore its complete version instead.",
      };
  }
  let result = structuredClone(diagram);
  result.document = normalizedDocument(result.document);
  const parentPath = change.path.slice(0, -1);
  let parent = resolve(result, parentPath);
  const segment = change.path.at(-1);
  if (
    change.path.some(
      (part) =>
        typeof part === "string" &&
        ["__proto__", "prototype", "constructor"].includes(part),
    )
  )
    return { status: "conflict", message: "Unsupported property" };
  if (
    parent === undefined &&
    typeof parentPath.at(-1) === "string" &&
    typeof segment === "object"
  ) {
    const owner = resolve(result, parentPath.slice(0, -1));
    if (owner && collections.has(parentPath.at(-1))) {
      owner[parentPath.at(-1)] = [];
      parent = owner[parentPath.at(-1)];
    }
  }
  if (!parent)
    return {
      status: "conflict",
      message: "A parent entity is missing; recover it first",
    };
  if (typeof segment === "object") {
    const index = parent.findIndex((entity, i) => matches(entity, i, segment));
    if (change.afterMissing) parent.splice(index, 1);
    else if (index < 0) {
      if (
        change.after?.name &&
        parent.some((entity) => entity.name === change.after.name)
      )
        return {
          status: "conflict",
          message: "An entity with this name already exists",
        };
      parent.push(structuredClone(change.after));
    } else parent[index] = structuredClone(change.after);
  } else if (segment === "name") {
    const siblings = resolve(result, change.path.slice(0, -2));
    if (
      Array.isArray(siblings) &&
      siblings.some(
        (entity) => entity !== parent && entity.name === change.after,
      )
    )
      return {
        status: "conflict",
        message: "An entity with this name already exists",
      };
    parent[segment] = structuredClone(change.after);
  } else if (change.afterMissing) delete parent[segment];
  else parent[segment] = structuredClone(change.after);
  for (const companion of change.companions || []) {
    const reapplied = reapplyChange(result, companion, { validate: false });
    if (reapplied.status === "already_applied") continue;
    if (reapplied.status !== "ready") return reapplied;
    result = reapplied.diagram;
  }
  if (!validate) return { status: "ready", diagram: result };
  const availableTypes = new Set(
    [...(result.document.enums || []), ...(result.document.types || [])].map(
      (type) => type.name?.toLowerCase(),
    ),
  );
  if (
    (change.requiredTypes || []).some(
      (type) => !availableTypes.has(String(type).toLowerCase()),
    )
  )
    return {
      status: "conflict",
      message: "Recover the custom type used by this column first",
    };
  const existingIssues = referenceIssues({
    ...diagram,
    document: normalizedDocument(diagram.document),
  });
  if (
    [...referenceIssues(result)].some((issue) => !existingIssues.has(issue))
  ) {
    return {
      status: "conflict",
      message:
        "The change requires related tables, columns or constraints to be recovered first",
    };
  }
  if (
    ["enum", "type"].includes(change.entityType) &&
    (change.kind === "remove" || change.property === "name")
  ) {
    const oldName =
      change.kind === "remove" ? change.before?.name : change.before;
    if (
      oldName &&
      (result.document.tables || []).some((table) =>
        (table.fields || []).some(
          (field) =>
            String(field.type).toLowerCase() === String(oldName).toLowerCase(),
        ),
      )
    ) {
      return {
        status: "conflict",
        message: "Columns still depend on this type; update them first",
      };
    }
  }
  return { status: "ready", diagram: result };
}
