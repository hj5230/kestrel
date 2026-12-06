// Rewrites the vertical metrics of the bundled Google Sans faces so their capitals centre in a line box.
// The stock ascent (0.965em) and descent (0.285em) put the middle of the capitals above the middle of the line,
// so text sat high in buttons and rows. CSS ascent-override would fix it, but WebKit (the app's WKWebView) ignores
// it, so the fonts themselves carry the new numbers: the same 1.25em in total, split 1.0 / 0.25, line gap 0.
// Only hhea and OS/2 change; WOFF2 stores both untransformed, so the brotli stream is unpacked, patched and repacked.
// Run: bun scripts/center-fonts.ts — writes src/assets/fonts/*.woff2 from node_modules.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const ASCENT = 1.0;
const DESCENT = 0.25;
const FONTS = [
  "@fontsource-variable/google-sans-flex/files/google-sans-flex-latin-opsz-normal.woff2",
  "@fontsource-variable/google-sans-flex/files/google-sans-flex-latin-ext-opsz-normal.woff2",
  "@fontsource-variable/google-sans-code/files/google-sans-code-latin-wght-normal.woff2",
  "@fontsource-variable/google-sans-code/files/google-sans-code-latin-ext-wght-normal.woff2",
];
const KNOWN_TAGS = ["cmap", "head", "hhea", "hmtx", "maxp", "name", "OS/2", "post", "cvt ", "fpgm", "glyf", "loca", "prep", "CFF ", "VORG", "EBDT", "EBLC", "gasp", "hdmx", "kern", "LTSH", "PCLT", "VDMX", "vhea", "vmtx", "BASE", "GDEF", "GPOS", "GSUB", "EBSC", "JSTF", "MATH", "CBDT", "CBLC", "COLR", "CPAL", "SVG ", "sbix", "acnt", "avar", "bdat", "bloc", "bsln", "cvar", "fdsc", "feat", "fmtx", "fvar", "gvar", "hsty", "just", "lcar", "mort", "morx", "opbd", "prop", "trak", "Zapf", "Silf", "Glat", "Gloc", "Feat", "Sill"];

function base128(buf: Buffer, at: { pos: number }): number {
  let value = 0;
  for (let i = 0; i < 5; i++) {
    const byte = buf[at.pos++]!;
    value = value * 128 + (byte & 0x7f);
    if (!(byte & 0x80)) return value;
  }
  throw new Error("bad UIntBase128");
}

// The metrics MVAR varies along the font's axes. Varied line metrics (hasc, hdsc, hlgp, hcla, hcld) would undo the patch.
function mvarTags(stream: Buffer, mvar?: { offset: number }): string {
  if (!mvar) return "";
  const size = stream.readUInt16BE(mvar.offset + 6), count = stream.readUInt16BE(mvar.offset + 8);
  const tags = Array.from({ length: count }, (_, i) => stream.toString("latin1", mvar.offset + 12 + i * size, mvar.offset + 16 + i * size));
  return `, MVAR ${tags.join(" ")}`;
}

function patch(file: Buffer): { out: Buffer; before: string } {
  if (file.toString("latin1", 0, 4) !== "wOF2") throw new Error("not a WOFF2 file");
  if (file.readUInt32BE(28) || file.readUInt32BE(40)) throw new Error("metadata or private blocks are not handled");
  const numTables = file.readUInt16BE(12);
  const compressedSize = file.readUInt32BE(20);
  const at = { pos: 48 };
  const tables = new Map<string, { offset: number; length: number }>();
  let offset = 0;
  for (let i = 0; i < numTables; i++) {
    const flags = file[at.pos++]!;
    const index = flags & 0x3f;
    const tag = index === 63 ? file.toString("latin1", at.pos, (at.pos += 4)) : KNOWN_TAGS[index]!;
    const version = flags >> 6;
    const origLength = base128(file, at);
    // glyf and loca are transformed at version 0; every other table at a non-zero version.
    const transformed = tag === "glyf" || tag === "loca" ? version === 0 : version !== 0;
    const length = transformed ? base128(file, at) : origLength;
    tables.set(tag, { offset, length });
    offset += length;
  }
  const stream = zlib.brotliDecompressSync(file.subarray(at.pos, at.pos + compressedSize));
  if (stream.length !== offset) throw new Error(`table lengths ${offset} != stream ${stream.length}`);
  const head = tables.get("head"), hhea = tables.get("hhea"), os2 = tables.get("OS/2");
  if (!head || !hhea || !os2) throw new Error("missing head, hhea or OS/2");
  const upm = stream.readUInt16BE(head.offset + 18);
  const before = `upm ${upm}, hhea ${stream.readInt16BE(hhea.offset + 4)}/${stream.readInt16BE(hhea.offset + 6)}/${stream.readInt16BE(hhea.offset + 8)}`
    + `, typo ${stream.readInt16BE(os2.offset + 68)}/${stream.readInt16BE(os2.offset + 70)}, win ${stream.readUInt16BE(os2.offset + 74)}/${stream.readUInt16BE(os2.offset + 76)}`
    + mvarTags(stream, tables.get("MVAR"));
  const asc = Math.round(upm * ASCENT), desc = Math.round(upm * DESCENT);
  stream.writeInt16BE(asc, hhea.offset + 4);
  stream.writeInt16BE(-desc, hhea.offset + 6);
  stream.writeInt16BE(0, hhea.offset + 8);
  stream.writeInt16BE(asc, os2.offset + 68);
  stream.writeInt16BE(-desc, os2.offset + 70);
  stream.writeInt16BE(0, os2.offset + 72);
  stream.writeUInt16BE(asc, os2.offset + 74);
  stream.writeUInt16BE(desc, os2.offset + 76);
  const packed = zlib.brotliCompressSync(stream, {
    params: { [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_FONT, [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: stream.length },
  });
  const pad = (4 - ((at.pos + packed.length) % 4)) % 4;
  const out = Buffer.concat([file.subarray(0, at.pos), packed, Buffer.alloc(pad)]);
  out.writeUInt32BE(out.length, 8);
  out.writeUInt32BE(packed.length, 20);
  return { out, before };
}

const root = path.join(import.meta.dir, "..");
const dest = path.join(root, "src/assets/fonts");
fs.mkdirSync(dest, { recursive: true });
for (const font of FONTS) {
  const { out, before } = patch(fs.readFileSync(path.join(root, "node_modules", font)));
  const target = path.join(dest, path.basename(font));
  fs.writeFileSync(target, out);
  console.log(`${path.basename(font)}: ${before} -> ${ASCENT}/${DESCENT}em`);
}
