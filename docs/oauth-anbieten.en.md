[Deutsch](oauth-anbieten.md) · [Norsk](oauth-anbieten.no.md)

# Offering OAuth so your customers can connect to AnimalChat

Your customers work with their login, not with API keys. With OAuth they connect your system to
AnimalChat with a click: sign in with you, confirm once, done. This page contains everything you
need to build. The sign-in part of [`server.mjs`](../server.mjs) does exactly that and runs in two
minutes.

## In short: what you build

1. A page `/authorize`: your customer signs in and agrees.
2. An endpoint `/token`: AnimalChat exchanges a code for access and renews it.
3. An endpoint `/revoke`: the access can be ended.
4. A small JSON document that names these three addresses.
5. Your API accepts the access as `Authorization: Bearer …`.

That is all. Your existing sign-in page stays as it is; only the consent step after it is new. You
build this once: it works for every application that wants to connect, not just AnimalChat. There
are ready-made libraries for every part; you can also take the sign-in part of this template.

## What is in it for you

- **Permissions stay with you.** A connected application never gets more than the signed-in person
  could see in your system themselves.
- **You define the scope**, for example read access only.
- **Your customers can revoke access at any time**, with you, without asking us.
- **No key that gets copied, emailed or forgotten.**

## The flow

```mermaid
sequenceDiagram
    actor P as Your customer
    participant A as AnimalChat
    participant S as Your system
    P->>A: “Connect”
    A->>S: Redirect to /authorize
    P->>S: Sign in and consent
    S->>A: Redirect back with a code
    A->>S: Exchange code for tokens (/token)
    S-->>A: Access, limited to what was approved
    A-->>P: “Connected”
```

Your customer enters their password only on your site. AnimalChat never sees it.

## Step by step

The examples use `https://your-system.example` as your address.

### 1. Publish your addresses

At `https://your-system.example/.well-known/oauth-authorization-server`:

```json
{
  "issuer": "https://your-system.example/",
  "authorization_endpoint": "https://your-system.example/authorize",
  "token_endpoint": "https://your-system.example/token",
  "revocation_endpoint": "https://your-system.example/revoke",
  "response_types_supported": ["code"],
  "grant_types_supported": ["authorization_code", "refresh_token"],
  "code_challenge_methods_supported": ["S256"],
  "token_endpoint_auth_methods_supported": ["none"],
  "scopes_supported": ["read"],
  "client_id_metadata_document_supported": true,
  "authorization_response_iss_parameter_supported": true
}
```

AnimalChat reads this document and finds everything else by itself. In the example: `authorizationServerMetadata`.

### 2. Sign in and consent (`/authorize`)

AnimalChat sends your customer's browser to you:

```
GET https://your-system.example/authorize
  ?response_type=code
  &client_id=https://api.animalchat.net/oauth/client-metadata.json
  &redirect_uri=https://pro.animalchat.net/app
  &code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM
  &code_challenge_method=S256
  &scope=read
  &state=af3…
```

You check four things:

1. `client_id` is known (see “How AnimalChat identifies itself”).
2. `redirect_uri` is in this client's list, character for character. If not: show an error page, do **not** redirect.
3. `response_type` is `code`.
4. `code_challenge` is present and `code_challenge_method` is `S256`.

AnimalChat also sends `resource`, the address of the API the access is meant for. You can check the
value against your address or ignore it.

Then you show your sign-in and after that the consent page. Keep `client_id`, `redirect_uri`,
`code_challenge`, `scope` and `state` until the decision.

In the example: `handleAuthorize`.

### 3. Back to AnimalChat

If your customer agreed, create a random code (valid once, five minutes at most) and redirect:

```
https://pro.animalchat.net/app
  ?code=Qx7…
  &state=af3…
  &iss=https://your-system.example/
```

Return `state` unchanged. `iss` is your `issuer` from step 1.

If they declined:

```
https://pro.animalchat.net/app?error=access_denied&state=af3…&iss=https://your-system.example/
```

In the example: `handleDecision`, `redirectToClient`.

### 4. Exchange the code for access (`/token`)

AnimalChat calls from its server:

```
POST https://your-system.example/token
Content-Type: application/x-www-form-urlencoded

grant_type=authorization_code
&code=Qx7…
&redirect_uri=https://pro.animalchat.net/app
&client_id=https://api.animalchat.net/oauth/client-metadata.json
&code_verifier=dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk
```

You check:

1. The code exists, has not expired and has not been used. Delete it right away.
2. `client_id` and `redirect_uri` are the same as in step 2.
3. PKCE: `base64url(sha256(code_verifier))` equals the `code_challenge` from step 2.

AnimalChat sends no client secret; PKCE takes its place.

Your response:

```json
{
  "access_token": "…",
  "token_type": "Bearer",
  "expires_in": 3600,
  "refresh_token": "…",
  "scope": "read"
}
```

In the example: `handleToken`, `issueTokens`.

### 5. Renewing access

When the access expires, AnimalChat gets a new one without your customer doing anything:

```
POST https://your-system.example/token
Content-Type: application/x-www-form-urlencoded

grant_type=refresh_token
&refresh_token=…
&client_id=https://api.animalchat.net/oauth/client-metadata.json
```

You respond as in step 4, with a **new** `refresh_token`. The old one is invalid from then on.

### 6. Your API accepts the access

AnimalChat calls your API with the access:

```
GET https://your-system.example/api/…
Authorization: Bearer …
```

You look up the access and return only what belongs to this account and this `scope`. If it has
expired or been revoked, respond with `401`.

### 7. Revocation (`/revoke`)

```
POST https://your-system.example/revoke
Content-Type: application/x-www-form-urlencoded

token=…
```

You delete the access and respond with `200`. The same happens when your customer ends the
connection in your system. In the example: `handleRevoke`.

## How AnimalChat identifies itself

AnimalChat's `client_id` is an https address. A document with the name and the allowed redirect
addresses is published there. Your system loads it and checks `redirect_uri` against it. You do not
have to register AnimalChat anywhere by hand.

This is what the document looks like:

```json
{
  "client_id": "https://api.animalchat.net/oauth/client-metadata.json",
  "client_name": "AnimalChat",
  "client_uri": "https://animalchat.net",
  "logo_uri": "https://business.animalchat.net/brand/animalchat-mark.png",
  "redirect_uris": ["https://pro.animalchat.net/app"],
  "grant_types": ["authorization_code", "refresh_token"],
  "response_types": ["code"],
  "token_endpoint_auth_method": "none"
}
```

For testing we provide a separate test environment; you will get its addresses from us. If you
prefer a pre-registered client, that works as well; the example shows both ways (`findClient`,
`PRE_REGISTERED_CLIENTS`).

## What belongs on your consent page

- Who is asking: name and logo from the client document (`client_name`, `logo_uri`).
- Who is agreeing: the signed-in account and, if there are several, the company.
- What is being shared, in plain words: “Read appointments”, not “scope: appointments.read”.
- What is not being shared, if it makes the decision easier: “Nothing will be changed.”
- Two buttons of equal weight: Allow and Decline.

## For the whole company or per person

Both are possible, and the choice is yours:

- **For the company:** One person with admin rights connects once, and the access covers all staff.
  Simple, and suitable for data that everyone in the team sees anyway.
- **Per person:** Everyone connects themselves and sees through AnimalChat exactly what their own
  account may see in your system. The right fit for personal data.

Access granted for a company should belong to the company and not depend on the account of the
person who connected. Otherwise the connection ends when that person leaves.

## Done when

- [ ] The document from step 1 is available at `/.well-known/oauth-authorization-server`.
- [ ] `/authorize` rejects an unknown `redirect_uri` without redirecting.
- [ ] `/authorize` requires `code_challenge` with `S256`.
- [ ] The redirect carries `code`, the unchanged `state` and `iss`.
- [ ] A code is valid exactly once and for five minutes at most.
- [ ] `/token` checks `code_verifier` against `code_challenge`.
- [ ] A used `refresh_token` is invalid afterwards.
- [ ] Your API responds with `401` to expired and revoked access.
- [ ] Everything runs over https.
- [ ] You store access tokens only as hashes in your database.

## Trying the example

```
npm install
npm start
npm test
```

`npm test` runs every step on this page against the example. The example is a plugin server; for
this page only the sign-in service section of `server.mjs` matters. Its consent page deliberately
asks for an account name only: that is where your real sign-in goes. What else has to be replaced
before going live is listed in the [README](../README.en.md) under “Before going live”.

## Where AnimalChat stands

Today AnimalChat connects plugins via OAuth, that is, servers like the one in this template. If you
offer a different kind of interface and would like to introduce OAuth for it, get in touch: we will
agree the flow with you and test against your environment early.

Contact: info@animalchat.net
