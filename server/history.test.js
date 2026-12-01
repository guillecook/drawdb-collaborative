import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createDiagramStore, openDatabase } from "./database.js";

const actor = { id: "alice", email: "alice@example.com" };
const initial = {
  tables: [
    {
      id: 0,
      name: "customers",
      fields: [{ id: 0, name: "id", type: "INTEGER" }],
      indices: [],
      uniqueConstraints: [],
    },
  ],
  references: [],
};

function fixture(t) {
  const database = openDatabase(":memory:");
  t.after(() => database.close());
  const store = createDiagramStore(database);
  store.create({ id: "test", name: "Schema", document: initial, actor });
  return store;
}

function save(store, document, operationId) {
  return store.updateSnapshot({
    id: "test",
    name: "Schema",
    document,
    baseVersion: store.get("test").version,
    operationId,
    actor,
  });
}

function confirm(store, action, sourceVersion, changeId) {
  const preview = store.preview({
    id: "test",
    action,
    sourceVersion,
    changeId,
  });
  assert.equal(preview.status, "ready");
  return store.confirm({
    id: "test",
    action,
    sourceVersion,
    changeId,
    baseVersion: preview.baseVersion,
    operationId: `action-${preview.baseVersion}`,
    actor,
  });
}

test("history persists attribution, no-op and retries while preserving existing versions", (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "drawdb-history-"));
  const file = path.join(directory, "test.sqlite");
  t.after(() => rmSync(directory, { recursive: true }));
  let database = openDatabase(file);
  database
    .prepare("INSERT INTO diagrams VALUES (?, ?, ?, ?, ?, ?)")
    .run(
      "test",
      "Legacy",
      JSON.stringify(initial),
      7,
      "2026-01-01",
      "2026-01-02",
    );
  database.close();
  database = openDatabase(file);
  const store = createDiagramStore(database);
  assert.equal(store.history("test").revisions[0].version, 7);
  assert.equal(store.history("test").revisions[0].actorEmail, null);
  const input = {
    id: "test",
    name: "Edited",
    document: initial,
    baseVersion: 7,
    operationId: "save-1",
    actor,
  };
  assert.equal(store.updateSnapshot(input).diagram.version, 8);
  assert.equal(
    store.updateSnapshot({ ...input, baseVersion: 8, operationId: "no-change" })
      .status,
    "no_change",
  );
  assert.equal(
    store.updateSnapshot({
      ...input,
      name: "Later",
      baseVersion: 8,
      operationId: "save-2",
    }).diagram.version,
    9,
  );
  const retry = store.updateSnapshot(input);
  assert.equal(retry.status, "duplicate");
  assert.equal(retry.appliedVersion, 8);
  assert.equal(
    store.updateSnapshot({ ...input, name: "Different" }).status,
    "conflict",
  );
  database.close();
  database = openDatabase(file);
  const reloaded = createDiagramStore(database);
  assert.equal(reloaded.history("test").revisions.length, 3);
  assert.equal(reloaded.getRevision("test", 8).actorEmail, actor.email);
  database.close();
});

test("restore and selective reapply preserve unrelated edits and skipped history", (t) => {
  const store = fixture(t);
  const withEmail = structuredClone(initial);
  withEmail.tables[0].fields.push({
    id: "email",
    name: "email",
    type: "VARCHAR(255)",
  });
  save(store, withEmail, "add-email");
  const changeId = store
    .getRevision("test", 2)
    .changes.find((change) => change.entityType === "field").id;
  const other = structuredClone(withEmail);
  other.tables.push({ id: "orders", name: "orders", fields: [] });
  save(store, other, "add-orders");
  assert.equal(confirm(store, "restore", 1).diagram.version, 4);
  assert.equal(store.getRevision("test", 4).sourceVersion, 1);
  assert.equal(store.getRevision("test", 4).previousVersion, 3);
  assert.equal(
    store
      .getRevision("test", 2)
      .changes.find((change) => change.id === changeId).status,
    "absent",
  );
  const current = structuredClone(store.get("test").document);
  current.tables[0].comment = "Keep this edit";
  save(store, current, "comment");
  const reapplied = confirm(store, "reapply", 2, changeId);
  assert.equal(reapplied.diagram.document.tables[0].comment, "Keep this edit");
  assert.equal(reapplied.diagram.document.tables[0].fields[1].name, "email");
  assert.equal(reapplied.diagram.document.tables.length, 1);
  assert.equal(
    store.preview({ id: "test", action: "reapply", sourceVersion: 2, changeId })
      .status,
    "already_applied",
  );
  assert.equal(confirm(store, "restore", 3).diagram.document.tables.length, 2);
});

test("reapply rejects stale previews, missing parents, duplicate names and dependencies", (t) => {
  const store = fixture(t);
  const renamed = structuredClone(initial);
  renamed.tables[0].fields[0].name = "customer_id";
  save(store, renamed, "rename");
  const change = store
    .getRevision("test", 2)
    .changes.find((entry) => entry.property === "name");
  confirm(store, "restore", 1);
  const preview = store.preview({
    id: "test",
    action: "reapply",
    sourceVersion: 2,
    changeId: change.id,
  });
  save(store, { tables: [], references: [] }, "remove-table");
  assert.equal(
    store.confirm({
      id: "test",
      action: "reapply",
      sourceVersion: 2,
      changeId: change.id,
      baseVersion: preview.baseVersion,
      operationId: "stale",
      actor,
    }).status,
    "conflict",
  );
  assert.equal(
    store.preview({
      id: "test",
      action: "reapply",
      sourceVersion: 2,
      changeId: change.id,
    }).status,
    "conflict",
  );
  confirm(store, "restore", 1);
  const indexed = structuredClone(initial);
  indexed.tables[0].indices.push({
    id: 0,
    name: "customers_id",
    fields: ["id"],
  });
  save(store, indexed, "index");
  assert.equal(
    store.preview({
      id: "test",
      action: "reapply",
      sourceVersion: 2,
      changeId: change.id,
    }).status,
    "conflict",
  );
});

test("field ordering is persisted and history pagination has no gaps", (t) => {
  const store = fixture(t);
  const document = structuredClone(initial);
  document.tables[0].fields.push({ id: "name", name: "name", type: "TEXT" });
  save(store, document, "add");
  document.tables[0].fields.reverse();
  assert.equal(save(store, document, "order").status, "updated");
  assert.equal(store.get("test").document.tables[0].fields[0].id, "name");
  const first = store.history("test", { limit: 2 });
  assert.deepEqual(
    first.revisions.map((entry) => entry.version),
    [3, 2],
  );
  assert.deepEqual(
    store
      .history("test", { before: first.nextBefore })
      .revisions.map((entry) => entry.version),
    [1],
  );
});

test("reapply groups column renames with dependent index and unique names", (t) => {
  const store = fixture(t);
  const indexed = structuredClone(initial);
  indexed.tables[0].indices = [
    { id: 0, name: "customers_id_idx", fields: ["id"] },
  ];
  indexed.tables[0].uniqueConstraints = [
    { id: 0, name: "customers_id_unique", fields: ["id"] },
  ];
  save(store, indexed, "indexed");
  const renamed = structuredClone(indexed);
  renamed.tables[0].fields[0].name = "customer_id";
  renamed.tables[0].indices[0].fields = ["customer_id"];
  renamed.tables[0].uniqueConstraints[0].fields = ["customer_id"];
  save(store, renamed, "rename-indexed");
  const change = store
    .getRevision("test", 3)
    .changes.find(
      (entry) => entry.entityType === "field" && entry.property === "name",
    );
  assert.equal(change.companions.length, 2);
  confirm(store, "restore", 2);
  const result = confirm(store, "reapply", 3, change.id);
  assert.equal(result.diagram.document.tables[0].fields[0].name, "customer_id");
  assert.deepEqual(result.diagram.document.tables[0].indices[0].fields, [
    "customer_id",
  ]);
  assert.deepEqual(
    result.diagram.document.tables[0].uniqueConstraints[0].fields,
    ["customer_id"],
  );
});

test("recreated legacy indexes with different fields are conflicts", (t) => {
  const store = fixture(t);
  const indexed = structuredClone(initial);
  indexed.tables[0].indices = [{ id: 0, name: "legacy_idx", fields: ["id"] }];
  save(store, indexed, "add-legacy-index");
  const change = store
    .getRevision("test", 2)
    .changes.find((entry) => entry.entityType === "index");
  confirm(store, "restore", 1);
  const recreated = structuredClone(initial);
  recreated.tables[0].fields.push({ id: "code", name: "code", type: "TEXT" });
  recreated.tables[0].indices = [
    { id: 0, name: "legacy_idx", fields: ["code"] },
  ];
  save(store, recreated, "recreate-index");
  assert.equal(
    store.preview({
      id: "test",
      action: "reapply",
      sourceVersion: 2,
      changeId: change.id,
    }).status,
    "conflict",
  );
});
