/**
 * Hello-World-Plugin für AnimalChat, ChatGPT und Claude: ein MCP-Server mit eigenem kleinen
 * Anmeldedienst (OAuth). Start: `npm install && npm start`. Ihre Fachlogik gehört nach tools.mjs.
 *
 * Was dieser Server kann (MCP-Fassung 2026-07-28, ältere Clients werden mitbedient):
 *   - MCP über Streamable HTTP unter /mcp, ohne Zustand zwischen zwei Anfragen.
 *   - Protected Resource Metadata (RFC 9728) und Metadaten des Anmeldedienstes (RFC 8414).
 *   - Anmeldung mit Authorization Code und PKCE (S256), `iss` in der Antwort (RFC 9207),
 *     rotierende Refresh-Token, Widerruf.
 *   - Client-Ausweis auf drei Wegen: Client-Metadaten-Dokument (bevorzugt, so machen es ChatGPT,
 *     Claude und AnimalChat), fest angelegter Client (PRE_REGISTERED_CLIENTS) und
 *     Selbstregistrierung (DCR, für ältere Clients).
 *
 * Was Sie vor dem Echtbetrieb ersetzen müssen, steht in der README unter „Vor dem Echtbetrieb“:
 * vor allem die Demo-Anmeldung (jeder kann sich als Demo-Konto anmelden) und den Speicher im
 * Arbeitsspeicher (nach einem Neustart sind alle Verbindungen weg).
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { isIP } from "node:net";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { registerTools } from "./tools.mjs";

// ── Einstellungen ───────────────────────────────────────────────────────────────────────────────

const PORT = Number(process.env.PORT ?? 4020);
/** Öffentliche Adresse des Servers ohne Pfad, z. B. https://plugin.example.com. */
const PUBLIC_URL = new URL(process.env.PUBLIC_URL ?? `http://localhost:${PORT}`).origin;
const ISSUER = `${PUBLIC_URL}/`;
const RESOURCE = `${PUBLIC_URL}/mcp`;
const SCOPES = ["plugin:use"];
const SERVER_NAME = process.env.SERVER_NAME ?? "Hello World Plugin";
/** Nur für die Entwicklung auf dem eigenen Rechner: erlaubt http://localhost als Client-Adresse. */
const LOCAL_DEVELOPMENT = new URL(PUBLIC_URL).hostname === "localhost" || process.env.ALLOW_LOCALHOST === "1";
const ACCESS_TOKEN_TTL_SECONDS = 60 * 60;
const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;

/**
 * Fest angelegte Clients, z. B. wenn ein Anbieter wie AnimalChat Sie um eine Client-Kennung bittet.
 * Als JSON in PRE_REGISTERED_CLIENTS:
 * [{"client_id":"animalchat","client_secret":"…","redirect_uris":["https://…"],"client_name":"AnimalChat"}]
 * Ohne `client_secret` ist es ein öffentlicher Client (nur PKCE).
 */
const PRE_REGISTERED_CLIENTS = JSON.parse(process.env.PRE_REGISTERED_CLIENTS ?? "[]");
/** Selbstregistrierung anbieten (DCR). In MCP 2026-07-28 veraltet, aber für ältere Clients nützlich. */
const ALLOW_DYNAMIC_REGISTRATION = process.env.ALLOW_DYNAMIC_REGISTRATION !== "0";

// ── Speicher (im Arbeitsspeicher; für den Echtbetrieb durch eine Datenbank ersetzen) ────────────

const clients = new Map(PRE_REGISTERED_CLIENTS.map((c) => [c.client_id, { ...c, source: "preregistered" }]));
const pendingConsents = new Map(); // Kennung der Zustimmungsseite → Anfrage
const authCodes = new Map(); // Code → { clientId, redirectUri, codeChallenge, scopes, accountId, resource, expiresAt }
const accessTokens = new Map(); // Token → { clientId, scopes, accountId, resource, expiresAt }
const refreshTokens = new Map(); // Token → { clientId, scopes, accountId, resource, expiresAt }
const metadataDocuments = new Map(); // Adresse → { client, fetchedAt }

const now = () => Math.floor(Date.now() / 1000);
const token = () => randomBytes(32).toString("base64url");

// ── Hilfen für HTTP ─────────────────────────────────────────────────────────────────────────────

function sendJson(res, status, body, headers = {}) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...headers });
  res.end(JSON.stringify(body));
}

function sendHtml(res, status, html) {
  res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(html);
}

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

async function readBody(req, limit = 64 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error("body too large"), { status: 413 });
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  const type = (req.headers["content-type"] ?? "").split(";")[0].trim();
  if (type === "application/json") return text ? JSON.parse(text) : {};
  return Object.fromEntries(new URLSearchParams(text));
}

/** Rücksprung zum Client mit Ergebnis und dem Aussteller als `iss` (RFC 9207). */
function redirectToClient(res, redirectUri, params) {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, v);
  url.searchParams.set("iss", ISSUER);
  res.writeHead(302, { location: url.toString(), "cache-control": "no-store" });
  res.end();
}

// ── Clients finden ──────────────────────────────────────────────────────────────────────────────

/** Ist die Adresse als Herkunft eines Client-Dokuments erlaubt? Nur https, keine privaten Adressen. */
function isAllowedDocumentUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const local = host === "localhost" || host === "127.0.0.1" || host === "::1";
  if (url.protocol !== "https:" && !(LOCAL_DEVELOPMENT && local && url.protocol === "http:")) return null;
  if (url.username || url.password || url.hash || url.pathname === "/") return null;
  if (!LOCAL_DEVELOPMENT && (local || host.endsWith(".local") || (isIP(host) && isPrivateIp(host)))) return null;
  return url;
}

function isPrivateIp(ip) {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const lower = ip.toLowerCase();
  return lower === "::1" || lower === "::" || lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe80") || lower.startsWith("::ffff:");
}

/**
 * Client ID Metadata Document: Die `client_id` ist eine Adresse, unter der der Client seine Angaben
 * veröffentlicht (z. B. https://chatgpt.com/oauth/client.json). Wir laden es, prüfen, dass es sich
 * selbst nennt, und merken es uns eine Stunde.
 */
async function loadClientMetadataDocument(clientId) {
  const cached = metadataDocuments.get(clientId);
  if (cached && Date.now() - cached.fetchedAt < 60 * 60 * 1000) return cached.client;
  const url = isAllowedDocumentUrl(clientId);
  if (!url) return null;
  try {
    const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(5000), headers: { accept: "application/json" } });
    if (!response.ok) return null;
    const text = await response.text();
    if (text.length > 16 * 1024) return null;
    const doc = JSON.parse(text);
    if (doc.client_id !== clientId) return null;
    if (!Array.isArray(doc.redirect_uris) || doc.redirect_uris.length === 0) return null;
    if (!doc.redirect_uris.every((u) => typeof u === "string")) return null;
    // Wir kennen für Dokument-Clients nur die Anmeldung ohne Geheimnis (PKCE). ChatGPT nennt als
    // bevorzugte Art `private_key_jwt`, führt `none` aber als unterstützt auf; das reicht.
    const method = doc.token_endpoint_auth_method ?? "none";
    const supportsNone =
      method === "none" || (Array.isArray(doc.token_endpoint_auth_methods_supported) && doc.token_endpoint_auth_methods_supported.includes("none"));
    if (!supportsNone) return null;
    const client = { client_id: clientId, client_name: doc.client_name ?? url.host, redirect_uris: doc.redirect_uris, source: "metadata-document" };
    metadataDocuments.set(clientId, { client, fetchedAt: Date.now() });
    return client;
  } catch {
    return null;
  }
}

async function findClient(clientId) {
  if (!clientId) return null;
  if (clients.has(clientId)) return clients.get(clientId);
  if (clientId.startsWith("https://") || (LOCAL_DEVELOPMENT && clientId.startsWith("http://"))) {
    return loadClientMetadataDocument(clientId);
  }
  return null;
}

/**
 * Zugangsdaten am Token-Endpunkt: entweder im Formular (`client_id`, `client_secret`) oder als
 * HTTP-Basic-Kopfzeile (client_secret_basic, RFC 6749 Abschnitt 2.3.1). Bei Basic steht die
 * Client-Kennung nur in der Kopfzeile.
 */
function clientCredentials(req, body) {
  const header = req.headers.authorization ?? "";
  if (header.toLowerCase().startsWith("basic ")) {
    const decoded = Buffer.from(header.slice(6), "base64").toString();
    const colon = decoded.indexOf(":");
    if (colon > 0) {
      return { id: decodeURIComponent(decoded.slice(0, colon)), secret: decodeURIComponent(decoded.slice(colon + 1)), basic: true };
    }
  }
  return { id: body.client_id, secret: body.client_secret, basic: false };
}

/** Client-Anmeldung am Token-Endpunkt: Geheimnis prüfen, wenn der Client eines hat. */
function authenticateClient(client, credentials) {
  if (!client.client_secret) return !credentials.basic;
  const secret = credentials.secret;
  if (!secret) return false;
  const a = Buffer.from(String(secret));
  const b = Buffer.from(client.client_secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

// ── Anmeldedienst ───────────────────────────────────────────────────────────────────────────────

function authorizationServerMetadata() {
  return {
    issuer: ISSUER,
    authorization_endpoint: `${PUBLIC_URL}/authorize`,
    token_endpoint: `${PUBLIC_URL}/token`,
    revocation_endpoint: `${PUBLIC_URL}/revoke`,
    ...(ALLOW_DYNAMIC_REGISTRATION ? { registration_endpoint: `${PUBLIC_URL}/register` } : {}),
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    scopes_supported: SCOPES,
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  };
}

function protectedResourceMetadata() {
  return {
    resource: RESOURCE,
    authorization_servers: [ISSUER],
    scopes_supported: SCOPES,
    bearer_methods_supported: ["header"],
    resource_name: SERVER_NAME,
  };
}

async function handleAuthorize(req, res, url) {
  const p = Object.fromEntries(url.searchParams);
  const client = await findClient(p.client_id);
  // Ohne bekannten Client oder mit fremder Redirect-Adresse nie weiterleiten, sondern hier abbrechen.
  if (!client) return sendJson(res, 400, { error: "invalid_client", error_description: "Unknown client_id" });
  if (!p.redirect_uri || !client.redirect_uris.includes(p.redirect_uri)) {
    return sendJson(res, 400, { error: "invalid_request", error_description: "redirect_uri is not registered for this client" });
  }
  if (p.response_type !== "code") return redirectToClient(res, p.redirect_uri, { error: "unsupported_response_type", state: p.state });
  if (!p.code_challenge || p.code_challenge_method !== "S256") {
    return redirectToClient(res, p.redirect_uri, { error: "invalid_request", error_description: "PKCE with S256 is required", state: p.state });
  }
  if (p.resource && p.resource !== RESOURCE) return redirectToClient(res, p.redirect_uri, { error: "invalid_target", state: p.state });

  const consentId = token();
  pendingConsents.set(consentId, {
    clientId: client.client_id,
    clientName: client.client_name ?? client.client_id,
    redirectUri: p.redirect_uri,
    codeChallenge: p.code_challenge,
    state: p.state,
    scopes: SCOPES,
    resource: RESOURCE,
    expiresAt: now() + 600,
  });
  const clientName = escapeHtml(client.client_name ?? client.client_id);
  const serviceName = escapeHtml(SERVER_NAME);
  sendHtml(
    res,
    200,
    `<!doctype html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${serviceName} verbinden</title>
<style>
  body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f3f4f8;font:16px/1.5 system-ui,-apple-system,sans-serif;color:#151a2d}
  main{width:min(26rem,calc(100% - 2rem));background:#fff;border-radius:16px;padding:2rem;box-shadow:0 10px 40px rgba(21,26,45,.12)}
  .brand{font-weight:700;font-size:.95rem;color:#5a6178;margin:0 0 1.25rem}
  h1{font-size:1.35rem;line-height:1.25;margin:0 0 .75rem}
  ul{padding-left:1.2rem;margin:.5rem 0 1.25rem}
  label{display:block;font-size:.9rem;color:#5a6178;margin-bottom:1.25rem}
  input{display:block;width:100%;box-sizing:border-box;margin-top:.3rem;padding:.6rem .75rem;font:inherit;border:1px solid #d5d8e3;border-radius:10px}
  .actions{display:flex;gap:.75rem}
  button{flex:1;padding:.75rem;font:inherit;font-weight:600;border-radius:10px;border:1px solid #d5d8e3;background:#fff;cursor:pointer}
  button[value=allow]{background:#151a2d;color:#fff;border-color:#151a2d}
</style>
<main>
<p class="brand">${serviceName}</p>
<h1>${clientName} mit ${serviceName} verbinden?</h1>
<p>${clientName} darf dann in Ihrem Namen:</p>
<ul><li>Fachfragen an ${serviceName} stellen</li><li>Ihr Guthaben abfragen</li></ul>
<form method="post" action="/authorize/decision">
<input type="hidden" name="consent" value="${consentId}">
<!-- Demo-Anmeldung: Hier bauen Sie Ihre echte Anmeldung ein (Login-Seite, Sitzung, Konto wählen). -->
<label>Konto<input name="account" value="demo"></label>
<div class="actions"><button name="decision" value="deny">Ablehnen</button><button name="decision" value="allow">Erlauben</button></div>
</form></main></html>`
  );
}

async function handleDecision(req, res) {
  const body = await readBody(req);
  const pending = pendingConsents.get(body.consent);
  pendingConsents.delete(body.consent);
  if (!pending || pending.expiresAt < now()) return sendHtml(res, 400, "<p>Die Anfrage ist abgelaufen. Bitte starten Sie die Verbindung neu.</p>");
  if (body.decision !== "allow") return redirectToClient(res, pending.redirectUri, { error: "access_denied", state: pending.state });
  const code = token();
  authCodes.set(code, {
    clientId: pending.clientId,
    redirectUri: pending.redirectUri,
    codeChallenge: pending.codeChallenge,
    scopes: pending.scopes,
    resource: pending.resource,
    accountId: String(body.account || "demo").slice(0, 100),
    expiresAt: now() + 300,
  });
  redirectToClient(res, pending.redirectUri, { code, state: pending.state });
}

function issueTokens({ clientId, scopes, accountId, resource }) {
  const access = token();
  const refresh = token();
  accessTokens.set(access, { clientId, scopes, accountId, resource, expiresAt: now() + ACCESS_TOKEN_TTL_SECONDS });
  refreshTokens.set(refresh, { clientId, scopes, accountId, resource, expiresAt: now() + REFRESH_TOKEN_TTL_SECONDS });
  return { access_token: access, token_type: "Bearer", expires_in: ACCESS_TOKEN_TTL_SECONDS, refresh_token: refresh, scope: scopes.join(" ") };
}

async function handleToken(req, res) {
  const body = await readBody(req);
  const credentials = clientCredentials(req, body);
  if (body.client_id && credentials.id !== body.client_id) return sendJson(res, 401, { error: "invalid_client" });
  const client = await findClient(credentials.id);
  if (!client || !authenticateClient(client, credentials)) return sendJson(res, 401, { error: "invalid_client" });
  if (body.resource && body.resource !== RESOURCE) return sendJson(res, 400, { error: "invalid_target" });

  if (body.grant_type === "authorization_code") {
    const record = authCodes.get(body.code);
    authCodes.delete(body.code); // Ein Code gilt genau einmal.
    if (!record || record.expiresAt < now() || record.clientId !== client.client_id || record.redirectUri !== body.redirect_uri) {
      return sendJson(res, 400, { error: "invalid_grant" });
    }
    const challenge = createHash("sha256").update(String(body.code_verifier ?? "")).digest("base64url");
    if (challenge !== record.codeChallenge) return sendJson(res, 400, { error: "invalid_grant", error_description: "PKCE verification failed" });
    return sendJson(res, 200, issueTokens(record));
  }

  if (body.grant_type === "refresh_token") {
    const record = refreshTokens.get(body.refresh_token);
    refreshTokens.delete(body.refresh_token); // Rotation: das alte Refresh-Token ist danach ungültig.
    if (!record || record.expiresAt < now() || record.clientId !== client.client_id) return sendJson(res, 400, { error: "invalid_grant" });
    return sendJson(res, 200, issueTokens(record));
  }

  sendJson(res, 400, { error: "unsupported_grant_type" });
}

async function handleRegister(req, res) {
  const body = await readBody(req);
  const redirectUris = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter((u) => typeof u === "string") : [];
  const valid = redirectUris.length > 0 && redirectUris.every((u) => {
    try {
      const url = new URL(u);
      return url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname));
    } catch {
      return false;
    }
  });
  if (!valid) return sendJson(res, 400, { error: "invalid_redirect_uri" });
  const client = { client_id: `dcr-${token()}`, client_name: String(body.client_name ?? "Client").slice(0, 100), redirect_uris: redirectUris, source: "dcr" };
  clients.set(client.client_id, client);
  sendJson(res, 201, {
    client_id: client.client_id,
    client_name: client.client_name,
    redirect_uris: client.redirect_uris,
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    client_id_issued_at: now(),
  });
}

async function handleRevoke(req, res) {
  const body = await readBody(req);
  accessTokens.delete(body.token);
  refreshTokens.delete(body.token);
  res.writeHead(200);
  res.end();
}

// ── MCP ─────────────────────────────────────────────────────────────────────────────────────────

/** Bearer-Token prüfen. Ohne gültiges Token: 401 mit dem Hinweis, wo sich der Client anmeldet. */
function authenticate(req, res) {
  const header = req.headers.authorization ?? "";
  const value = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : null;
  const record = value ? accessTokens.get(value) : null;
  if (!record || record.expiresAt < now() || record.resource !== RESOURCE) {
    res.writeHead(401, {
      "content-type": "application/json",
      "www-authenticate": `Bearer ${value ? 'error="invalid_token", ' : ""}resource_metadata="${PUBLIC_URL}/.well-known/oauth-protected-resource/mcp", scope="${SCOPES.join(" ")}"`,
    });
    res.end(JSON.stringify({ error: "invalid_token" }));
    return null;
  }
  return {
    token: value,
    clientId: record.clientId,
    scopes: record.scopes,
    expiresAt: record.expiresAt,
    resource: new URL(record.resource),
    extra: { accountId: record.accountId },
  };
}

/**
 * Für jede Anfrage eine frische Serverinstanz, mit den Werkzeugen für das angemeldete Konto.
 * `legacy: "stateless"` bedient zusätzlich Clients der älteren Fassungen (2025-06-18, 2025-11-25).
 */
const mcpHandler = createMcpHandler(
  (ctx) => {
    const server = new McpServer(
      { name: SERVER_NAME, version: "1.0.0" },
      { instructions: "Stellen Sie Fachfragen mit ask_question; das Guthaben zeigt get_balance." }
    );
    registerTools(server, { accountId: ctx.authInfo?.extra?.accountId ?? "anonymous" });
    return server;
  },
  { legacy: "stateless" }
);
const handleMcp = toNodeHandler(mcpHandler);

// ── Routen ──────────────────────────────────────────────────────────────────────────────────────

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", PUBLIC_URL);
  try {
    if (req.method === "GET" && (url.pathname === "/.well-known/oauth-protected-resource/mcp" || url.pathname === "/.well-known/oauth-protected-resource")) {
      return sendJson(res, 200, protectedResourceMetadata(), { "access-control-allow-origin": "*" });
    }
    if (req.method === "GET" && url.pathname === "/.well-known/oauth-authorization-server") {
      return sendJson(res, 200, authorizationServerMetadata(), { "access-control-allow-origin": "*" });
    }
    if (req.method === "GET" && url.pathname === "/authorize") return await handleAuthorize(req, res, url);
    if (req.method === "POST" && url.pathname === "/authorize/decision") return await handleDecision(req, res);
    if (req.method === "POST" && url.pathname === "/token") return await handleToken(req, res);
    if (req.method === "POST" && url.pathname === "/revoke") return await handleRevoke(req, res);
    if (req.method === "POST" && url.pathname === "/register" && ALLOW_DYNAMIC_REGISTRATION) return await handleRegister(req, res);
    if (url.pathname === "/mcp") {
      if (req.method !== "POST") return sendJson(res, 405, { error: "Use POST for MCP requests." }, { allow: "POST" });
      const auth = authenticate(req, res);
      if (!auth) return;
      req.auth = auth;
      return await handleMcp(req, res);
    }
    if (req.method === "GET" && url.pathname === "/") {
      return sendJson(res, 200, { name: SERVER_NAME, mcp: RESOURCE, status: "ok" });
    }
    sendJson(res, 404, { error: "not_found" });
  } catch (err) {
    if (!res.headersSent) sendJson(res, err.status ?? 500, { error: err.status === 413 ? "request_too_large" : "server_error" });
    if (!err.status) console.error(err);
  }
});

server.listen(PORT, () => {
  console.log(`${SERVER_NAME} läuft. MCP-Adresse: ${RESOURCE}`);
  if (LOCAL_DEVELOPMENT) console.log("Entwicklungsmodus: http://localhost ist als Client-Adresse erlaubt.");
});

export { server };
