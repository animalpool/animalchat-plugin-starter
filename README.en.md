# Plugin starter for AnimalChat (Hello World)

[Deutsch](README.md) · [Norsk](README.no.md)

A working MCP server with sign-in that you build your own plugin on. The same server works unchanged
in **AnimalChat**, **ChatGPT** and **Claude**.

It comes with two example tools, the kind a knowledge service with credits needs:

- `ask_question`: text in, text out, stateless. Costs 1 credit. With `request_id`, a repeated
  request is not charged twice.
- `get_balance`: the credit balance of the connected account.

## What it looks like in AnimalChat

This template, connected to AnimalChat Business (German interface). The practice finds the service in the catalogue, signs in on its consent page, sees the tools with a cost notice and uses them in the AI assistant. The demo practice and the service name “Fachwissen Demo” are fictional; custom integrations are in a pilot in AnimalChat.

<table>
<tr><td width="50%"><img src="docs/bilder/a-01-eintragen-per-adresse.png" alt="Add: the service is listed under “Fertige Anbieter” (ready-made providers), with a note on paid tools."><br><sub>Add: the service is listed under “Fertige Anbieter” (ready-made providers), with a note on paid tools.</sub></td><td width="50%"><img src="docs/bilder/a-03-zustimmungsseite.png" alt="Sign in: this template's consent page, listing the permissions."><br><sub>Sign in: this template's consent page, listing the permissions.</sub></td></tr>
<tr><td width="50%"><img src="docs/bilder/a-04-angemeldet-werkzeuge-mit-kostenhinweis.png" alt="Connected: “Fachfrage stellen” (ask a question) is marked as costing with the provider."><br><sub>Connected: “Fachfrage stellen” (ask a question) is marked as costing with the provider.</sub></td><td width="50%"><img src="docs/bilder/a-06-assistent-fachfrage-mit-kosten.png" alt="In the assistant: checking the balance and asking a question, with cost and remaining credits."><br><sub>In the assistant: checking the balance and asking a question, with cost and remaining credits.</sub></td></tr>
</table>

## Up and running in two minutes

You need Node.js 20 or later.

```bash
git clone https://github.com/animalpool/animalchat-plugin-starter.git
cd animalchat-plugin-starter
```

```bash
npm install
```

```bash
npm start
```

The server runs at `http://localhost:4020`; the MCP address is `http://localhost:4020/mcp`.

```bash
npm test
```

The test runs the full sign-in and calls the tools with the official MCP client, in protocol
revision 2026-07-28 and in the older revision.

## Adding your own logic

Everything domain-specific lives in `tools.mjs`:

- Replace `answerQuestion()` with a call to your model or knowledge base.
- Read balances from your database instead of the example `balances` map.
- Add more tools with `server.registerTool()`. Give each tool a clear name, a description, an input
  schema and, where possible, an output schema.

You do not need to touch `server.mjs` (sign-in and protocol) to get started.

**Marking costs:** MCP has no standard field for costs. Put them in the tool description and return
`cost` and the balance afterwards in the result, as `ask_question` does. AnimalChat shows a cost
notice and prevents automatic retries for plugins in its catalogue; tell us which of your tools
are paid.

## Connecting AnimalChat, ChatGPT and Claude

The clients need a public HTTPS address. For trying it out, a tunnel is enough, for example:

```bash
cloudflared tunnel --url http://localhost:4020
```

Then start the server with the tunnel address:

```bash
PUBLIC_URL=https://your-tunnel.trycloudflare.com npm start
```

- **AnimalChat:** Settings → Integrations → Custom integration → enter `https://…/mcp`.
- **ChatGPT:** Plugins → Add → Add custom MCP server, authentication OAuth. ChatGPT picks the
  client metadata document on its own.
- **Claude:** Settings → Connectors → add custom connector.

The client opens this server's consent page. Choose “Erlauben” (allow); the tools are then available.

## How clients identify themselves

The server supports all three methods of the MCP specification:

1. **Client ID Metadata Document** (preferred): the `client_id` is an address where the client
   publishes its details, such as `https://chatgpt.com/oauth/client.json`. Nothing to set up.
2. **Pre-registered client:** for partners who ask you for one. As JSON in `PRE_REGISTERED_CLIENTS`,
   with or without a secret.
3. **Dynamic Client Registration (DCR):** for older clients. Turn it off with
   `ALLOW_DYNAMIC_REGISTRATION=0`.

## Settings

| Variable | Meaning | Default |
| --- | --- | --- |
| `PORT` | Server port | `4020` |
| `PUBLIC_URL` | Public address without a path; becomes the `issuer` | `http://localhost:4020` |
| `SERVER_NAME` | Name clients display | `Hello World Plugin` |
| `PRE_REGISTERED_CLIENTS` | Pre-registered clients as JSON | `[]` |
| `ALLOW_DYNAMIC_REGISTRATION` | `0` turns off `/register` | on |
| `ALLOW_LOCALHOST` | `1` allows `http://localhost` as a client address | only when `PUBLIC_URL` is localhost |

## Before going live

The starter is meant for learning and trying things out. For production:

- **Sign-in:** the consent page only asks for an account name, so anyone can act as any account.
  Add your real sign-in (`handleAuthorize` and `handleDecision`).
- **Storage:** clients, codes and tokens live in memory and are gone after a restart. Store them in
  a database, tokens only as hashes.
- **Fetching client documents:** the server loads addresses the client names. The starter only
  allows https and no private addresses. In production, also check the resolved IP address when
  connecting (DNS rebinding), or allow known hosts only.
- **Several instances:** storage must be shared (for example Redis or a database).
- **Limits:** rate-limit requests per minute and account; HTTPS is required.

## OAuth for your own system

Would you like your customers to connect your system to AnimalChat with their login instead of an
API key? [Offering OAuth](docs/oauth-anbieten.en.md) describes what it takes, based on the sign-in
part of this template.

## Licence

MIT. Build on it however you like.
