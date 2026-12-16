/**
 * Selbsttest: startet den Server, spielt die Anmeldung durch wie ChatGPT, Claude oder AnimalChat
 * und ruft die Werkzeuge mit dem offiziellen MCP-Client in der neuen und in der älteren
 * Protokollfassung auf. Aufruf: `npm test`. Braucht kein Netz.
 */
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const PORT = 4300 + Math.floor(Math.random() * 500);
const BASE = `http://localhost:${PORT}`;
let failures = 0;
const check = (name, cond, detail = "") => {
  console.log(`${cond ? "ok  " : "FEHL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!cond) failures++;
};

// Ein Client, der sich wie ChatGPT über ein Client-Metadaten-Dokument ausweist.
const docServer = createServer((req, res) => {
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ client_id: CLIENT_ID, client_name: "Test-Client", redirect_uris: [REDIRECT_URI], token_endpoint_auth_method: "none" }));
});
await new Promise((r) => docServer.listen(0, "127.0.0.1", r));
const CLIENT_ID = `http://localhost:${docServer.address().port}/client.json`;
const REDIRECT_URI = "https://client.example/callback";

// Zusätzlich ein fest angelegter Client mit Geheimnis, wie ihn ein Partner bekommt (client_secret_basic).
const PARTNER = { client_id: "partner", client_secret: "partner-secret", redirect_uris: ["https://client.example/callback"], client_name: "Partner" };
const child = spawn(process.execPath, ["server.mjs"], { env: { ...process.env, PORT: String(PORT), PRE_REGISTERED_CLIENTS: JSON.stringify([PARTNER]) }, stdio: ["ignore", "pipe", "inherit"] });
await new Promise((resolve, reject) => {
  child.stdout.on("data", (d) => String(d).includes("läuft") && resolve());
  child.on("exit", (code) => reject(new Error(`Server beendet (${code})`)));
});

try {
  // 1) Metadaten
  const as = await (await fetch(`${BASE}/.well-known/oauth-authorization-server`)).json();
  const pr = await (await fetch(`${BASE}/.well-known/oauth-protected-resource/mcp`)).json();
  check("Metadaten: Client-Dokumente, PKCE, iss", as.client_id_metadata_document_supported && as.code_challenge_methods_supported.includes("S256") && as.authorization_response_iss_parameter_supported);
  check("Metadaten der Ressource zeigen auf den Anmeldedienst", pr.resource === `${BASE}/mcp` && pr.authorization_servers[0] === as.issuer);

  // 2) Ohne Token: 401 mit Hinweis auf die Metadaten
  const anon = await fetch(`${BASE}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  check("/mcp ohne Token → 401 mit resource_metadata", anon.status === 401 && (anon.headers.get("www-authenticate") ?? "").includes("resource_metadata="));

  // 3) Anmeldung
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const authorize = new URL(`${BASE}/authorize`);
  Object.entries({ response_type: "code", client_id: CLIENT_ID, redirect_uri: REDIRECT_URI, code_challenge: challenge, code_challenge_method: "S256", state: "s1", resource: `${BASE}/mcp` }).forEach(([k, v]) => authorize.searchParams.set(k, v));
  const page = await (await fetch(authorize)).text();
  const consent = page.match(/name="consent" value="([^"]+)"/)?.[1];
  check("Zustimmungsseite erscheint", !!consent);
  const decision = await fetch(`${BASE}/authorize/decision`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ consent, decision: "allow", account: "praxis-1" }) });
  const back = new URL(decision.headers.get("location"));
  check("Rücksprung mit code, state und iss", back.origin + back.pathname === REDIRECT_URI && back.searchParams.get("state") === "s1" && back.searchParams.get("iss") === as.issuer);
  const tokenResponse = await fetch(`${BASE}/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", code: back.searchParams.get("code"), code_verifier: verifier, client_id: CLIENT_ID, redirect_uri: REDIRECT_URI, resource: `${BASE}/mcp` }) });
  const tokens = await tokenResponse.json();
  check("Token mit PKCE", tokenResponse.status === 200 && !!tokens.access_token && !!tokens.refresh_token);
  const reuse = await fetch(`${BASE}/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", code: back.searchParams.get("code"), code_verifier: verifier, client_id: CLIENT_ID, redirect_uri: REDIRECT_URI }) });
  check("Ein Code gilt nur einmal", reuse.status === 400);

  // 4) Werkzeuge mit dem offiziellen Client, neue und ältere Fassung
  for (const mode of ["auto", "legacy"]) {
    const client = new Client({ name: "selbsttest", version: "1.0.0" }, { versionNegotiation: { mode } });
    const transport = new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } });
    await client.connect(transport);
    const version = client.getNegotiatedProtocolVersion();
    const { tools } = await client.listTools();
    check(`${mode}: verbunden (Fassung ${version}), Werkzeuge`, tools.map((t) => t.name).sort().join(",") === "ask_question,get_balance");
    const before = (await client.callTool({ name: "get_balance", arguments: {} })).structuredContent.balance;
    const asked = await client.callTool({ name: "ask_question", arguments: { question: "Wie geht es?", language: "de", request_id: `r-${mode}` } });
    check(`${mode}: ask_question antwortet und bucht 1 Credit ab`, !asked.isError && asked.structuredContent.balance_after === before - 1, asked.structuredContent?.answer?.slice(0, 50));
    const again = await client.callTool({ name: "ask_question", arguments: { question: "Wie geht es?", language: "de", request_id: `r-${mode}` } });
    const after = (await client.callTool({ name: "get_balance", arguments: {} })).structuredContent.balance;
    check(`${mode}: gleiche request_id kostet nichts zusätzlich`, !again.isError && after === before - 1);
    await client.close();
  }
  if (failures === 0) {
    const negotiated = new Client({ name: "selbsttest", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });
    await negotiated.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
    check("auto handelt die Fassung 2026-07-28 aus", negotiated.getNegotiatedProtocolVersion() === "2026-07-28", negotiated.getNegotiatedProtocolVersion());
    await negotiated.close();
  }

  // 5) Erneuern und Widerrufen
  const refreshed = await (await fetch(`${BASE}/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: CLIENT_ID }) })).json();
  check("Token erneuern", !!refreshed.access_token);
  const oldRefresh = await fetch(`${BASE}/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: CLIENT_ID }) });
  check("Altes Refresh-Token ist nach der Erneuerung ungültig", oldRefresh.status === 400);
  await fetch(`${BASE}/revoke`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: refreshed.access_token }) });
  const revoked = await fetch(`${BASE}/mcp`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${refreshed.access_token}` }, body: "{}" });
  check("Widerrufenes Token → 401", revoked.status === 401);

  // 6) Fremde Redirect-Adresse wird abgewiesen, ohne Weiterleitung
  authorize.searchParams.set("redirect_uri", "https://evil.example/cb");
  const evil = await fetch(authorize, { redirect: "manual" });
  check("Fremde Redirect-Adresse → 400 ohne Weiterleitung", evil.status === 400 && !evil.headers.get("location"));

  // 7) Fest angelegter Client mit Geheimnis per HTTP Basic
  const partnerVerifier = randomBytes(32).toString("base64url");
  const partnerAuthorize = new URL(`${BASE}/authorize`);
  Object.entries({ response_type: "code", client_id: "partner", redirect_uri: REDIRECT_URI, code_challenge: createHash("sha256").update(partnerVerifier).digest("base64url"), code_challenge_method: "S256", state: "p1" }).forEach(([k, v]) => partnerAuthorize.searchParams.set(k, v));
  const partnerConsent = (await (await fetch(partnerAuthorize)).text()).match(/name="consent" value="([^"]+)"/)?.[1];
  const partnerBack = new URL((await fetch(`${BASE}/authorize/decision`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ consent: partnerConsent, decision: "allow" }) })).headers.get("location"));
  const basic = (secret) => "Basic " + Buffer.from(`partner:${secret}`).toString("base64");
  const partnerTokenBody = () => new URLSearchParams({ grant_type: "authorization_code", code: partnerBack.searchParams.get("code"), code_verifier: partnerVerifier, redirect_uri: REDIRECT_URI });
  const wrongSecret = await fetch(`${BASE}/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", authorization: basic("falsch") }, body: partnerTokenBody() });
  check("Basic mit falschem Geheimnis → 401", wrongSecret.status === 401);
  const partnerToken = await fetch(`${BASE}/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", authorization: basic(PARTNER.client_secret) }, body: partnerTokenBody() });
  check("Fest angelegter Client mit Geheimnis per Basic bekommt Token", partnerToken.status === 200 && !!(await partnerToken.json()).access_token);

  // 8) Selbstregistrierung für ältere Clients
  const dcr = await fetch(`${BASE}/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "alt", redirect_uris: [REDIRECT_URI] }) });
  check("Selbstregistrierung (DCR)", dcr.status === 201);
} catch (err) {
  failures++;
  console.error("FEHL", err);
} finally {
  child.kill();
  docServer.close();
}
console.log(failures === 0 ? "\nAlles grün." : `\n${failures} Prüfung(en) fehlgeschlagen.`);
process.exit(failures === 0 ? 0 : 1);
