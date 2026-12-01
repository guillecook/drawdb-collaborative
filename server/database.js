import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import Database from "better-sqlite3";
import { changeStatus, diffDiagrams, equal, reapplyChange } from "./history.js";

const DEFAULT_DATABASE_PATH = path.resolve("data/drawdb.sqlite");

export function openDatabase(
  databasePath = globalThis.process.env.DATABASE_PATH,
) {
  const configuredPath = databasePath || DEFAULT_DATABASE_PATH;
  const resolvedPath =
    configuredPath === ":memory:"
      ? configuredPath
      : path.resolve(configuredPath);
  if (resolvedPath !== ":memory:")
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  const db = new Database(resolvedPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS admin_users (
      email TEXT NOT NULL PRIMARY KEY COLLATE NOCASE
    );
    CREATE TABLE IF NOT EXISTS diagrams (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, document TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS applied_operations (
      diagram_id TEXT NOT NULL, operation_id TEXT NOT NULL, version INTEGER NOT NULL,
      created_at TEXT NOT NULL, PRIMARY KEY (diagram_id, operation_id),
      FOREIGN KEY (diagram_id) REFERENCES diagrams(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS diagram_revisions (
      diagram_id TEXT NOT NULL, version INTEGER NOT NULL, name TEXT NOT NULL,
      document TEXT NOT NULL, actor_id TEXT, actor_email TEXT, created_at TEXT NOT NULL,
      kind TEXT NOT NULL, source_version INTEGER, source_change_id TEXT,
      previous_version INTEGER, changes TEXT NOT NULL,
      PRIMARY KEY (diagram_id, version),
      FOREIGN KEY (diagram_id) REFERENCES diagrams(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS diagram_requests (
      diagram_id TEXT NOT NULL, operation_id TEXT NOT NULL, actor_id TEXT NOT NULL,
      fingerprint TEXT NOT NULL, version INTEGER NOT NULL,
      PRIMARY KEY (diagram_id, operation_id),
      FOREIGN KEY (diagram_id) REFERENCES diagrams(id) ON DELETE CASCADE
    );
    INSERT OR IGNORE INTO diagram_revisions
      (diagram_id, version, name, document, created_at, kind, changes)
      SELECT id, version, name, document, updated_at, 'initial', '[]' FROM diagrams;
  `);
  return db;
}

export function createDiagramStore(db) {
  const selectOne = db.prepare("SELECT * FROM diagrams WHERE id = ?");
  const parse = (row) =>
    row ? { ...row, document: JSON.parse(row.document) } : null;
  const revisionRow = (id, version) =>
    db
      .prepare(
        "SELECT * FROM diagram_revisions WHERE diagram_id = ? AND version = ?",
      )
      .get(id, version);
  const fingerprint = (input) =>
    crypto.createHash("sha256").update(JSON.stringify(input)).digest("hex");
  const getRequest = ({ id, operationId, actor, request }) => {
    if (!operationId) return null;
    const saved = db
      .prepare(
        "SELECT * FROM diagram_requests WHERE diagram_id = ? AND operation_id = ?",
      )
      .get(id, operationId);
    if (!saved) return null;
    if (
      saved.actor_id !== (actor?.id || "") ||
      saved.fingerprint !== fingerprint(request)
    ) {
      return {
        status: "conflict",
        message: "Operation ID already used for a different request",
        diagram: parse(selectOne.get(id)),
      };
    }
    return {
      status: "duplicate",
      appliedVersion: saved.version,
      diagram: parse(selectOne.get(id)),
    };
  };
  const remember = ({ id, operationId, actor, request }, version) => {
    if (operationId)
      db.prepare("INSERT INTO diagram_requests VALUES (?, ?, ?, ?, ?)").run(
        id,
        operationId,
        actor?.id || "",
        fingerprint(request),
        version,
      );
  };
  const insertRevision = ({
    id,
    name,
    document,
    version,
    actor,
    kind,
    sourceVersion,
    changeId,
    previousVersion,
    changes,
    now,
  }) => {
    db.prepare(
      `INSERT INTO diagram_revisions
      (diagram_id, version, name, document, actor_id, actor_email, created_at, kind, source_version, source_change_id, previous_version, changes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      version,
      name,
      JSON.stringify(document),
      actor?.id || null,
      actor?.email || null,
      now,
      kind,
      sourceVersion ?? null,
      changeId ?? null,
      previousVersion ?? null,
      JSON.stringify(changes),
    );
  };
  const write = (
    { id, name, document, actor, kind = "save", sourceVersion, changeId },
    current,
  ) => {
    const changes = diffDiagrams(current, { name, document });
    if (
      equal(current.document, document) &&
      current.name === name &&
      kind === "save"
    )
      return { status: "no_change", diagram: current };
    const version = current.version + 1;
    const now = new Date().toISOString();
    db.prepare(
      "UPDATE diagrams SET name = ?, document = ?, version = ?, updated_at = ? WHERE id = ?",
    ).run(name, JSON.stringify(document), version, now, id);
    insertRevision({
      id,
      name,
      document,
      version,
      actor,
      kind,
      sourceVersion,
      changeId,
      previousVersion: current.version,
      changes,
      now,
    });
    return { status: "updated", diagram: parse(selectOne.get(id)) };
  };
  const updateSnapshot = db.transaction((input) => {
    const { id, document, baseVersion, operationId, actor } = input;
    const current = parse(selectOne.get(id));
    if (!current) return { status: "not_found" };
    const name = input.name ?? current.name;
    const request = { name, document, baseVersion };
    const duplicate = getRequest({ ...input, request });
    if (duplicate) return duplicate;
    if (operationId && !actor) {
      const legacy = db
        .prepare(
          "SELECT version FROM applied_operations WHERE diagram_id = ? AND operation_id = ?",
        )
        .get(id, operationId);
      if (legacy) return { status: "duplicate", diagram: current };
    }
    if (current.version !== baseVersion)
      return { status: "conflict", diagram: current };
    const result = write({ id, name, document, actor }, current);
    remember({ ...input, request }, result.diagram.version);
    return result;
  });
  const getRevision = (id, version, current = parse(selectOne.get(id))) => {
    const row = revisionRow(id, version);
    if (!row || !current) return null;
    return {
      version: row.version,
      name: row.name,
      document: JSON.parse(row.document),
      actorEmail: row.actor_email,
      createdAt: row.created_at,
      kind: row.kind,
      sourceVersion: row.source_version,
      sourceChangeId: row.source_change_id,
      previousVersion: row.previous_version,
      changes: JSON.parse(row.changes).map((change) => ({
        ...change,
        status: changeStatus(current, change),
      })),
    };
  };
  const preview = ({ id, action, sourceVersion, changeId }) => {
    const current = parse(selectOne.get(id));
    const source = getRevision(id, sourceVersion, current);
    if (!current || !source)
      return { status: "not_found", message: "Version not found" };
    let result;
    if (action === "restore")
      result = {
        status: "ready",
        diagram: { name: source.name, document: source.document },
      };
    else
      result = reapplyChange(
        current,
        source.changes.find((change) => change.id === changeId),
      );
    return {
      ...result,
      action,
      sourceVersion,
      changeId,
      baseVersion: current.version,
      changes: result.diagram ? diffDiagrams(current, result.diagram) : [],
    };
  };
  const confirm = db.transaction((input) => {
    const current = parse(selectOne.get(input.id));
    if (!current) return { status: "not_found" };
    const request = {
      action: input.action,
      sourceVersion: input.sourceVersion,
      changeId: input.changeId ?? null,
      baseVersion: input.baseVersion,
    };
    const duplicate = getRequest({ ...input, request });
    if (duplicate) return duplicate;
    if (input.baseVersion !== current.version)
      return {
        status: "conflict",
        message: "The diagram changed. Review a new preview.",
        diagram: current,
      };
    const result = preview(input);
    if (result.status !== "ready") return result;
    const written = write(
      { ...input, ...result.diagram, kind: input.action },
      current,
    );
    remember({ ...input, request }, written.diagram.version);
    return written;
  });
  return {
    list() {
      return db
        .prepare(
          "SELECT id, name, version, created_at, updated_at FROM diagrams ORDER BY updated_at DESC",
        )
        .all();
    },
    get(id) {
      return parse(selectOne.get(id));
    },
    create: db.transaction(({ id, name, document, actor }) => {
      const now = new Date().toISOString();
      db.prepare("INSERT INTO diagrams VALUES (?, ?, ?, 1, ?, ?)").run(
        id,
        name,
        JSON.stringify(document),
        now,
        now,
      );
      insertRevision({
        id,
        name,
        document,
        version: 1,
        actor,
        kind: "initial",
        changes: diffDiagrams({ name: "", document: {} }, { name, document }),
        now,
      });
      return parse(selectOne.get(id));
    }),
    updateSnapshot,
    getRevision,
    preview,
    confirm,
    history(id, { before = Number.MAX_SAFE_INTEGER, limit = 30 } = {}) {
      const current = parse(selectOne.get(id));
      if (!current) return null;
      const rows = db
        .prepare(
          "SELECT version FROM diagram_revisions WHERE diagram_id = ? AND version < ? ORDER BY version DESC LIMIT ?",
        )
        .all(id, before, limit + 1);
      const revisions = rows.slice(0, limit).map((row) => {
        const revision = getRevision(id, row.version, current);
        delete revision.document;
        return revision;
      });
      return {
        revisions,
        nextBefore: rows.length > limit ? revisions.at(-1).version : null,
        currentVersion: current.version,
      };
    },
    delete(id) {
      return (
        db.prepare("DELETE FROM diagrams WHERE id = ?").run(id).changes > 0
      );
    },
  };
}
