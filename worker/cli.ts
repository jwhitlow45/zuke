import { randomBytes } from "node:crypto";
import { createInvite, disableMfa, setPassword } from "../lib/auth";
import { hashPassword } from "../lib/crypto";
import { one, pool, query, transaction } from "../lib/db";

/** For whoever runs the server, when somebody is locked out and the site cannot help. */

const USAGE = `Usage:
  reset-password <username>   sets a random password and prints it
  reset-link <username>       prints the page to choose a new password on
  disable-mfa <username>      turns off two-factor codes`;

async function main() {
  const [command, username] = process.argv.slice(2);
  if (!username || !["reset-password", "reset-link", "disable-mfa"].includes(command ?? "")) {
    console.error(USAGE);
    process.exitCode = 1;
    return;
  }
  const user = await one<{ id: string }>("SELECT id FROM users WHERE lower(username) = lower($1)", [username]);
  if (!user) {
    console.error(`There is no user named ${username}.`);
    process.exitCode = 1;
    return;
  }
  if (command === "reset-link") {
    console.log(`/invite?token=${await createInvite(user.id, user.id)}`);
    return;
  }
  if (command === "disable-mfa") {
    await disableMfa(user.id);
    await query("DELETE FROM sessions WHERE user_id = $1", [user.id]);
    console.log(`Two-factor codes are off for ${username}.`);
  } else {
    const password = randomBytes(12).toString("base64url"), hash = await hashPassword(password);
    await transaction((db) => setPassword(db, user.id, hash));
    console.log(`New password for ${username}: ${password}`);
  }
}

void main()
  .catch((err) => {
    console.error((err as Error).message);
    process.exitCode = 1;
  })
  .finally(() => pool().end());
