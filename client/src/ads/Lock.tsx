import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { enter, session } from "./api";

/** Shows the studio only after the PIN; comes back if the server says the sign-in ended. */
export default function Lock({ children }: { children: ReactNode }) {
  const [st, setSt] = useState<"load" | "locked" | "open" | "unset" | "down">("load"), [pin, setPin] = useState(""), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const check = () => { setSt("load"); session().then((s) => setSt(s.open ? "open" : s.ready ? "locked" : "unset")).catch(() => setSt("down")); };
  useEffect(() => { check(); const f = () => setSt("locked"); window.addEventListener("glovas-locked", f); return () => window.removeEventListener("glovas-locked", f); }, []);
  if (st === "open") return <>{children}</>;
  const go = async (e: FormEvent) => { e.preventDefault(); setBusy(true); setErr(""); try { await enter(pin); setPin(""); setSt("open"); } catch (x) { setErr(String((x as Error).message)); } finally { setBusy(false); } };
  return (
    <main className="lock">
      <img src="/ads/icon-192.png" alt="" width={72} height={72} />
      <h1>Glovas Studio</h1>
      {st === "load" && <p className="quiet">እየከፈተ ነው…</p>}
      {st === "unset" && <><p>PIN ገና አልተዘጋጀም። በRailway → Variables ውስጥ <b>ADS_PIN</b> አስገባና Deploy አድርግ።</p><button type="button" className="second" onClick={check}>እንደገና ሞክር</button></>}
      {st === "down" && <><p className="err" role="alert">ከሰርቨሩ ጋር መገናኘት አልተቻለም።</p><button type="button" className="second" onClick={check}>እንደገና ሞክር</button></>}
      {st === "locked" && <form onSubmit={go}>
        <label className="field"><span>PIN</span><input className="pin" type="password" autoComplete="current-password" value={pin} onChange={(e) => setPin(e.target.value)} autoFocus aria-invalid={!!err} /></label>
        {err && <p className="err" role="alert">{err}</p>}
        <button type="submit" className="main" disabled={busy || !pin.trim()}>{busy ? "እየተረጋገጠ ነው…" : "ክፈት"}</button>
      </form>}
    </main>
  );
}
