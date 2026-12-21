// Pure node:crypto X.509 v3 self-signed ECDSA P-256 certificate generator.
// Avoids relying on an external `openssl` executable (absent on stock Windows) while producing strict
// RFC 5280 / DER certificates accepted by BoringSSL (Bun) and rustls/webpki (mobile pinned TLS).
import { generateKeyPairSync, randomBytes, sign, X509Certificate } from "node:crypto";

function derLen(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n]);
  if (n < 0x100) return Buffer.from([0x81, n]);
  if (n < 0x10000) return Buffer.from([0x82, (n >> 8) & 0xff, n & 0xff]);
  return Buffer.from([0x83, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]);
}

const tlv = (tag: number, body: Uint8Array): Buffer => Buffer.concat([Buffer.from([tag]), derLen(body.length), body]);
const seq = (...items: Uint8Array[]): Buffer => tlv(0x30, Buffer.concat(items));
const set = (...items: Uint8Array[]): Buffer => tlv(0x31, Buffer.concat(items));
const oid = (bytes: number[]): Buffer => tlv(0x06, Uint8Array.from(bytes));

function derInt(raw: Uint8Array): Buffer {
  let i = 0;
  while (i < raw.length - 1 && raw[i] === 0) i++;
  const trimmed = raw.subarray(i);
  const body = (trimmed[0]! & 0x80) !== 0 ? Buffer.concat([Buffer.from([0x00]), trimmed]) : trimmed;
  return tlv(0x02, body);
}

function derTime(d: Date): Buffer {
  const pad = (n: number) => String(n).padStart(2, "0");
  const y = d.getUTCFullYear();
  const rest = `${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
  // RFC 5280 §4.1.2.5: UTCTime through 2049, GeneralizedTime from 2050 onward.
  if (y < 2050) return tlv(0x17, Buffer.from(`${pad(y % 100)}${rest}`, "ascii"));
  return tlv(0x18, Buffer.from(`${y}${rest}`, "ascii"));
}

function ext(oidBytes: number[], critical: boolean, value: Uint8Array): Buffer {
  return critical
    ? seq(oid(oidBytes), tlv(0x01, Uint8Array.from([0xff])), tlv(0x04, value))
    : seq(oid(oidBytes), tlv(0x04, value));
}

function toPem(label: string, der: Uint8Array): string {
  const lines = Buffer.from(der).toString("base64").match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
}

export function generateSelfSignedCert(cn = "Kestrel", dnsName = "kestrel.local"): { certPem: string; keyPem: string } {
  // PKCS#8 EC P-256 key: accepted by both Bun's BoringSSL TLS server and rustls ECDSA-P256-SHA256.
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const keyPem = privateKey.export({ type: "pkcs8", format: "pem" }) as string;
  const spki = publicKey.export({ type: "spki", format: "der" });

  const serial = randomBytes(16);
  serial[0] = (serial[0]! & 0x7f) | 0x01; // positive, non-zero

  // ecdsa-with-SHA256 (1.2.840.10045.4.3.2) — RFC 5758 §3.2 forbids trailing NULL parameters.
  const sigAlg = seq(oid([0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02]));
  // Name: RDNSequence { RelativeDistinguishedName { AttributeTypeAndValue { commonName (2.5.4.3), UTF8String } } }
  const name = seq(set(seq(oid([0x55, 0x04, 0x03]), tlv(0x0c, Buffer.from(cn, "utf8")))));

  const now = Date.now();
  const validity = seq(derTime(new Date(now - 86_400_000)), derTime(new Date(now + 3650 * 86_400_000)));

  // Canonical DER for BasicConstraints { cA: FALSE } is an empty SEQUENCE (DEFAULT FALSE omitted per X.690 §11.5).
  const basicConstraints = ext([0x55, 0x1d, 0x13], true, seq());
  // KeyUsage: digitalSignature (bit 0 -> 0x80 with 7 unused trailing bits).
  const keyUsage = ext([0x55, 0x1d, 0x0f], true, tlv(0x03, Uint8Array.from([0x07, 0x80])));
  // ExtendedKeyUsage: id-kp-serverAuth (1.3.6.1.5.5.7.3.1).
  const extKeyUsage = ext([0x55, 0x1d, 0x25], false, seq(oid([0x2b, 0x06, 0x01, 0x05, 0x05, 0x07, 0x03, 0x01])));
  // SubjectAltName: GeneralNames { dNSName [2] IMPLICIT IA5String }.
  const subjectAltName = ext([0x55, 0x1d, 0x11], false, seq(tlv(0x82, Buffer.from(dnsName, "ascii"))));

  const tbs = seq(
    tlv(0xa0, derInt(Uint8Array.from([2]))), // version: v3 (2)
    derInt(serial),
    sigAlg,
    name,
    validity,
    name,
    spki,
    tlv(0xa3, seq(basicConstraints, keyUsage, extKeyUsage, subjectAltName)),
  );

  const signature = sign("sha256", tbs, privateKey);
  const certDer = seq(tbs, sigAlg, tlv(0x03, Buffer.concat([Buffer.from([0x00]), signature])));
  const certPem = toPem("CERTIFICATE", certDer);

  // Sanity-check parse with OpenSSL/BoringSSL X509Certificate before returning.
  new X509Certificate(certPem);
  return { certPem, keyPem };
}
