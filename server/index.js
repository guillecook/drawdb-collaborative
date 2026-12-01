import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { createDiagramStore, openDatabase } from "./database.js";
import { DIAGRAM_ID_PATTERN, isPlainObject } from "./protocol.js";
import { createAccessAuthenticator } from "./auth.js";
import { attachCollaborationServer } from "./websocket.js";

/* global process */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MAX_DOCUMENT_BYTES = "2mb";

export function createApplication({
  databasePath,
  staticPath,
  authenticate = createAccessAuthenticator(),
} = {}) {
  const database = openDatabase(databasePath);
  const store = createDiagramStore(database);
  const findAdmin = database.prepare("SELECT 1 FROM admin_users WHERE email = ?");
  const isAdmin = (actor) => Boolean(findAdmin.get(actor.email));
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use("/api", async (req, res, next) => {
    try {
      req.actor = await authenticate(req);
      next();
    } catch {
      res.status(401).json({ error: "Authentication required" });
    }
  });
  app.use(express.json({ limit: MAX_DOCUMENT_BYTES }));
  app.get("/api/me", (req, res) =>
    res.set("Cache-Control", "no-store").json({
      id: req.actor.id,
      email: req.actor.email,
      isAdmin: isAdmin(req.actor),
    }),
  );

  const validId = (req, res, next) => {
    if (!DIAGRAM_ID_PATTERN.test(req.params.id || "")) {
      res.status(400).json({ error: "Invalid diagram ID" });
      return;
    }
    next();
  };
  const validPayload = (body) =>
    isPlainObject(body) &&
    typeof body.name === "string" &&
    body.name.trim().length > 0 &&
    body.name.length <= 200 &&
    isPlainObject(body.document);

  app.get("/api/diagrams", (_req, res) => res.json({ diagrams: store.list() }));
  app.post("/api/diagrams", (req, res, next) => {
    try {
      if (!validPayload(req.body)) {
        res
          .status(400)
          .json({ error: "A valid name and document are required" });
        return;
      }
      const requestedId = req.body.id;
      const id = requestedId ?? crypto.randomUUID();
      if (!DIAGRAM_ID_PATTERN.test(id)) {
        res.status(400).json({ error: "Invalid diagram ID" });
        return;
      }
      if (store.get(id)) {
        res.status(409).json({ error: "Diagram already exists" });
        return;
      }
      res
        .status(201)
        .json(
          store.create({
            id,
            name: req.body.name,
            document: req.body.document,
            actor: req.actor,
          }),
        );
    } catch (error) {
      next(error);
    }
  });
  app.get("/api/diagrams/:id", validId, (req, res) => {
    const diagram = store.get(req.params.id);
    if (!diagram) res.status(404).json({ error: "Diagram not found" });
    else res.json(diagram);
  });
  app.put("/api/diagrams/:id", validId, (req, res) => {
    if (
      !validPayload(req.body) ||
      !Number.isInteger(req.body.baseVersion) ||
      (req.body.operationId !== undefined &&
        !DIAGRAM_ID_PATTERN.test(req.body.operationId))
    ) {
      res.status(400).json({
        error: "A valid name, document, and baseVersion are required",
      });
      return;
    }
    const result = store.updateSnapshot({
      id: req.params.id,
      name: req.body.name,
      document: req.body.document,
      baseVersion: req.body.baseVersion,
      operationId: req.body.operationId,
      actor: req.actor,
    });
    if (result.status === "updated") websocket.publish(result.diagram);
    if (result.status === "not_found")
      res.status(404).json({ error: "Diagram not found" });
    else if (result.status === "conflict") {
      res
        .status(409)
        .json({ error: "Version conflict", diagram: result.diagram });
    } else res.json(result.diagram);
  });
  app.get("/api/diagrams/:id/history", validId, (req, res) => {
    const before =
      req.query.before === undefined
        ? Number.MAX_SAFE_INTEGER
        : Number(req.query.before);
    const limit = req.query.limit === undefined ? 30 : Number(req.query.limit);
    if (
      !Number.isSafeInteger(before) ||
      before < 1 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100
    ) {
      res.status(400).json({ error: "Invalid history pagination" });
      return;
    }
    const history = store.history(req.params.id, { before, limit });
    if (!history) res.status(404).json({ error: "Diagram not found" });
    else res.json(history);
  });
  app.get("/api/diagrams/:id/history/:version", validId, (req, res) => {
    const revision = store.getRevision(
      req.params.id,
      Number(req.params.version),
    );
    if (!revision) res.status(404).json({ error: "Version not found" });
    else res.json(revision);
  });
  const validAction = (body) =>
    isPlainObject(body) &&
    ["restore", "reapply"].includes(body.action) &&
    Number.isSafeInteger(body.sourceVersion) &&
    body.sourceVersion > 0 &&
    (body.action !== "reapply" || typeof body.changeId === "string");
  app.post("/api/diagrams/:id/history/preview", validId, (req, res) => {
    if (!validAction(req.body)) {
      res.status(400).json({ error: "Invalid history action" });
      return;
    }
    const result = store.preview({
      id: req.params.id,
      action: req.body.action,
      sourceVersion: req.body.sourceVersion,
      changeId: req.body.changeId,
    });
    if (result.status === "not_found")
      res.status(404).json({ error: result.message });
    else {
      delete result.diagram;
      res.json(result);
    }
  });
  app.post("/api/diagrams/:id/history/confirm", validId, (req, res) => {
    if (
      !validAction(req.body) ||
      !Number.isSafeInteger(req.body.baseVersion) ||
      !DIAGRAM_ID_PATTERN.test(req.body.operationId || "")
    ) {
      res.status(400).json({ error: "Invalid history confirmation" });
      return;
    }
    const result = store.confirm({
      id: req.params.id,
      action: req.body.action,
      sourceVersion: req.body.sourceVersion,
      changeId: req.body.changeId,
      baseVersion: req.body.baseVersion,
      operationId: req.body.operationId,
      actor: req.actor,
    });
    if (result.status === "not_found")
      res.status(404).json({ error: "Version not found" });
    else if (["conflict", "already_applied"].includes(result.status))
      res.status(409).json({ error: result.message || "Review a new preview" });
    else {
      if (result.status === "updated") websocket.publish(result.diagram);
      res.json({ diagram: result.diagram });
    }
  });
  app.delete("/api/diagrams/:id", validId, (req, res) => {
    if (!isAdmin(req.actor)) {
      res.status(403).json({ error: "Only administrators can delete diagrams" });
      return;
    }
    if (!store.delete(req.params.id))
      res.status(404).json({ error: "Diagram not found" });
    else {
      websocket.removeDiagram(req.params.id);
      res.status(204).end();
    }
  });

  const assets = staticPath || path.resolve(__dirname, "../dist");
  if (fs.existsSync(assets)) {
    app.get("/", (_req, res) => res.redirect("/editor"));
    app.use(express.static(assets));
    app.get("*splat", (_req, res) =>
      res.sendFile(path.join(assets, "index.html")),
    );
  }
  app.use((error, _req, res, next) => {
    void next;
    console.error("Request failed:", error.message);
    if (error?.type === "entity.too.large") {
      res.status(413).json({ error: "Request body is too large" });
    } else {
      res.status(500).json({ error: "Internal server error" });
    }
  });

  const server = http.createServer(app);
  const websocket = attachCollaborationServer(server, store, authenticate);
  return { app, server, websocket, database, store };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number.parseInt(process.env.PORT || "3000", 10);
  const { server } = createApplication();
  server.listen(port, "0.0.0.0", () => {
    console.log(`drawDB listening on http://0.0.0.0:${port}`);
  });
}
