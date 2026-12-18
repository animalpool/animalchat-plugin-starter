# Plugin-mal for AnimalChat (Hello World)

[Deutsch](README.md) · [English](README.en.md)

En MCP-server med innlogging som virker med en gang, og som du bygger din egen plugin på. Den samme
serveren virker uendret i **AnimalChat**, **ChatGPT** og **Claude**.

Den har to eksempelverktøy, slik en kunnskapstjeneste med kreditt trenger:

- `ask_question`: tekst inn, tekst ut, uten tilstand. Koster 1 kreditt. Med `request_id` blir en
  gjentatt forespørsel ikke belastet to ganger.
- `get_balance`: kreditten til den tilkoblede kontoen.

## Slik ser det ut i AnimalChat

Denne malen, koblet til AnimalChat Business (tysk grensesnitt). Klinikken finner tjenesten i katalogen, logger inn på samtykkesiden, ser verktøyene med kostnadsmerknad og bruker dem i KI-assistenten. Demoklinikken og tjenestenavnet «Fachwissen Demo» er oppdiktet; egne integrasjoner er i pilot i AnimalChat.

<table>
<tr><td width="50%"><img src="docs/bilder/a-01-eintragen-per-adresse.png" alt="Legg inn: tjenesten står under «Fertige Anbieter» (ferdige leverandører), med merknad om verktøy som koster."><br><sub>Legg inn: tjenesten står under «Fertige Anbieter» (ferdige leverandører), med merknad om verktøy som koster.</sub></td><td width="50%"><img src="docs/bilder/a-03-zustimmungsseite.png" alt="Logg inn: samtykkesiden til denne malen, med listen over rettigheter."><br><sub>Logg inn: samtykkesiden til denne malen, med listen over rettigheter.</sub></td></tr>
<tr><td width="50%"><img src="docs/bilder/a-04-angemeldet-werkzeuge-mit-kostenhinweis.png" alt="Tilkoblet: «Fachfrage stellen» (fagspørsmål) er merket som at det koster hos leverandøren."><br><sub>Tilkoblet: «Fachfrage stellen» (fagspørsmål) er merket som at det koster hos leverandøren.</sub></td><td width="50%"><img src="docs/bilder/a-06-assistent-fachfrage-mit-kosten.png" alt="I assistenten: sjekke kreditt og stille et fagspørsmål, med kostnad og gjenværende kreditt."><br><sub>I assistenten: sjekke kreditt og stille et fagspørsmål, med kostnad og gjenværende kreditt.</sub></td></tr>
</table>

## I gang på to minutter

Du trenger Node.js 20 eller nyere.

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

Serveren kjører på `http://localhost:4020`, MCP-adressen er `http://localhost:4020/mcp`.

```bash
npm test
```

Testen går gjennom hele innloggingen og kaller verktøyene med den offisielle MCP-klienten, i
protokollversjon 2026-07-28 og i den eldre versjonen.

## Legge inn din egen logikk

Alt faglig ligger i `tools.mjs`:

- Erstatt `answerQuestion()` med et kall til din modell eller kunnskapsbase.
- Les kreditt fra databasen din i stedet for eksempeltabellen `balances`.
- Legg til flere verktøy med `server.registerTool()`. Hvert verktøy får et tydelig navn, en
  beskrivelse, et inndataskjema og helst et utdataskjema.

Du trenger ikke røre `server.mjs` (innlogging og protokoll) for å komme i gang.

**Merke kostnader:** MCP har ikke noe standardfelt for kostnader. Skriv dem i beskrivelsen av
verktøyet og returner `cost` og saldoen etterpå i svaret, slik `ask_question` gjør. AnimalChat viser
en kostnadsmerknad og hindrer automatiske nye forsøk for plugins i katalogen sin; si fra hvilke av
verktøyene dine som koster.

## Koble til AnimalChat, ChatGPT og Claude

Klientene trenger en offentlig HTTPS-adresse. For å prøve holder en tunnel, for eksempel:

```bash
cloudflared tunnel --url http://localhost:4020
```

Start så serveren med tunneladressen:

```bash
PUBLIC_URL=https://din-tunnel.trycloudflare.com npm start
```

- **AnimalChat:** Innstillinger → Integrasjoner → Egen integrasjon → skriv inn `https://…/mcp`.
- **ChatGPT:** Plugins → Legg til → Legg til egendefinert MCP-server, autentisering OAuth. ChatGPT
  velger klientmetadata-dokumentet selv.
- **Claude:** Innstillinger → Koblinger → legg til egen kobling.

Klienten åpner samtykkesiden til denne serveren. Velg «Erlauben» (tillat); deretter er verktøyene
tilgjengelige.

## Hvordan klienter identifiserer seg

Serveren støtter alle tre måtene i MCP-spesifikasjonen:

1. **Klientmetadata-dokument** (foretrukket): `client_id` er en adresse der klienten publiserer
   opplysningene sine, for eksempel `https://chatgpt.com/oauth/client.json`. Ingenting å sette opp.
2. **Forhåndsregistrert klient:** for partnere som ber om det. Som JSON i `PRE_REGISTERED_CLIENTS`,
   med eller uten hemmelighet.
3. **Dynamisk klientregistrering (DCR):** for eldre klienter. Slås av med
   `ALLOW_DYNAMIC_REGISTRATION=0`.

## Innstillinger

| Variabel | Betydning | Standard |
| --- | --- | --- |
| `PORT` | Serverens port | `4020` |
| `PUBLIC_URL` | Offentlig adresse uten sti, blir `issuer` | `http://localhost:4020` |
| `SERVER_NAME` | Navnet klientene viser | `Hello World Plugin` |
| `PRE_REGISTERED_CLIENTS` | Forhåndsregistrerte klienter som JSON | `[]` |
| `ALLOW_DYNAMIC_REGISTRATION` | `0` slår av `/register` | på |
| `ALLOW_LOCALHOST` | `1` tillater `http://localhost` som klientadresse | bare når `PUBLIC_URL` er localhost |

## Før drift

Malen er ment for læring og utprøving. For drift:

- **Innlogging:** samtykkesiden spør bare om et kontonavn, så hvem som helst kan opptre som hvilken
  som helst konto. Bygg inn din ekte innlogging (`handleAuthorize` og `handleDecision`).
- **Lagring:** klienter, koder og tokener ligger i minnet og er borte etter en omstart. Lagre dem i
  en database, tokener bare som hash.
- **Henting av klientdokumenter:** serveren laster adresser klienten oppgir. Malen tillater bare
  https og ingen private adresser. I drift bør du i tillegg sjekke den oppløste IP-adressen ved
  tilkobling (DNS-rebinding), eller bare tillate kjente verter.
- **Flere instanser:** lagringen må deles (for eksempel Redis eller en database).
- **Grenser:** begrens forespørsler per minutt og konto; HTTPS er påkrevd.

## OAuth for deres eget system

Vil dere at kundene skal koble systemet deres til AnimalChat med innlogging i stedet for API-nøkkel?
[Tilby OAuth](docs/oauth-anbieten.no.md) beskriver hva som skal til, med innloggingsdelen i denne
malen som eksempel.

## Lisens

MIT. Bygg videre på den som du vil.
