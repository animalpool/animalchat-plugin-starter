/**
 * Hier kommt Ihre Fachlogik hin. Alles andere (Anmeldung, Protokoll) liegt in server.mjs und muss
 * für den Anfang nicht angefasst werden.
 *
 * Zwei Beispielwerkzeuge, wie sie ein Wissensdienst mit Guthaben braucht:
 *   - ask_question: Text rein, Text raus, ohne Zustand. Kostet 1 Credit. Mit `request_id` wird
 *     eine wiederholte Anfrage nicht doppelt abgebucht.
 *   - get_balance: Guthaben des angemeldeten Kontos.
 *
 * Jede Anfrage steht für sich: Den Gesprächsverlauf hält der Client (AnimalChat, ChatGPT, Claude)
 * und schickt den nötigen Kontext in `question` mit.
 */
import { z } from "zod";

/** Preis je Fachfrage in Credits. */
const COST_PER_QUESTION = 1;

/**
 * Konten mit Guthaben. In Ihrem Dienst kommt das aus Ihrer Datenbank; der Schlüssel ist die
 * Kennung des angemeldeten Kontos (siehe `accountId` in server.mjs).
 */
const balances = new Map();
const STARTING_BALANCE = 10;

/** Bereits beantwortete Anfragen je Konto und `request_id`, damit Wiederholungen nichts kosten. */
const answered = new Map();

function balanceOf(accountId) {
  if (!balances.has(accountId)) balances.set(accountId, STARTING_BALANCE);
  return balances.get(accountId);
}

/** Erste Tagesstunde des nächsten Monats, als Beispiel für eine Erneuerung des Guthabens. */
function nextRenewal() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();
}

/**
 * Ihre eigentliche Antwort. Ersetzen Sie diese Funktion durch den Aufruf Ihres Modells oder Ihrer
 * Wissensbasis. Quellen getrennt zurückgeben, damit der Client sie anzeigen kann.
 */
async function answerQuestion({ question, language }) {
  // Eine in sich fertige Antwort, klar als Demo erkennbar. Kein „später“: Das Modell des Clients
  // gibt sonst weiter, die eigentliche Antwort komme noch.
  const name = process.env.SERVER_NAME ?? "Hello World Plugin";
  const answer = {
    de: `Demo-Antwort von ${name} auf „${question}“: Hier würde Ihr Dienst antworten.`,
    en: `Demo answer from ${name} to "${question}": this is where your service would answer.`,
    no: `Demosvar fra ${name} på «${question}»: Her ville tjenesten din svart.`,
  }[language] ?? `Demo answer from ${name} to "${question}": this is where your service would answer.`;
  return {
    answer,
    sources: [{ title: "Beispielquelle", url: "https://example.com/quelle", as_of: "2026-12-01" }],
  };
}

/** Fehler als Werkzeugergebnis: Der Client liest `code`, der Mensch `message`. */
function toolError(code, message) {
  return { isError: true, content: [{ type: "text", text: JSON.stringify({ error: code, message }) }] };
}

export function registerTools(server, { accountId }) {
  server.registerTool(
    "ask_question",
    {
      title: "Fachfrage stellen",
      description:
        "Beantwortet eine Fachfrage. Den ganzen nötigen Kontext mit der Frage schicken; der Dienst " +
        "merkt sich zwischen zwei Aufrufen nichts. Kostet 1 Credit. Mit einer Anfrage-Kennung " +
        "(request_id) wird eine Wiederholung derselben Anfrage nicht erneut berechnet.",
      inputSchema: z.object({
        question: z.string().min(1).max(20000).describe("Frage samt Kontext, als Text."),
        language: z.enum(["de", "en", "no"]).default("de").describe("Sprache der Antwort."),
        request_id: z
          .string()
          .max(100)
          .optional()
          .describe("Eindeutige Kennung der Anfrage. Gleiche Kennung = gleiche Antwort, keine zweite Abbuchung."),
      }),
      outputSchema: z.object({
        answer: z.string(),
        sources: z.array(z.object({ title: z.string(), url: z.string(), as_of: z.string().optional() })),
        cost: z.number(),
        balance_after: z.number(),
        unit: z.literal("credits"),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ question, language, request_id }) => {
      const key = request_id ? `${accountId}:${request_id}` : null;
      if (key && answered.has(key)) {
        const previous = answered.get(key);
        return { content: [{ type: "text", text: previous.answer }], structuredContent: previous };
      }
      if (balanceOf(accountId) < COST_PER_QUESTION) {
        return toolError("insufficient_balance", "Das Guthaben reicht für diese Anfrage nicht.");
      }
      const { answer, sources } = await answerQuestion({ question, language });
      // Erst nach der Antwort abbuchen: Scheitert die Antwort, kostet sie nichts.
      balances.set(accountId, balanceOf(accountId) - COST_PER_QUESTION);
      const result = { answer, sources, cost: COST_PER_QUESTION, balance_after: balanceOf(accountId), unit: "credits" };
      if (key) answered.set(key, result);
      return { content: [{ type: "text", text: answer }], structuredContent: result };
    }
  );

  server.registerTool(
    "get_balance",
    {
      title: "Guthaben abfragen",
      description: "Liefert das aktuelle Guthaben des verbundenen Kontos. Kostet nichts.",
      inputSchema: z.object({}),
      outputSchema: z.object({ balance: z.number(), unit: z.literal("credits"), renews_at: z.string() }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const result = { balance: balanceOf(accountId), unit: "credits", renews_at: nextRenewal() };
      return { content: [{ type: "text", text: `Guthaben: ${result.balance} Credits` }], structuredContent: result };
    }
  );
}
