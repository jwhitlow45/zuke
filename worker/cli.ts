import { randomBytes } from "node:crypto";
import { createInvite, disableMfa, forgetAttempts } from "../lib/auth";
import { hashPassword } from "../lib/crypto";
import { one, pool, query } from "../lib/db";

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
    console.log(`Two-factor codes are off for ${username}.`);
  } else {
    const password = randomBytes(12).toString("base64url");
    await query("UPDATE users SET password_hash = $2 WHERE id = $1", [user.id, await hashPassword(password)]);
    await forgetAttempts(pool(), user.id);
    console.log(`New password for ${username}: ${password}`);
  }
  await query("DELETE FROM sessions WHERE user_id = $1", [user.id]);
}

void main()
  .catch((err) => {
    console.error((err as Error).message);
    process.exitCode = 1;
  })
  .finally(() => pool().end());
