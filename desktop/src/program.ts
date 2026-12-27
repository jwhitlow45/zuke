import { utilityProcess, type UtilityProcess } from "electron";
import path from "node:path";

/** A part of Zuke that runs beside the window: its server, or the worker. Started again whenever it ends by itself, as Docker does. */
export class Program {
  private child: UtilityProcess | null = null;
  private over = false;

  constructor(private readonly name: string, private readonly file: string, private readonly cwd: string, private readonly env: Record<string, string>, private readonly log: (message: string) => void, private readonly ended = () => {}) {}

  start(): this {
    const child = (this.child = utilityProcess.fork(this.file, [], { cwd: this.cwd, env: this.env, stdio: "pipe", serviceName: `Zuke ${this.name}` }));
    for (const stream of [child.stdout, child.stderr]) stream?.on("data", (text: Buffer) => this.log(`${this.name}: ${text.toString("utf8").trimEnd().replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z /gm, "")}`));
    child.once("exit", (code) => {
      this.child = null;
      if (this.over) return;
      this.ended();
      this.log(`${this.name} ended with ${code} and starts again`);
      setTimeout(() => { if (!this.over) this.start(); }, 2000);
    });
    return this;
  }

  async stop(): Promise<void> {
    this.over = true;
    const child = this.child;
    if (!child) return;
    const gone = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    child.kill();
    // Everything it does is saved in one go or not at all, so nothing is lost with a server that does not finish.
    await Promise.race([gone, new Promise((resolve) => setTimeout(resolve, 5000))]);
  }
}

/** The line that a command of dist/cli.cjs answers with, or null when it answers with a complaint. */
export function ask(cwd: string, args: string[], env: Record<string, string>): Promise<string | null> {
  return new Promise((resolve) => {
    const child = utilityProcess.fork(path.join(cwd, "dist", "cli.cjs"), args, { cwd, env, stdio: "pipe" });
    // Unlike one of Node's own, this process does not end when it has nothing left to do.
    const done = (line: string | null) => { child.kill(); resolve(line); };
    let said = "";
    child.stdout!.on("data", (text: Buffer) => { said += text.toString("utf8"); if (said.includes("\n")) done(said.split("\n")[0]!); });
    child.stderr!.once("data", () => done(null));
    child.once("exit", () => done(null));
  });
}
