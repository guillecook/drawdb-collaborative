import assert from "node:assert/strict";
import test from "node:test";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { WebSocket } from "ws";
import { createAccessAuthenticator } from "./auth.js";
import { createApplication } from "./index.js";

const issuer = "https://test.cloudflareaccess.com";
const audience = "drawdb-test";
const origin = "http://localhost:3000";

async function setup(t) {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk = await exportJWK(publicKey);
  const authenticate = createAccessAuthenticator({
    issuer,
    audience,
    origin,
    environment: "production",
    keySet: createLocalJWKSet({
      keys: [{ ...jwk, kid: "test", alg: "RS256" }],
    }),
  });
  const token = async (email, claims = {}) =>
    new SignJWT({ email, ...claims })
      .setProtectedHeader({ alg: "RS256", kid: "test" })
      .setSubject(email)
      .setIssuer(issuer)
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
  const application = createApplication({
    databasePath: ":memory:",
    authenticate,
  });
  await new Promise((resolve) =>
    application.server.listen(0, "127.0.0.1", resolve),
  );
  const url = `http://127.0.0.1:${application.server.address().port}`;
  t.after(async () => {
    for (const client of application.websocket.clients) client.terminate();
    application.websocket.close();
    await new Promise((resolve) => application.server.close(resolve));
    application.database.close();
  });
  return { application, url, token, authenticate, privateKey };
}

function next(socket, predicate) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off("message", listener);
      reject(new Error("Timed out"));
    }, 2000);
    function listener(raw) {
      const message = JSON.parse(raw.toString());
      if (!predicate(message)) return;
      clearTimeout(timeout);
      socket.off("message", listener);
      resolve(message);
    }
    socket.on("message", listener);
  });
}

async function open(url, token, diagramId = "diagram") {
  const socket = new WebSocket(
    `${url.replace("http", "ws")}/ws/diagrams/${diagramId}`,
    { headers: { "cf-access-jwt-assertion": token, Origin: origin } },
  );
  await new Promise((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
  const joined = next(socket, (message) => message.type === "joined");
  socket.send(
    JSON.stringify({
      type: "join",
      diagramId,
      lastVersion: 1,
      participant: { clientId: "spoofed", displayName: "Fake", color: "red" },
    }),
  );
  return { socket, identity: (await joined).participant };
}

test("production identity rejects invalid claims and missing credentials on HTTP and WebSocket", async (t) => {
  const { url, token, authenticate, privateKey } = await setup(t);
  assert.equal((await fetch(`${url}/api/diagrams`)).status, 401);
  const signed = await token("alice@example.com");
  assert.equal(
    (
      await fetch(`${url}/api/me`, {
        headers: { "cf-access-jwt-assertion": signed },
      })
    ).status,
    200,
  );
  for (const [claim, value] of [
    ["aud", "wrong"],
    ["iss", "https://other.example"],
    ["exp", 1],
  ]) {
    const invalid = await new SignJWT({
      email: "alice@example.com",
      sub: "alice",
      iss: issuer,
      aud: audience,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 60,
      [claim]: value,
    })
      .setProtectedHeader({ alg: "RS256", kid: "test" })
      .sign(privateKey);
    await assert.rejects(() =>
      authenticate({ headers: { "cf-access-jwt-assertion": invalid } }),
    );
  }
  await assert.rejects(() =>
    authenticate(
      {
        headers: {
          "cf-access-jwt-assertion": signed,
          origin: "https://other.example",
        },
      },
      { websocket: true },
    ),
  );
  const unauthorized = new WebSocket(
    `${url.replace("http", "ws")}/ws/diagrams/diagram`,
  );
  await assert.rejects(
    new Promise((resolve, reject) => {
      unauthorized.once("open", resolve);
      unauthorized.once("error", reject);
    }),
  );
  assert.throws(() =>
    createAccessAuthenticator({
      environment: "production",
      developmentEmail: "dev@example.com",
      issuer: "",
      audience: "",
      origin: "",
    }),
  );
});

test("verified presence separates connections and binds cursors and edits to the signed account", async (t) => {
  const { url, token, application } = await setup(t);
  application.store.create({
    id: "diagram",
    name: "Diagram",
    document: { tables: [] },
  });
  const aliceToken = await token("alice@example.com");
  const first = await open(url, aliceToken);
  const second = await open(url, aliceToken);
  const presence = next(
    first.socket,
    (message) =>
      message.type === "presence" && message.participants.length === 3,
  );
  const third = await open(url, await token("bob@example.com"));
  const people = (await presence).participants;
  assert.equal(
    new Set(people.map((participant) => participant.userId)).size,
    2,
  );
  assert.notEqual(first.identity.clientId, second.identity.clientId);
  assert.equal(first.identity.email, "alice@example.com");
  const cursor = next(third.socket, (message) => message.type === "cursor");
  first.socket.send(
    JSON.stringify({
      type: "cursor",
      diagramId: "diagram",
      clientId: "spoofed",
      x: 10,
      y: 20,
    }),
  );
  assert.equal((await cursor).clientId, first.identity.clientId);
  const applied = next(
    second.socket,
    (message) => message.type === "snapshot" && message.version === 2,
  );
  const saved = await fetch(`${url}/api/diagrams/diagram`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      "cf-access-jwt-assertion": aliceToken,
    },
    body: JSON.stringify({
      name: "Renamed",
      document: { tables: [] },
      baseVersion: 1,
      operationId: "http-save",
      actor: { email: "spoofed@example.com" },
    }),
  });
  assert.equal(saved.status, 200);
  await applied;
  assert.equal(
    application.store.getRevision("diagram", 2).actorEmail,
    "alice@example.com",
  );
  const left = next(
    first.socket,
    (message) =>
      message.type === "presence" && message.participants.length === 2,
  );
  second.socket.close();
  assert.equal(
    (await left).participants.filter(
      (participant) => participant.email === "alice@example.com",
    ).length,
    1,
  );
});

test("only verified administrators can delete diagrams", async (t) => {
  const { url, token, application } = await setup(t);
  application.database
    .prepare("INSERT INTO admin_users (email) VALUES (?)")
    .run("admin@example.com");
  application.store.create({
    id: "diagram",
    name: "Diagram",
    document: { tables: [] },
    actor: { id: "editor@example.com", email: "editor@example.com" },
  });

  const endpoint = `${url}/api/diagrams/diagram`;
  const [adminToken, editorToken] = await Promise.all([
    token("Admin@example.com"),
    token("editor@example.com"),
  ]);
  const adminHeaders = { "cf-access-jwt-assertion": adminToken };
  const editorHeaders = { "cf-access-jwt-assertion": editorToken };

  const admin = await fetch(`${url}/api/me`, { headers: adminHeaders });
  const editor = await fetch(`${url}/api/me`, { headers: editorHeaders });
  assert.equal((await admin.json()).isAdmin, true);
  assert.equal((await editor.json()).isAdmin, false);
  assert.equal((await fetch(endpoint, { method: "DELETE" })).status, 401);
  assert.equal(
    (await fetch(endpoint, { method: "DELETE", headers: editorHeaders })).status,
    403,
  );
  assert.equal((await fetch(endpoint, { headers: editorHeaders })).status, 200);
  assert.equal(
    (await fetch(endpoint, { method: "DELETE", headers: adminHeaders })).status,
    204,
  );
  assert.equal((await fetch(endpoint, { headers: editorHeaders })).status, 404);
});
