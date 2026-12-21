import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { collapseHome, expandHome, HOME, shellArgs, which } from "./env";
import { GIT_DIR, GIT_HOOKS } from "./permissions/paths";
import { generateSelfSignedCert } from "./remote/x509";
import { basename, folderName, shortPath } from "../src/lib/format";

describe("cross-platform & Windows support", () => {
  test("pure-crypto X.509 v3 certificate parses, serves TLS and includes required v3 extensions", async () => {
    const { certPem, keyPem } = generateSelfSignedCert("Kestrel", "kestrel.local");
    const x509 = new X509Certificate(certPem);
    expect(x509.subject).toContain("CN=Kestrel");
    expect(x509.issuer).toContain("CN=Kestrel");
    expect(x509.ca).toBe(false);
    expect(x509.subjectAltName).toContain("DNS:kestrel.local");
    expect(x509.verify(x509.publicKey)).toBe(true);
    expect(x509.fingerprint256.replace(/:/g, "")).toMatch(/^[0-9A-F]{64}$/i);

    // Verify Bun's BoringSSL TLS stack accepts the generated cert & key pair over an actual HTTPS handshake.
    const srv = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      tls: { cert: certPem, key: keyPem },
      fetch: () => new Response("tls-ok"),
    });
    try {
      const res = await fetch(`https://127.0.0.1:${srv.port}/`, { tls: { rejectUnauthorized: false } });
      expect(await res.text()).toBe("tls-ok");
    } finally {
      srv.stop(true);
    }

    // When openssl is installed on the host, verify strict X.509 v3 extension structure too.
    const openssl = which("openssl");
    if (openssl) {
      const tmp = path.join(os.tmpdir(), `kestrel-x509-${crypto.randomUUID()}.pem`);
      try {
        fs.writeFileSync(tmp, certPem);
        const r = spawnSync(openssl, ["x509", "-in", tmp, "-noout", "-text"], { encoding: "utf8" });
        expect(r.status).toBe(0);
        expect(r.stdout).toContain("Version: 3");
        expect(r.stdout).toContain("CA:FALSE");
        expect(r.stdout).toContain("Digital Signature");
        expect(r.stdout).toContain("TLS Web Server Authentication");
        expect(r.stdout).toContain("DNS:kestrel.local");
      } finally {
        fs.rmSync(tmp, { force: true });
      }
    }
  });

  test("GIT_DIR and GIT_HOOKS match both Unix forward slashes and Windows backslashes", () => {
    expect(GIT_DIR.test("C:\\Users\\dev\\repo\\.git\\HEAD")).toBe(true);
    expect(GIT_DIR.test(".git\\index")).toBe(true);
    expect(GIT_DIR.test("/Users/dev/repo/.git/HEAD")).toBe(true);
    expect(GIT_DIR.test("C:\\Users\\dev\\repo\\.github\\workflows\\ci.yml")).toBe(false);

    expect(GIT_HOOKS.test("C:\\Users\\dev\\repo\\.git\\hooks\\pre-commit")).toBe(true);
    expect(GIT_HOOKS.test("C:\\Users\\dev\\repo\\.git\\config")).toBe(true);
    expect(GIT_HOOKS.test("C:\\Users\\dev\\repo\\.husky\\pre-commit")).toBe(true);
    expect(GIT_HOOKS.test(".git/hooks/post-checkout")).toBe(true);
    expect(GIT_HOOKS.test("C:\\Users\\dev\\repo\\src\\config.ts")).toBe(false);
  });

  test("expandHome, collapseHome and shellArgs handle POSIX and Windows conventions", () => {
    expect(expandHome("~")).toBe(HOME);
    expect(expandHome("~/projects/app")).toBe(path.join(HOME, "projects/app"));
    expect(expandHome("~\\projects\\app")).toBe(path.join(HOME, "projects\\app"));
    expect(collapseHome(path.join(HOME, "projects"))).toBe(`~${path.sep}projects`);

    expect(shellArgs("/bin/zsh", "git status")).toEqual(["-c", "git status"]);
    expect(shellArgs("C:\\Program Files\\Git\\bin\\bash.exe", "git status")).toEqual(["-c", "git status"]);
    expect(shellArgs("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", "Get-Location")).toEqual([
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Get-Location",
    ]);
    expect(shellArgs("pwsh.exe", "dir")).toEqual(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", "dir"]);
    expect(shellArgs("C:\\Windows\\System32\\cmd.exe", "dir")).toEqual(["/d", "/s", "/c", "dir"]);
  });

  test("which resolves binaries from a custom PATH directory", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kestrel-which-"));
    try {
      const name = process.platform === "win32" ? "mytool.cmd" : "mytool";
      const target = path.join(dir, name);
      fs.writeFileSync(target, process.platform === "win32" ? "@echo off\r\necho ok\r\n" : "#!/bin/sh\necho ok\n", { mode: 0o755 });
      expect(which("mytool", dir)).toBe(target);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test("frontend path formatting helpers handle Windows drive paths and backslashes", () => {
    expect(shortPath("C:\\Users\\Alice\\Code\\kestrel", "C:\\Users\\Alice")).toBe("~\\Code\\kestrel");
    expect(shortPath("c:\\users\\alice\\Code\\kestrel", "C:\\Users\\Alice")).toBe("~\\Code\\kestrel");
    expect(shortPath("C:\\Users\\Alice2\\Code", "C:\\Users\\Alice")).toBe("C:\\Users\\Alice2\\Code");
    expect(shortPath("/Users/alice/Code/kestrel", "/Users/alice")).toBe("~/Code/kestrel");

    expect(basename("C:\\Users\\Alice\\Code\\kestrel")).toBe("kestrel");
    expect(basename("D:\\Legacy_phones\\Camera\\")).toBe("Camera");
    expect(basename("C:\\")).toBe("C:\\");

    expect(folderName("C:\\Users\\Alice", "C:\\Users\\Alice")).toBe("Alice");
    expect(folderName("c:\\users\\alice\\", "C:\\Users\\Alice")).toBe("Alice");
    expect(folderName("C:\\Users\\Alice\\Code\\kestrel", "C:\\Users\\Alice")).toBe("kestrel");
  });
});
