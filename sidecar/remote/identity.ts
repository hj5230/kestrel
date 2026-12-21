// How phones find and trust this computer: its self-signed certificate and fingerprint, the addresses offered for
// pairing (LAN and Tailscale, never the proxy's fake IPs), and the name shown on the phone.
import { spawnSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { tailscaleStatus } from "../tailscale";
import { dataDir } from "../remote";
import { generateSelfSignedCert } from "./x509";

export function certPaths() {
  const dir = path.join(dataDir, "remote");
  return { dir, cert: path.join(dir, "cert.pem"), key: path.join(dir, "key.pem") };
}

export function ensureCertificate() {
  const p = certPaths();
  if (fs.existsSync(p.cert) && fs.existsSync(p.key)) return p;
  fs.mkdirSync(p.dir, { recursive: true, mode: 0o700 });
  const { certPem, keyPem } = generateSelfSignedCert("Kestrel", "kestrel.local");
  fs.writeFileSync(p.key, keyPem, { mode: 0o600 });
  fs.writeFileSync(p.cert, certPem, { mode: 0o644 });
  return p;
}

export function fingerprint(): string {
  const { cert } = certPaths();
  if (!fs.existsSync(cert)) return "";
  return new X509Certificate(fs.readFileSync(cert)).fingerprint256.replace(/:/g, "").toLowerCase();
}

export const octets = (ip: string) => ip.split(".").map(Number);

export const isTailscale = (ip: string) => {
  const [a, b] = octets(ip);
  return a === 100 && b >= 64 && b <= 127;
};

// 198.18.0.0/15 is what proxy apps (Clash, Surge…) put on their TUN interface; unreachable from a phone.
export const isProxyTun = (ip: string) => {
  const [a, b] = octets(ip);
  return a === 198 && (b === 18 || b === 19);
};

/** Addresses the phone can try, most likely first: LAN IPs, then the tailnet, then names. */
export function candidateHosts(): string[] {
  const lan: string[] = [];
  const tailnet: string[] = [];
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family !== "IPv4" || a.internal || a.address.startsWith("169.254.") || isProxyTun(a.address)) continue;
      (isTailscale(a.address) ? tailnet : lan).push(a.address);
    }
  }
  const ts = tailscaleStatus();
  const names: string[] = [];
  if (ts.dnsName) names.push(ts.dnsName);
  const host = os.hostname();
  if (host) names.push(host.endsWith(".local") ? host : `${host}.local`);
  return [...new Set([...lan, ...ts.ips, ...tailnet, ...names])];
}

export let cachedName: { at: number; name: string } | null = null;

export function serverName(): string {
  if (cachedName && Date.now() - cachedName.at < 60_000) return cachedName.name;
  let name = "";
  if (process.platform === "darwin") {
    name = spawnSync("scutil", ["--get", "ComputerName"], { encoding: "utf8", timeout: 1000 }).stdout?.trim() ?? "";
  } else if (process.platform === "win32") {
    name = process.env.COMPUTERNAME?.trim() ?? "";
  }
  name ||= os.hostname().replace(/\.local$/, "");
  cachedName = { at: Date.now(), name };
  return name;
}
