# Plugin-Vorlage für AnimalChat (Hello World)

[English](README.en.md) · [Norsk](README.no.md)

Ein lauffähiger MCP-Server mit Anmeldung, auf dem Sie Ihr eigenes Plugin aufbauen. Derselbe Server
funktioniert ohne Änderung in **AnimalChat**, **ChatGPT** und **Claude**.

Er bringt zwei Beispielwerkzeuge mit, wie sie ein Wissensdienst mit Guthaben braucht:

- `ask_question`: Text rein, Text raus, ohne Zustand. Kostet 1 Credit. Mit `request_id` wird eine
  wiederholte Anfrage nicht doppelt abgebucht.
- `get_balance`: Guthaben des verbundenen Kontos.

## So sieht es in AnimalChat aus

Diese Vorlage, verbunden mit AnimalChat Business. Die Praxis findet den Dienst im Katalog, meldet sich auf seiner Zustimmungsseite an, sieht die Werkzeuge mit Kostenhinweis und nutzt sie im KI-Assistenten. Demo-Praxis und Dienstname „Fachwissen Demo“ sind erfunden; eigene Integrationen sind in AnimalChat im Pilot.

<table>
<tr><td width="50%"><img src="docs/bilder/a-01-eintragen-per-adresse.png" alt="Eintragen: Der Dienst steht unter „Fertige Anbieter“, mit Hinweis auf kostenpflichtige Werkzeuge."><br><sub>Eintragen: Der Dienst steht unter „Fertige Anbieter“, mit Hinweis auf kostenpflichtige Werkzeuge.</sub></td><td width="50%"><img src="docs/bilder/a-03-zustimmungsseite.png" alt="Anmelden: die Zustimmungsseite dieser Vorlage, mit der Liste der Rechte."><br><sub>Anmelden: die Zustimmungsseite dieser Vorlage, mit der Liste der Rechte.</sub></td></tr>
<tr><td width="50%"><img src="docs/bilder/a-04-angemeldet-werkzeuge-mit-kostenhinweis.png" alt="Verbunden: „Fachfrage stellen“ ist als „kostet beim Anbieter“ markiert."><br><sub>Verbunden: „Fachfrage stellen“ ist als „kostet beim Anbieter“ markiert.</sub></td><td width="50%"><img src="docs/bilder/a-06-assistent-fachfrage-mit-kosten.png" alt="Im Assistenten: Guthaben abfragen und eine Fachfrage stellen, mit Kosten und Restguthaben."><br><sub>Im Assistenten: Guthaben abfragen und eine Fachfrage stellen, mit Kosten und Restguthaben.</sub></td></tr>
</table>

## In zwei Minuten starten

Sie brauchen Node.js 20 oder neuer.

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

Der Server läuft unter `http://localhost:4020`, die MCP-Adresse ist `http://localhost:4020/mcp`.

```bash
npm test
```

Der Test spielt die ganze Anmeldung durch und ruft die Werkzeuge mit dem offiziellen MCP-Client auf,
in der Protokollfassung 2026-07-28 und in der älteren Fassung.

## Eigene Logik einbauen

Alles Fachliche steht in `tools.mjs`:

- `answerQuestion()` durch den Aufruf Ihres Modells oder Ihrer Wissensbasis ersetzen.
- Guthaben aus Ihrer Datenbank lesen statt aus der Beispieltabelle `balances`.
- Weitere Werkzeuge mit `server.registerTool()` dazunehmen. Jedes Werkzeug bekommt einen klaren
  Namen, eine Beschreibung, ein Eingabeschema und möglichst ein Ausgabeschema.

`server.mjs` (Anmeldung und Protokoll) müssen Sie für den Anfang nicht anfassen.

**Kosten kennzeichnen:** MCP hat kein Standardfeld für Kosten. Schreiben Sie sie in die Beschreibung
des Werkzeugs und geben Sie `cost` und den Stand danach in der Antwort zurück, wie `ask_question`.
AnimalChat zeigt den Kostenhinweis und verhindert automatische Wiederholungen bei Plugins aus seinem
Katalog; nennen Sie uns dafür die kostenpflichtigen Werkzeuge.

## Mit AnimalChat, ChatGPT und Claude verbinden

Die Clients brauchen eine öffentliche HTTPS-Adresse. Zum Ausprobieren reicht ein Tunnel,
zum Beispiel:

```bash
cloudflared tunnel --url http://localhost:4020
```

Starten Sie den Server dann mit der Tunnel-Adresse:

```bash
PUBLIC_URL=https://ihr-tunnel.trycloudflare.com npm start
```

- **AnimalChat:** Einstellungen → Integrationen → Eigene Integration → Adresse
  `https://…/mcp` eintragen.
- **ChatGPT:** Plugins → Hinzufügen → Benutzerdefinierten MCP-Server hinzufügen, Authentifizierung
  OAuth. ChatGPT wählt das Client-Metadaten-Dokument von selbst.
- **Claude:** Einstellungen → Konnektoren → eigenen Konnektor hinzufügen.

Der Client öffnet die Zustimmungsseite dieses Servers. Dort „Erlauben“ wählen, danach stehen die
Werkzeuge zur Verfügung.

## Wie sich Clients ausweisen

Der Server kennt alle drei Wege der MCP-Spezifikation:

1. **Client-Metadaten-Dokument** (bevorzugt): Die `client_id` ist eine Adresse, unter der der Client
   seine Angaben veröffentlicht, etwa `https://chatgpt.com/oauth/client.json`. Nichts einzurichten.
2. **Fest angelegter Client:** für Partner, die Sie darum bitten. Als JSON in
   `PRE_REGISTERED_CLIENTS`, mit oder ohne Geheimnis.
3. **Selbstregistrierung (DCR):** für ältere Clients. Abschalten mit `ALLOW_DYNAMIC_REGISTRATION=0`.

## Einstellungen

| Variable | Bedeutung | Vorgabe |
| --- | --- | --- |
| `PORT` | Port des Servers | `4020` |
| `PUBLIC_URL` | Öffentliche Adresse ohne Pfad, wird zum Aussteller (`issuer`) | `http://localhost:4020` |
| `SERVER_NAME` | Name, den Clients anzeigen | `Hello World Plugin` |
| `PRE_REGISTERED_CLIENTS` | Fest angelegte Clients als JSON | `[]` |
| `ALLOW_DYNAMIC_REGISTRATION` | `0` schaltet `/register` ab | an |
| `ALLOW_LOCALHOST` | `1` erlaubt `http://localhost` als Client-Adresse | nur bei `PUBLIC_URL` auf localhost |

## Vor dem Echtbetrieb

Die Vorlage ist zum Lernen und Ausprobieren gedacht. Für den Echtbetrieb:

- **Anmeldung:** Die Zustimmungsseite fragt nur nach einem Kontonamen, jeder kann sich als jedes
  Konto ausgeben. Bauen Sie Ihre echte Anmeldung ein (`handleAuthorize` und `handleDecision`).
- **Speicher:** Clients, Codes und Token liegen im Arbeitsspeicher und sind nach einem Neustart weg.
  Legen Sie sie in eine Datenbank, Token nur als Hash.
- **Abruf der Client-Dokumente:** Der Server lädt Adressen, die der Client nennt. Die Vorlage lässt
  nur https und keine privaten Adressen zu. Prüfen Sie im Echtbetrieb zusätzlich die aufgelöste
  IP-Adresse beim Verbindungsaufbau (DNS-Rebinding) oder lassen Sie nur bekannte Hosts zu.
- **Mehrere Instanzen:** Der Speicher muss geteilt sein (z. B. Redis oder Datenbank).
- **Grenzen:** Anfragen je Minute und Konto begrenzen; HTTPS ist Pflicht.

## OAuth für Ihr eigenes System

Sie möchten, dass Ihre Kunden Ihr System per Login statt per API-Schlüssel mit AnimalChat verbinden?
[OAuth anbieten](docs/oauth-anbieten.md) beschreibt, was es dafür braucht, anhand des Anmeldeteils
dieser Vorlage.

## Lizenz

MIT. Bauen Sie darauf auf, wie Sie möchten.
