[Deutsch](oauth-anbieten.md) · [English](oauth-anbieten.en.md)

# Tilby OAuth, slik at kundene deres kan koble seg til AnimalChat

Kundene deres jobber med innloggingen sin, ikke med API-nøkler. Med OAuth kobler de systemet deres
til AnimalChat med ett klikk: logge inn hos dere, bekrefte én gang, ferdig. Denne siden inneholder
alt dere må bygge. Innloggingsdelen i [`server.mjs`](../server.mjs) gjør nettopp dette og kjører på
to minutter.

## Kort fortalt: dette bygger dere

1. En side `/authorize`: Kunden logger inn og samtykker.
2. Et endepunkt `/token`: AnimalChat bytter en kode mot en tilgang og fornyer den.
3. Et endepunkt `/revoke`: Tilgangen kan avsluttes.
4. Et lite JSON-dokument som oppgir disse tre adressene.
5. Grensesnittet deres godtar tilgangen som `Authorization: Bearer …`.

Mer er det ikke. Innloggingssiden dere har i dag, blir som den er; det eneste nye er samtykket
etterpå. Dere bygger dette én gang: Det gjelder for alle applikasjoner som vil koble seg til, ikke
bare AnimalChat. Det finnes ferdige biblioteker for alt; dere kan også overta innloggingsdelen i
denne malen.

## Hva dere får ut av det

- **Rettighetene blir hos dere.** En tilkoblet applikasjon får aldri ut mer enn den innloggede
  personen selv kunne sett i systemet deres.
- **Dere bestemmer omfanget**, for eksempel bare lesetilgang.
- **Kundene deres kan trekke tilgangen når som helst**, hos dere, uten å spørre oss.
- **Ingen nøkkel som kopieres, sendes eller glemmes.**

## Flyten

```mermaid
sequenceDiagram
    actor P as Kunden deres
    participant A as AnimalChat
    participant S as Systemet deres
    P->>A: «Koble til»
    A->>S: Videresending til /authorize
    P->>S: Innlogging og samtykke
    S->>A: Tilbake med kode
    A->>S: Bytter kode mot token (/token)
    S-->>A: Tilgang, begrenset til det som ble godkjent
    A-->>P: «Tilkoblet»
```

Passordet skriver kunden bare inn hos dere. AnimalChat ser det aldri.

## Steg for steg

Eksemplene bruker `https://systemet-deres.example` som adressen deres.

### 1. Publiser adressene

Under `https://systemet-deres.example/.well-known/oauth-authorization-server`:

```json
{
  "issuer": "https://systemet-deres.example/",
  "authorization_endpoint": "https://systemet-deres.example/authorize",
  "token_endpoint": "https://systemet-deres.example/token",
  "revocation_endpoint": "https://systemet-deres.example/revoke",
  "response_types_supported": ["code"],
  "grant_types_supported": ["authorization_code", "refresh_token"],
  "code_challenge_methods_supported": ["S256"],
  "token_endpoint_auth_methods_supported": ["none"],
  "scopes_supported": ["read"],
  "client_id_metadata_document_supported": true,
  "authorization_response_iss_parameter_supported": true
}
```

AnimalChat leser dette dokumentet og finner resten selv. I eksempelet: `authorizationServerMetadata`.

### 2. Logge inn og samtykke (`/authorize`)

AnimalChat sender nettleseren til kunden deres til dere:

```
GET https://systemet-deres.example/authorize
  ?response_type=code
  &client_id=https://api.animalchat.net/oauth/client-metadata.json
  &redirect_uri=https://pro.animalchat.net/app
  &code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM
  &code_challenge_method=S256
  &scope=read
  &state=af3…
```

Dere kontrollerer fire ting:

1. `client_id` er kjent (se «Hvordan AnimalChat identifiserer seg»).
2. `redirect_uri` står tegn for tegn i listen til denne klienten. Hvis ikke: vis en feilside, **ikke** videresend.
3. `response_type` er `code`.
4. `code_challenge` finnes, og `code_challenge_method` er `S256`.

AnimalChat sender i tillegg `resource`, adressen til grensesnittet tilgangen skal gjelde for. Dere
kan kontrollere verdien mot adressen deres eller se bort fra den.

Deretter viser dere innloggingen og så samtykkesiden. Ta vare på `client_id`, `redirect_uri`,
`code_challenge`, `scope` og `state` til avgjørelsen er tatt.

I eksempelet: `handleAuthorize`.

### 3. Tilbake til AnimalChat

Har kunden samtykket, lager dere en tilfeldig kode (gyldig én gang, høyst fem minutter) og
videresender tilbake:

```
https://pro.animalchat.net/app
  ?code=Qx7…
  &state=af3…
  &iss=https://systemet-deres.example/
```

`state` returnerer dere uendret. `iss` er `issuer` fra steg 1.

Har kunden avslått:

```
https://pro.animalchat.net/app?error=access_denied&state=af3…&iss=https://systemet-deres.example/
```

I eksempelet: `handleDecision`, `redirectToClient`.

### 4. Bytte koden mot en tilgang (`/token`)

AnimalChat kaller fra sin server:

```
POST https://systemet-deres.example/token
Content-Type: application/x-www-form-urlencoded

grant_type=authorization_code
&code=Qx7…
&redirect_uri=https://pro.animalchat.net/app
&client_id=https://api.animalchat.net/oauth/client-metadata.json
&code_verifier=dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk
```

Dere kontrollerer:

1. Koden finnes, er ikke utløpt og er ikke brukt. Slett den med en gang.
2. `client_id` og `redirect_uri` er de samme som i steg 2.
3. PKCE: `base64url(sha256(code_verifier))` er lik `code_challenge` fra steg 2.

AnimalChat sender ingen klienthemmelighet; PKCE erstatter den.

Svaret deres:

```json
{
  "access_token": "…",
  "token_type": "Bearer",
  "expires_in": 3600,
  "refresh_token": "…",
  "scope": "read"
}
```

I eksempelet: `handleToken`, `issueTokens`.

### 5. Fornye tilgangen

Når tilgangen utløper, henter AnimalChat en ny uten at kunden trenger å gjøre noe:

```
POST https://systemet-deres.example/token
Content-Type: application/x-www-form-urlencoded

grant_type=refresh_token
&refresh_token=…
&client_id=https://api.animalchat.net/oauth/client-metadata.json
```

Dere svarer som i steg 4, med et **nytt** `refresh_token`. Det gamle er ugyldig etterpå.

### 6. Grensesnittet deres godtar tilgangen

AnimalChat kaller grensesnittet deres med tilgangen:

```
GET https://systemet-deres.example/api/…
Authorization: Bearer …
```

Dere slår opp tilgangen og leverer bare det som hører til denne kontoen og dette `scope`. Er den
utløpt eller trukket tilbake, svarer dere med `401`.

### 7. Tilbakekalling (`/revoke`)

```
POST https://systemet-deres.example/revoke
Content-Type: application/x-www-form-urlencoded

token=…
```

Dere sletter tilgangen og svarer med `200`. Det samme skjer når kunden avslutter tilkoblingen i
systemet deres. I eksempelet: `handleRevoke`.

## Hvordan AnimalChat identifiserer seg

`client_id` for AnimalChat er en https-adresse. Der ligger et dokument med navn og tillatte
returadresser. Systemet deres laster det og kontrollerer `redirect_uri` mot det. Dere trenger altså
ikke å registrere AnimalChat for hånd noe sted.

Slik ser dokumentet ut:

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

For testing stiller vi et eget testmiljø til rådighet; adressene får dere av oss. Vil dere heller
ha en forhåndsregistrert klient, går det også; eksempelet viser begge veier (`findClient`,
`PRE_REGISTERED_CLIENTS`).

## Hva som hører hjemme på samtykkesiden

- Hvem som spør: navn og logo fra klientdokumentet (`client_name`, `logo_uri`).
- Hvem som samtykker: den innloggede kontoen og, hvis det finnes flere, virksomheten.
- Hva som deles, med enkle ord: «Lese avtaler», ikke «scope: appointments.read».
- Hva som ikke deles, hvis det gjør avgjørelsen lettere: «Ingenting blir endret.»
- To likeverdige knapper: Tillat og Avslå.

## For hele virksomheten eller per person

Begge deler er mulig, og valget er deres:

- **For virksomheten:** Én person med administratorrett kobler til én gang, og tilgangen gjelder for
  alle ansatte. Enkelt, og passer for data som alle i teamet uansett ser.
- **Per person:** Hver enkelt kobler til selv og ser gjennom AnimalChat nøyaktig det egen konto får
  se hos dere. Riktig løsning for personlige data.

En tilgang for virksomheten bør tilhøre virksomheten og ikke henge på kontoen til personen som
koblet til. Ellers slutter tilkoblingen å virke når personen slutter.

## Ferdig når

- [ ] Dokumentet fra steg 1 kan hentes under `/.well-known/oauth-authorization-server`.
- [ ] `/authorize` avviser en ukjent `redirect_uri` uten å videresende.
- [ ] `/authorize` krever `code_challenge` med `S256`.
- [ ] Retursvaret har `code`, uendret `state` og `iss`.
- [ ] En kode gjelder nøyaktig én gang og høyst fem minutter.
- [ ] `/token` kontrollerer `code_verifier` mot `code_challenge`.
- [ ] Et brukt `refresh_token` er ugyldig etterpå.
- [ ] Grensesnittet deres svarer med `401` på utløpte og tilbakekalte tilganger.
- [ ] Alt går over https.
- [ ] Tilganger lagres hos dere bare som hash i databasen.

## Prøv eksempelet

```
npm install
npm start
npm test
```

`npm test` går gjennom alle stegene på denne siden mot eksempelet. Eksempelet er en plugin-server;
for denne siden er det bare delen for innloggingstjenesten i `server.mjs` som teller.
Samtykkesiden spør med vilje bare etter et kontonavn: Der skal den ekte innloggingen deres inn.
Hva som ellers må byttes ut før drift, står i [README](../README.no.md) under «Før drift».

## Status hos AnimalChat

I dag kobler AnimalChat til plugins via OAuth, altså servere som den i denne malen. Hvis dere
tilbyr et annet grensesnitt og ønsker å innføre OAuth for det, ta kontakt: Vi avtaler flyten med
dere og tester tidlig mot miljøet deres.

Kontakt: info@animalchat.net
