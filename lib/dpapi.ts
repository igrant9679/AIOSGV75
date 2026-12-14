import { spawn } from "child_process";

/**
 * Windows DPAPI (CurrentUser) through PowerShell: what this machine's own Windows account can decrypt and nothing
 * else can. Used for secrets the owner types at a machine's own screen (rule 157's tester sign-ins, rule 169's site
 * account). Plain text goes in and out as base64 on stdin / stdout, never on a command line.
 */
function run(ps: string, input: string, what: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (process.platform !== "win32") return reject(new Error(`${what} needs Windows.`));
    const p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    let out = "";
    p.stdout.on("data", (d: Buffer) => (out += d.toString("utf8")));
    const t = setTimeout(() => p.kill(), 30_000);
    p.on("error", (e) => {
      clearTimeout(t);
      reject(new Error(`Windows couldn't do it: ${e.message}`));
    });
    p.on("close", (code) => {
      clearTimeout(t);
      const v = out.trim();
      code === 0 && /^[A-Za-z0-9+/=]+$/.test(v) && v.length ? resolve(v) : reject(new Error(`Windows couldn't ${what}.`));
    });
    p.stdin.end(input);
  });
}

/** Encrypt: returns the protected bytes, base64. */
export async function protect(plain: string): Promise<string> {
  const ps = "Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); $p=[Security.Cryptography.ProtectedData]::Protect($b,$null,'CurrentUser'); [Console]::Out.Write([Convert]::ToBase64String($p))";
  const v = await run(ps, Buffer.from(plain, "utf8").toString("base64"), "encrypt it");
  if (v.length < 40) throw new Error("Windows couldn't encrypt it.");
  return v;
}

/** Decrypt what `protect` made on this machine, under this Windows account. */
export async function unprotect(secret: string): Promise<string> {
  if (!/^[A-Za-z0-9+/=]{40,}$/.test(secret)) throw new Error("The saved secret is damaged: save it again.");
  const ps = "Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); $p=[Security.Cryptography.ProtectedData]::Unprotect($b,$null,'CurrentUser'); [Console]::Out.Write([Convert]::ToBase64String($p))";
  return Buffer.from(await run(ps, secret, "decrypt the saved secret (it was saved under another Windows account or machine)"), "base64").toString("utf8");
}
