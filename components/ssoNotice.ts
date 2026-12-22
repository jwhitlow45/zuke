/** The provider's name as pages show it: kept on one line, unless it is too long to fit one. */
export const shownName = (name: string) => (name.length <= 24 ? name.replace(/ /g, "\u00a0") : name);

/** What a page says after the identity provider sends the browser back. `sso` in the address names the outcome. */
/** `passwords` says whether a password can sign in here, which decides what to suggest instead. */
export function ssoNotice(outcome: string | null | undefined, name: string, linking: boolean, passwords = true): { tone: "error" | "good"; text: string } | null {
  switch (outcome) {
    case "linked":
      return { tone: "good", text: `Linked. You can now sign in with\u00a0${name}.` };
    case "taken":
      return { tone: "error", text: `That ${name} account is already linked to someone else\u00a0here.` };
    case "unknown":
      return { tone: "error", text: passwords ? `That ${name} account is not linked to Zuke. Sign in with your password, then link\u00a0it in\u00a0Settings.` : `That ${name} account is not linked to Zuke. Ask whoever runs this Zuke for an\u00a0invitation.` };
    case "cancelled":
      return { tone: "error", text: linking ? "Linking was cancelled." : `Signing in with ${name} was\u00a0cancelled.` };
    case "expired":
      return { tone: "error", text: "That took too long. Try\u00a0again." };
    case "failed":
      return { tone: "error", text: linking ? `Linking ${name} did not work. Try\u00a0again.` : `Signing in with ${name} did not work. Try${passwords ? " again, or use your\u00a0password" : "\u00a0again"}.` };
    default:
      return null;
  }
}
