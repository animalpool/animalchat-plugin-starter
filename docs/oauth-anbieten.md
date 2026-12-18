[English](oauth-anbieten.en.md) · [Norsk](oauth-anbieten.no.md)

# OAuth anbieten, damit Ihre Kunden sich mit AnimalChat verbinden

Ihre Kunden arbeiten mit ihrem Login, nicht mit API-Schlüsseln. Mit OAuth verbinden sie Ihr System
mit AnimalChat per Klick: bei Ihnen anmelden, einmal bestätigen, fertig. Diese Seite enthält alles,
was Sie dafür bauen müssen. Der Anmeldeteil in [`server.mjs`](../server.mjs) macht genau das und
läuft in zwei Minuten.

## In Kürze: Das bauen Sie

1. Eine Seite `/authorize`: Ihr Kunde meldet sich an und stimmt zu.
2. Einen Endpunkt `/token`: AnimalChat tauscht einen Code gegen einen Zugang und erneuert ihn.
3. Einen Endpunkt `/revoke`: Der Zugang lässt sich beenden.
4. Ein kleines JSON-Dokument, das diese drei Adressen nennt.
5. Ihre Schnittstelle nimmt den Zugang als `Authorization: Bearer …` an.

Mehr ist es nicht. Ihre vorhandene Anmeldeseite bleibt, wie sie ist; neu ist nur die Zustimmung
danach. Sie bauen das einmal: Es gilt für jede Anwendung, die sich verbinden möchte, nicht nur für
AnimalChat. Für alles gibt es fertige Bibliotheken; Sie können auch den Anmeldeteil dieser Vorlage
übernehmen.

## Was Sie davon haben

- **Die Rechte bleiben bei Ihnen.** Eine verbundene Anwendung bekommt nie mehr heraus, als die
  angemeldete Person in Ihrem System selbst sehen dürfte.
- **Sie bestimmen den Umfang**, zum Beispiel nur Lesezugriff.
- **Ihre Kunden können jederzeit widerrufen**, bei Ihnen, ohne uns zu fragen.
- **Kein Schlüssel, der kopiert, verschickt oder vergessen wird.**

## Der Ablauf

```mermaid
sequenceDiagram
    actor P as Ihr Kunde
    participant A as AnimalChat
    participant S as Ihr System
    P->>A: „Verbinden“
    A->>S: Weiterleitung zu /authorize
    P->>S: Anmeldung und Zustimmung
    S->>A: Rücksprung mit Code
    A->>S: Code gegen Token tauschen (/token)
    S-->>A: Zugang, begrenzt auf das Zugestimmte
    A-->>P: „Verbunden“
```

Das Passwort gibt Ihr Kunde nur bei Ihnen ein. AnimalChat sieht es nie.

## Schritt für Schritt

Die Beispiele nehmen `https://ihr-system.example` als Ihre Adresse.

### 1. Adressen veröffentlichen

Unter `https://ihr-system.example/.well-known/oauth-authorization-server`:

```json
{
  "issuer": "https://ihr-system.example/",
  "authorization_endpoint": "https://ihr-system.example/authorize",
  "token_endpoint": "https://ihr-system.example/token",
  "revocation_endpoint": "https://ihr-system.example/revoke",
  "response_types_supported": ["code"],
  "grant_types_supported": ["authorization_code", "refresh_token"],
  "code_challenge_methods_supported": ["S256"],
  "token_endpoint_auth_methods_supported": ["none"],
  "scopes_supported": ["read"],
  "client_id_metadata_document_supported": true,
  "authorization_response_iss_parameter_supported": true
}
```

AnimalChat liest dieses Dokument und findet alles Weitere selbst. Im Beispiel: `authorizationServerMetadata`.

### 2. Anmelden und zustimmen (`/authorize`)

AnimalChat schickt den Browser Ihres Kunden zu Ihnen:

```
GET https://ihr-system.example/authorize
  ?response_type=code
  &client_id=https://api.animalchat.net/oauth/client-metadata.json
  &redirect_uri=https://pro.animalchat.net/app
  &code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM
  &code_challenge_method=S256
  &scope=read
  &state=af3…
```

Sie prüfen vier Dinge:

1. `client_id` ist bekannt (siehe „Wie AnimalChat sich ausweist“).
2. `redirect_uri` steht zeichengenau in der Liste dieses Clients. Wenn nicht: Fehlerseite zeigen, **nicht** weiterleiten.
3. `response_type` ist `code`.
4. `code_challenge` ist da und `code_challenge_method` ist `S256`.

AnimalChat schickt außerdem `resource` mit, die Adresse der Schnittstelle, für die der Zugang gelten
soll. Sie können den Wert gegen Ihre Adresse prüfen oder ignorieren.

Dann zeigen Sie Ihre Anmeldung und danach die Zustimmungsseite. Merken Sie sich `client_id`,
`redirect_uri`, `code_challenge`, `scope` und `state` bis zur Entscheidung.

Im Beispiel: `handleAuthorize`.

### 3. Zurück zu AnimalChat

Hat Ihr Kunde zugestimmt, erzeugen Sie einen zufälligen Code (einmal gültig, höchstens fünf Minuten)
und leiten zurück:

```
https://pro.animalchat.net/app
  ?code=Qx7…
  &state=af3…
  &iss=https://ihr-system.example/
```

`state` geben Sie unverändert zurück. `iss` ist Ihr `issuer` aus Schritt 1.

Hat er abgelehnt:

```
https://pro.animalchat.net/app?error=access_denied&state=af3…&iss=https://ihr-system.example/
```

Im Beispiel: `handleDecision`, `redirectToClient`.

### 4. Code gegen Zugang tauschen (`/token`)

AnimalChat ruft von seinem Server aus auf:

```
POST https://ihr-system.example/token
Content-Type: application/x-www-form-urlencoded

grant_type=authorization_code
&code=Qx7…
&redirect_uri=https://pro.animalchat.net/app
&client_id=https://api.animalchat.net/oauth/client-metadata.json
&code_verifier=dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk
```

Sie prüfen:

1. Der Code existiert, ist nicht abgelaufen und wurde noch nicht benutzt. Löschen Sie ihn sofort.
2. `client_id` und `redirect_uri` sind dieselben wie in Schritt 2.
3. PKCE: `base64url(sha256(code_verifier))` ist gleich dem `code_challenge` aus Schritt 2.

AnimalChat schickt kein Client-Geheimnis; PKCE ersetzt es.

Ihre Antwort:

```json
{
  "access_token": "…",
  "token_type": "Bearer",
  "expires_in": 3600,
  "refresh_token": "…",
  "scope": "read"
}
```

Im Beispiel: `handleToken`, `issueTokens`.

### 5. Zugang erneuern

Läuft der Zugang ab, holt AnimalChat einen neuen, ohne dass Ihr Kunde etwas tun muss:

```
POST https://ihr-system.example/token
Content-Type: application/x-www-form-urlencoded

grant_type=refresh_token
&refresh_token=…
&client_id=https://api.animalchat.net/oauth/client-metadata.json
```

Sie antworten wie in Schritt 4, mit einem **neuen** `refresh_token`. Das alte ist danach ungültig.

### 6. Ihre Schnittstelle nimmt den Zugang an

AnimalChat ruft Ihre Schnittstelle mit dem Zugang auf:

```
GET https://ihr-system.example/api/…
Authorization: Bearer …
```

Sie schlagen den Zugang nach und liefern nur, was zu diesem Konto und diesem `scope` gehört. Ist er
abgelaufen oder widerrufen, antworten Sie mit `401`.

### 7. Widerruf (`/revoke`)

```
POST https://ihr-system.example/revoke
Content-Type: application/x-www-form-urlencoded

token=…
```

Sie löschen den Zugang und antworten mit `200`. Dasselbe passiert, wenn Ihr Kunde die Verbindung in
Ihrem System beendet. Im Beispiel: `handleRevoke`.

## Wie AnimalChat sich ausweist

Die `client_id` von AnimalChat ist eine https-Adresse. Dort liegt ein Dokument mit Namen und
erlaubten Rücksprungadressen. Ihr System lädt es und prüft `redirect_uri` dagegen. Sie müssen
AnimalChat also nirgends von Hand anlegen.

So sieht das Dokument aus:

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

Für Tests stellen wir Ihnen eine eigene Testumgebung bereit; die Adressen bekommen Sie von uns.
Ist Ihnen ein fest angelegter Client lieber, geht das ebenso; das Beispiel zeigt beide Wege
(`findClient`, `PRE_REGISTERED_CLIENTS`).

## Was auf Ihre Zustimmungsseite gehört

- Wer anfragt: Name und Logo aus dem Client-Dokument (`client_name`, `logo_uri`).
- Wer zustimmt: das angemeldete Konto und, falls es mehrere gibt, das Unternehmen.
- Was freigegeben wird, in einfachen Worten: „Termine lesen“, nicht „scope: appointments.read“.
- Was nicht freigegeben wird, wenn es die Entscheidung leichter macht: „Es wird nichts geändert.“
- Zwei gleichwertige Knöpfe: Erlauben und Ablehnen.

## Für das ganze Unternehmen oder je Person

Beides ist möglich, und es ist Ihre Entscheidung:

- **Für das Unternehmen:** Eine Person mit Verwaltungsrecht verbindet einmal, der Zugang gilt für
  alle Mitarbeitenden. Einfach, und passend für Daten, die im Team ohnehin alle sehen.
- **Je Person:** Jede und jeder verbindet sich selbst und sieht über AnimalChat genau das, was das
  eigene Konto bei Ihnen darf. Der richtige Zuschnitt für persönliche Daten.

Ein Zugang für das Unternehmen sollte dem Unternehmen gehören und nicht am Konto der Person hängen,
die verbunden hat. Sonst endet die Verbindung, wenn diese Person das Haus verlässt.

## Fertig, wenn

- [ ] Das Dokument aus Schritt 1 ist unter `/.well-known/oauth-authorization-server` abrufbar.
- [ ] `/authorize` lehnt eine unbekannte `redirect_uri` ab, ohne weiterzuleiten.
- [ ] `/authorize` verlangt `code_challenge` mit `S256`.
- [ ] Der Rücksprung trägt `code`, das unveränderte `state` und `iss`.
- [ ] Ein Code gilt genau einmal und höchstens fünf Minuten.
- [ ] `/token` prüft `code_verifier` gegen `code_challenge`.
- [ ] Ein benutztes `refresh_token` ist danach ungültig.
- [ ] Ihre Schnittstelle antwortet mit `401` auf abgelaufene und widerrufene Zugänge.
- [ ] Alles läuft über https.
- [ ] Zugänge liegen bei Ihnen nur als Hash in der Datenbank.

## Das Beispiel ausprobieren

```
npm install
npm start
npm test
```

`npm test` spielt alle Schritte dieser Seite gegen das Beispiel durch. Das Beispiel ist ein
Plugin-Server; für diese Seite zählt nur der Abschnitt „Anmeldedienst“ in `server.mjs`. Seine
Zustimmungsseite fragt bewusst nur nach einem Kontonamen: Dort gehört Ihre echte Anmeldung hin. Was
sonst vor dem Echtbetrieb zu ersetzen ist, steht in der [README](../README.md) unter „Vor dem
Echtbetrieb“.

## Stand bei AnimalChat

Per OAuth verbindet AnimalChat heute Plugins, also Server wie den in dieser Vorlage. Wenn Sie eine
andere Schnittstelle anbieten und OAuth dafür einführen möchten, sprechen Sie uns an: Wir stimmen
den Ablauf mit Ihnen ab und testen früh gegen Ihre Umgebung.

Kontakt: info@animalchat.net
