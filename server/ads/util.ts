import { spawn } from "node:child_process";

export function run(cmd: string, args: string[], input?: Buffer, timeoutMs = 10 * 60_000): Promise<Buffer> {
  return new Promise((ok, bad) => {
    const p = spawn(cmd, args); const out: Buffer[] = []; let err = "";
    const tm = setTimeout(() => p.kill("SIGKILL"), timeoutMs);
    p.stdout.on("data", (d) => out.push(d)); p.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
    p.on("error", (e) => { clearTimeout(tm); bad(e); });
    p.on("close", (c) => { clearTimeout(tm); c === 0 ? ok(Buffer.concat(out)) : bad(new Error(err.trim().split("\n").slice(-2).join(" ") || `${cmd} ${c}`)); });
    p.stdin.on("error", () => {}); p.stdin.end(input);
  });
}
export const ff = (args: string[], input?: Buffer) => run("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", ...args], input);

/** What the person sees: a plain Amharic sentence with a 4xx/5xx code. */
export class UserError extends Error { constructor(message: string, public status = 400) { super(message); } }

/** Heavy ffmpeg work runs one piece at a time, so ads never starve the news studios on the same server. */
let chain: Promise<unknown> = Promise.resolve();
export function oneAtATime<T>(fn: () => Promise<T>): Promise<T> {
  const r = chain.then(fn, fn); chain = r.catch(() => {}); return r;
}
