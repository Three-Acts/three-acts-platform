/**
 * Removes what a photo or video says about the person who took it, without
 * touching the picture: only the parts around the compressed data change, so
 * nothing is encoded again. Works on bytes, for the browser and the API alike.
 *
 * Goes: place, date and time, camera, lens, phone, serial numbers, names,
 * captions, editing software, editing history and embedded previews, which can
 * show a picture as it was before it was cropped.
 *
 * Stays: rotation, colour profile, animation, and the photographer's copyright
 * line, credit line, link to the licence and AI label, which Google Images reads.
 *
 * Throws when a photo or video can't be read, since its place would go public.
 * Any other file comes back as it was.
 */
export function removePhotoDetails(file: Uint8Array): Uint8Array {
  try {
    const clean = cleaner(file)?.(file);
    return clean && !same(clean, file) ? clean : file;
  } catch {
    throw new Error("This photo or video is damaged, so its location and names can’t be removed. Open it, save a new copy and upload that.");
  }
}

function cleaner(file: Uint8Array) {
  if (file[0] === 0xff && file[1] === 0xd8 && file[2] === 0xff) return cleanJpeg;
  if (text(file, 0, 8) === "\x89PNG\r\n\x1a\n") return cleanPng;
  if (text(file, 0, 4) === "RIFF" && text(file, 8, 4) === "WEBP") return cleanWebp;
  if (/^GIF8[79]a$/.test(text(file, 0, 6))) return cleanGif;
  // HEIC, AVIF, MP4 and MOV. An audio file keeps its title and artist, and a RAW photo stays as it is.
  // Text can hold the words free, skip and wide there too, but never starts with a zero byte.
  const box = text(file, 4, 4);
  if ((["ftyp", "moov", "mdat"].includes(box) || file[0] === 0 && ["wide", "free", "skip"].includes(box)) && !/^(?:M4[AB]|crx)/.test(text(file, 8, 4))) return cleanMedia;
}

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const latin = (bytes: Uint8Array) => { let out = ""; for (const byte of bytes) out += String.fromCharCode(byte); return out; };
const text = (file: Uint8Array, start: number, length: number) => latin(file.subarray(start, start + length));
const bytesOf = (value: string) => Uint8Array.from(value, char => char.charCodeAt(0));
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, index) => byte === b[index]);

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((total, { length }) => total + length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

function numbers(size: 2 | 4, little: boolean, ...values: number[]): Uint8Array {
  const out = new Uint8Array(size * values.length);
  values.forEach((value, index) => size === 2 ? view(out).setUint16(index * 2, value, little) : view(out).setUint32(index * 4, value, little));
  return out;
}

// EXIF ---------------------------------------------------------------------

const ORIENTATION = 0x0112;
const COPYRIGHT = 0x8298;
/** Longer than any copyright or credit line. It bounds the work on a file made to be slow. */
const LONGEST_LINE = 2000;

/** The same EXIF block with only the rotation and copyright line. Null when it had neither. */
function cleanExif(tiff: Uint8Array): Uint8Array | null {
  const order = text(tiff, 0, 2);
  if (order !== "II" && order !== "MM" || tiff.length < 8) return null;
  const data = view(tiff);
  const little = order === "II";
  const start = data.getUint32(4, little);
  let orientation = 1;
  let copyright: Uint8Array | undefined;
  const entries = start + 2 <= tiff.length ? data.getUint16(start, little) : 0;
  for (let index = 0; index < entries; index += 1) {
    const entry = start + 2 + index * 12;
    // Whatever a damaged block still says is enough. The rest is dropped with it.
    if (entry + 12 > tiff.length) break;
    const tag = data.getUint16(entry, little);
    if (tag === ORIENTATION) orientation = data.getUint16(entry + 8, little);
    if (tag === COPYRIGHT && !copyright && data.getUint16(entry + 2, little) === 2) {
      const length = Math.min(data.getUint32(entry + 4, little), LONGEST_LINE);
      const from = length > 4 ? data.getUint32(entry + 8, little) : entry + 8;
      copyright = tiff.slice(from, from + length);
    }
  }
  if (!copyright || !/[^\0\s]/.test(latin(copyright))) copyright = new Uint8Array();
  const turned = orientation > 1 && orientation <= 8;
  if (!turned && !copyright.length) return null;
  const count = Number(turned) + Number(copyright.length > 0);
  const after = 8 + 2 + count * 12 + 4;
  // A value of up to four bytes sits in the entry itself.
  const inline = new Uint8Array(4);
  if (copyright.length > 4) inline.set(numbers(4, true, after)); else inline.set(copyright);
  return join([
    bytesOf("II*\0"), numbers(4, true, 8), numbers(2, true, count),
    ...(turned ? [numbers(2, true, ORIENTATION, 3), numbers(4, true, 1), numbers(2, true, orientation, 0)] : []),
    ...(copyright.length ? [numbers(2, true, COPYRIGHT, 2), numbers(4, true, copyright.length), inline] : []),
    numbers(4, true, 0), ...(copyright.length > 4 ? [copyright] : [])
  ]);
}

// XMP ----------------------------------------------------------------------

const RIGHTS = {
  dc: ["http://purl.org/dc/elements/1.1/", "rights"],
  photoshop: ["http://ns.adobe.com/photoshop/1.0/", "Credit"],
  xmpRights: ["http://ns.adobe.com/xap/1.0/rights/", "WebStatement"],
  Iptc4xmpExt: ["http://iptc.org/std/Iptc4xmpExt/2008-02-29/", "DigitalSourceType"]
} as const;

/** A property's text, written as an element or an attribute. Reads forward only, so a hostile packet can't slow it down. */
function readXmp(xmp: string, name: string): string {
  const open = xmp.indexOf(`<${name}`);
  const close = open < 0 ? -1 : xmp.indexOf(`</${name}>`, open);
  if (close > 0) return xmp.slice(xmp.indexOf(">", open) + 1, close).replace(/<[^<>]*>/g, " ").trim();
  const attribute = new RegExp(`\\s${name}=["']`).exec(xmp);
  if (!attribute) return "";
  const from = attribute.index + attribute[0].length;
  return xmp.slice(from, Math.max(from, xmp.indexOf(xmp[from - 1], from))).trim();
}

/** The same XMP packet with only the photographer's rights and the AI label. Null when it had none. */
function cleanXmp(packet: Uint8Array): Uint8Array | null {
  const xmp = latin(packet);
  const found = Object.entries(RIGHTS).flatMap(([prefix, [namespace, name]]) => {
    const value = readXmp(xmp, `${prefix}:${name}`);
    if (!value || value.length > LONGEST_LINE) return [];
    const written = prefix === "dc" ? `<rdf:Alt><rdf:li xml:lang="x-default">${value}</rdf:li></rdf:Alt>` : value;
    return [{ namespace: ` xmlns:${prefix}="${namespace}"`, element: `<${prefix}:${name}>${written}</${prefix}:${name}>` }];
  });
  if (!found.length) return null;
  return bytesOf(`<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">` +
    `<rdf:Description rdf:about=""${found.map(({ namespace }) => namespace).join("")}>${found.map(({ element }) => element).join("")}</rdf:Description></rdf:RDF></x:xmpmeta>`);
}

// IPTC, inside a Photoshop block ---------------------------------------------

/** The same Photoshop block with only the credit and copyright lines. Null when it had neither. */
function cleanPhotoshop(block: Uint8Array): Uint8Array | null {
  const data = view(block);
  const kept: Uint8Array[] = [];
  let lines = 0;
  for (let at = 14; at + 12 <= block.length && text(block, at, 4) === "8BIM";) {
    const id = data.getUint16(at + 4);
    const name = 1 + block[at + 6];
    const size = at + 6 + name + name % 2;
    const from = size + 4;
    const to = from + data.getUint32(size);
    for (let line = from; id === 0x0404 && line + 5 <= to && block[line] === 0x1c;) {
      const length = data.getUint16(line + 3);
      if (length > 0x7fff) break;
      const [record, field] = [block[line + 1], block[line + 2]];
      const rights = record === 2 && (field === 110 || field === 116);
      // 1:90 says which alphabet the lines are in.
      if (rights || (record === 1 && field === 90)) kept.push(block.subarray(line, line + 5 + length));
      if (rights) lines += 1;
      line += 5 + length;
    }
    at = to + (to - from) % 2;
  }
  if (!lines) return null;
  const iptc = join(kept);
  return join([bytesOf("Photoshop 3.0\x008BIM\x04\x04\0\0"), numbers(4, false, iptc.length), iptc, new Uint8Array(iptc.length % 2)]);
}

// JPEG ---------------------------------------------------------------------

const EXIF = "Exif\0\0";
const XMP = "http://ns.adobe.com/xap/1.0/\0";

function cleanJpeg(file: Uint8Array): Uint8Array {
  const parts = [file.subarray(0, 2)];
  const data = view(file);
  const segment = (marker: number, ...body: Uint8Array[]) => {
    const content = join(body);
    parts.push(Uint8Array.of(0xff, marker), numbers(2, false, content.length + 2), content);
  };
  let at = 2;
  let picture = false;
  while (at + 4 <= file.length) {
    // Stray bytes between segments are skipped, as any viewer does.
    if (file[at] !== 0xff || !file[at + 1]) { at += 1; continue; }
    const marker = file[at + 1];
    if (marker === 0xff) { at += 1; continue; }
    // Phones put more after the end: a short video, or the picture before editing.
    if (marker === 0xd9) break;
    const end = at + 2 + data.getUint16(at + 2);
    if (end > file.length) throw new Error("A JPEG segment is cut short");
    const body = file.subarray(at + 4, end);
    const starts = (name: string) => text(body, 0, name.length) === name;
    if (marker === 0xe0 && starts("JFIF\0")) segment(marker, body.subarray(0, 12), new Uint8Array(2));
    else if (marker === 0xe1 && starts(EXIF)) {
      const exif = cleanExif(body.subarray(6));
      if (exif) segment(marker, bytesOf(EXIF), exif);
    } else if (marker === 0xe1 && starts(XMP)) {
      const xmp = cleanXmp(body.subarray(XMP.length));
      if (xmp) segment(marker, bytesOf(XMP), xmp);
    } else if (marker === 0xed && starts("Photoshop 3.0\0")) {
      const rights = cleanPhotoshop(body);
      if (rights) segment(marker, rights);
    } else if ((marker < 0xe0 || marker > 0xef) && marker !== 0xfe || marker === 0xe2 && starts("ICC_PROFILE\0") || marker === 0xee && starts("Adobe")) {
      parts.push(file.subarray(at, end));
    }
    at = end;
    if (marker !== 0xda) continue;
    picture = true;
    // The picture itself runs to the next marker. 00 and the restart markers belong to it.
    while (at < file.length && !(file[at] === 0xff && file[at + 1] !== 0 && file[at + 1] !== 0xff && !(file[at + 1] >= 0xd0 && file[at + 1] <= 0xd7))) at += 1;
    parts.push(file.subarray(end, at));
  }
  if (!picture) throw new Error("No picture");
  parts.push(Uint8Array.of(0xff, 0xd9));
  return join(parts);
}

// PNG ----------------------------------------------------------------------

const crcTable = Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function cleanPng(file: Uint8Array): Uint8Array {
  const parts = [file.subarray(0, 8)];
  const data = view(file);
  const chunk = (type: string, body: Uint8Array) => {
    const content = join([bytesOf(type), body]);
    const crc = content.reduce((value, byte) => crcTable[(value ^ byte) & 255] ^ (value >>> 8), 0xffffffff);
    parts.push(numbers(4, false, body.length), content, numbers(4, false, ~crc >>> 0));
  };
  for (let at = 8; at + 12 <= file.length;) {
    const length = data.getUint32(at);
    const end = at + 12 + length;
    if (end > file.length) throw new Error("A PNG chunk is cut short");
    const type = text(file, at + 4, 4);
    const body = file.subarray(at + 8, at + 8 + length);
    if (type === "eXIf") {
      const exif = cleanExif(body);
      if (exif) chunk(type, exif);
    } else if (type === "iTXt" && text(body, 0, 18) === "XML:com.adobe.xmp\0") {
      // Compressed packets are rare. One is dropped whole.
      const xmp = body[18] === 0 ? cleanXmp(body) : null;
      if (xmp) chunk(type, join([bytesOf("XML:com.adobe.xmp\0\0\0\0\0"), xmp]));
    } else if (!["tEXt", "zTXt", "iTXt", "tIME", "caBX"].includes(type) || /^Copyright\0/.test(text(body, 0, 10))) {
      parts.push(file.subarray(at, end));
    }
    if (type === "IEND") break;
    at = end;
  }
  return join(parts);
}

// WebP ---------------------------------------------------------------------

function cleanWebp(file: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [];
  const data = view(file);
  let header: Uint8Array | undefined;
  let flags = 0;
  const chunk = (type: string, body: Uint8Array) => parts.push(bytesOf(type), numbers(4, true, body.length), body, new Uint8Array(body.length % 2));
  // Whatever follows the picture is left behind.
  const end = Math.min(file.length, data.getUint32(4, true) + 8);
  for (let at = 12; at + 8 <= end;) {
    const type = text(file, at, 4);
    const length = data.getUint32(at + 4, true);
    const body = file.subarray(at + 8, at + 8 + length);
    if (body.length < length) throw new Error("A WebP chunk is cut short");
    if (type === "EXIF") {
      const exif = cleanExif(text(body, 0, 6) === EXIF ? body.subarray(6) : body);
      if (exif) { chunk(type, exif); flags |= 8; }
    } else if (type === "XMP ") {
      const xmp = cleanXmp(body);
      if (xmp) { chunk(type, xmp); flags |= 4; }
    } else if (["VP8 ", "VP8L", "VP8X", "ALPH", "ANIM", "ANMF", "ICCP"].includes(type)) {
      const copy = type === "VP8X" ? header = body.slice() : body;
      chunk(type, copy);
    }
    at += 8 + length + length % 2;
  }
  if (header) header[0] = header[0] & ~12 | flags;
  const content = join(parts);
  return join([bytesOf("RIFF"), numbers(4, true, content.length + 4), bytesOf("WEBP"), content]);
}

// GIF ----------------------------------------------------------------------

function cleanGif(file: Uint8Array): Uint8Array {
  const colours = (flags: number) => flags & 0x80 ? 3 << (flags & 7) + 1 : 0;
  const blocks = (at: number) => { while (file[at]) at += file[at] + 1; return at + 1; };
  let at = 13 + colours(file[10]);
  const parts = [file.subarray(0, at)];
  while (at < file.length && file[at] !== 0x3b) {
    let end: number;
    let keep = true;
    if (file[at] === 0x2c) end = blocks(at + 11 + colours(file[at + 9]));
    else if (file[at] === 0x21) {
      end = blocks(at + 2);
      // Timing, looping and the colour profile. Programs put names in any other block.
      keep = file[at + 1] === 0xf9 || file[at + 1] === 0xff && ["NETSCAPE2.0", "ANIMEXTS1.0", "ICCRGBG1012"].includes(text(file, at + 3, 11));
    } else throw new Error("Not a GIF block");
    if (end > file.length) throw new Error("A GIF block is cut short");
    if (keep) parts.push(file.subarray(at, end));
    at = end;
  }
  parts.push(Uint8Array.of(0x3b));
  return join(parts);
}

// HEIC, AVIF, MP4 and MOV ----------------------------------------------------

type Box = { type: string; at: number; body: number; end: number };

/**
 * These files hold addresses of their own data, so nothing may move. What goes
 * is overwritten where it is.
 */
function cleanMedia(original: Uint8Array): Uint8Array {
  const file = original.slice();
  const data = view(file);
  const long = (at: number) => data.getUint32(at) * 2 ** 32 + data.getUint32(at + 4);

  function boxes(from: number, to: number): Box[] {
    const found: Box[] = [];
    for (let at = from; at + 8 <= to;) {
      const size = data.getUint32(at);
      const end = size === 0 ? to : at + (size === 1 ? long(at + 8) : size);
      if (end < at + 8 || end > to) throw new Error("A box is cut short");
      found.push({ type: text(file, at + 4, 4), at, body: at + (size === 1 ? 16 : 8), end });
      at = end;
    }
    return found;
  }
  const inside = (box: Box | undefined, ...path: string[]): Box | undefined =>
    path.reduce<Box | undefined>((parent, type) => parent && boxes(parent.body, parent.end).find(child => child.type === type), box);
  const blank = ({ at, body, end }: Box) => { file.set(bytesOf("free"), at + 4); file.fill(0, body, end); };

  function overwrite(ranges: [number, number][], content: Uint8Array | null, filler: number) {
    const room = ranges.reduce((total, [from, to]) => total + to - from, 0);
    let rest = content && content.length <= room ? content : new Uint8Array();
    for (const [from, to] of ranges) {
      file.fill(filler, from, to);
      file.set(rest.subarray(0, to - from), from);
      rest = rest.subarray(to - from);
    }
  }

  /** A still picture keeps its EXIF and XMP as items. Rotation and colour are properties, elsewhere. */
  function cleanItems(meta: Box) {
    const children = boxes(meta.body + 4, meta.end);
    const list = children.find(({ type }) => type === "iinf");
    const places = children.find(({ type }) => type === "iloc");
    // A film can hold a block of its own here, in which some cameras write their model and serial number.
    if (!list || !places || !children.some(({ type }) => type === "pitm")) return blank(meta);
    const kinds = new Map<number, "exif" | "xmp">();
    for (const { type, body, end } of boxes(list.body + (file[list.body] ? 8 : 6), list.end)) {
      if (type !== "infe" || file[body] < 2) continue;
      const wide = file[body] === 3;
      const kind = body + 4 + (wide ? 4 : 2) + 2;
      const name = text(file, kind, 4);
      const id = wide ? data.getUint32(body + 4) : data.getUint16(body + 4);
      if (name === "Exif") kinds.set(id, "exif");
      else if (name === "mime" && text(file, kind, end - kind).includes("application/rdf+xml")) kinds.set(id, "xmp");
    }
    const version = file[places.body];
    const sizes = data.getUint16(places.body + 4);
    let at = places.body + 6;
    const read = (size: number) => {
      const value = size === 8 ? long(at) : size === 4 ? data.getUint32(at) : size === 2 ? data.getUint16(at) : 0;
      at += size;
      return value;
    };
    const embedded = children.find(({ type }) => type === "idat")?.body ?? 0;
    // Each block has bytes of its own, so together they can't be larger than the file.
    let room = file.length;
    for (let count = read(version < 2 ? 2 : 4); count > 0; count -= 1) {
      const kind = kinds.get(read(version < 2 ? 2 : 4));
      const method = version ? read(2) & 15 : 0;
      read(2);
      const base = read(sizes >> 4 & 15) + (method === 1 ? embedded : 0);
      const ranges: [number, number][] = [];
      for (let extents = read(2); extents > 0; extents -= 1) {
        if (version) read(sizes & 15);
        const from = base + read(sizes >> 12);
        const to = from + read(sizes >> 8 & 15);
        if (kind) ranges.push([from, to]);
        if (kind && (room -= to - from) < 0 || to > file.length || !(sizes >> 8)) throw new Error("An item is out of place");
      }
      if (!kind || method > 1) continue;
      const before = join(ranges.map(([from, to]) => file.slice(from, to)));
      if (kind === "xmp") overwrite(ranges, cleanXmp(before), 0x20);
      else {
        const exif = before.length > 8 ? cleanExif(before.subarray(4 + view(before).getUint32(0))) : null;
        overwrite(ranges, join([numbers(4, false, 0), exif ?? bytesOf("II*\0\x08\0\0\0\0\0\0\0\0\0")]), 0);
      }
    }
  }

  const undate = (box: Box | undefined) => { if (box) file.fill(0, box.body + 4, box.body + (file[box.body] ? 20 : 12)); };

  function cleanMovie(movie: Box) {
    for (const box of boxes(movie.body, movie.end)) {
      if (["udta", "meta", "uuid"].includes(box.type)) blank(box);
      if (box.type === "mvhd") undate(box);
      if (box.type !== "trak") continue;
      const handler = inside(box, "mdia", "hdlr");
      undate(inside(box, "tkhd"));
      undate(inside(box, "mdia", "mdhd"));
      // Some cameras sign the track with their name.
      if (handler) file.fill(0, handler.body + 24, handler.end);
      for (const child of boxes(box.body, box.end)) if (["udta", "meta", "uuid"].includes(child.type)) blank(child);
    }
  }

  const keep = ["ftyp", "styp", "mdat", "wide", "pdin", "moof", "mfra", "sidx", "ssix", "emsg"];
  for (const box of boxes(0, file.length)) {
    if (box.type === "moov") cleanMovie(box);
    else if (box.type === "meta") cleanItems(box);
    else if (!keep.includes(box.type)) blank(box);
  }
  return file;
}
