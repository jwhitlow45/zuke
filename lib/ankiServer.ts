import { loadConnection } from "./connections";
import { one, query } from "./db";
import { InvalidInput } from "./entries";
import { findAnkiServer, tellAnkiServer, type AnkiAction, type AnkiServer } from "./sources/ankiServer";
import type { Connection } from "./sources/types";

/** Signing in to AnkiWeb: for the Anki that Docker Compose can run beside Zuke, and for any connection whose Anki has the same add-on. */

type Actor = { id: string; is_admin: boolean };

/** What the form for a new connection starts from. */
export type AnkiBeside = {
  /** Set when it is there, and not somebody's already. */
  url: string | null;
  server: AnkiServer | null;
  /** What to say when it cannot be used: that it could run here, or that it does and an admin has to connect it. */
  hint: "install" | "admin" | null;
};

const besideZuke = (actor: Actor, url: string): Connection => ({ id: "new", user_id: actor.id, type: "anki", name: "Anki", config: { url }, secret: "", state: {}, allow_private: true });

export async function ankiBeside(actor: Actor): Promise<AnkiBeside> {
  const url = process.env.ANKI_URL;
  const nothing = { url: null, server: null };
  // One container holds one person's cards.
  if (!url || (await one("SELECT 1 FROM connections WHERE type = 'anki' AND rtrim(config->>'url', '/') = rtrim($1, '/')", [url]))) return { ...nothing, hint: null };
  const server = await findAnkiServer(besideZuke(actor, url));
  if (!actor.is_admin) return { ...nothing, hint: server && "admin" };
  return server ? { url, server, hint: null } : { ...nothing, hint: "install" };
}

async function connectionTo(actor: Actor, id: string | null): Promise<Connection> {
  if (id) {
    const c = await loadConnection(actor, id);
    if (c.type === "anki") return c;
    throw new InvalidInput("That connection is not Anki.");
  }
  if (!actor.is_admin || !process.env.ANKI_URL) throw new InvalidInput("Only an admin can set up the Anki beside Zuke.");
  return besideZuke(actor, process.env.ANKI_URL);
}

/** Stored as the worker does, so the page says the same as the answer. */
async function keep(c: Connection, server: AnkiServer | null) {
  if (c.id !== "new" && server) await query("UPDATE connections SET state = state || jsonb_build_object('ankiweb', $2::jsonb) WHERE id = $1", [c.id, JSON.stringify(server)]);
  return server;
}

/** Without `id`, the one beside Zuke. */
export async function ankiServer(actor: Actor, id: string | null): Promise<AnkiServer | null> {
  const c = await connectionTo(actor, id);
  return keep(c, await findAnkiServer(c));
}

export async function changeAnkiServer(actor: Actor, action: AnkiAction, input: { id?: unknown; email?: unknown; password?: unknown }): Promise<AnkiServer | null> {
  const c = await connectionTo(actor, typeof input.id === "string" ? input.id : null);
  let account = null;
  if (action === "sign-in") {
    const [email, password] = [input.email, input.password].map((v) => (typeof v === "string" ? v.slice(0, 500) : ""));
    if (!email?.trim() || !password) throw new InvalidInput("Enter the email and password of the AnkiWeb account.");
    account = { email: email.trim(), password };
  }
  return keep(c, await tellAnkiServer(c, action, account));
}
