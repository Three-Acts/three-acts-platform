import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { removePhotoDetails } from "./photo-details.js";

// Small files that carry what a phone writes: place, time, phone, serial number and owner.
const read = (name: string) => new Uint8Array(readFileSync(new URL(`../../../test/fixtures/photo-details/${name}`, import.meta.url)));
const latin = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1");
const personal = /Jane Owner|iPhone|Apple|SERIAL123|Back Camera|Photoshop 27|Cape Town|2026:12:30|33,55|33\.9250|GPSLatitude|trailer/;
/** Rotation 6, as the only details beside the copyright line. */
const rotated = "II*\0\x08\0\0\0\x02\0\x12\x01\x03\0\x01\0\0\0\x06\0\0\0\x98\x82\x02\0";

for (const [name, picture] of [
  ["phone.jpg", /\xff\xda[\s\S]*\xff\xd9(?=SEFH)/],
  ["phone.png", /IDAT[\s\S]*IEND/],
  ["phone.webp", /VP8L[\s\S]*?(?=EXIF)/]
] as const) {
  test(`${name}: personal details go; the picture, its rotation, colours and rights stay`, () => {
    const before = read(name);
    const after = latin(removePhotoDetails(before));
    assert.match(latin(before), personal);
    assert.doesNotMatch(after, personal);
    assert.ok(after.includes(picture.exec(latin(before))![0]), "the compressed picture is untouched");
    assert.ok(after.includes(rotated));
    assert.match(after, /ICC_PROFILE|iCCP|ICCP/);
    assert.match(after, /\(c\) Cedar Photo/);
    assert.match(after, /<photoshop:Credit>Cedar &amp; Co<.*WebStatement>https:\/\/cedar\.example\/licence</);
    const twice = removePhotoDetails(new Uint8Array(Buffer.from(after, "latin1")));
    assert.equal(latin(twice), after);
  });
}

test("a JPEG's credit and copyright lines stay in its IPTC block, without the writer or the town", () => {
  const after = latin(removePhotoDetails(read("phone.jpg")));
  assert.ok(after.includes("\x1c\x02\x6e\0\x0aCedar & Co\x1c\x02\x74\0\x0f(c) Cedar Photo"));
  assert.doesNotMatch(after, /thumbThumb/);
});

for (const name of ["phone.avif", "phone.mov"]) {
  test(`${name}: details are overwritten in place, so every address inside still holds`, () => {
    const before = read(name);
    const copy = before.slice();
    const after = removePhotoDetails(before);
    assert.deepEqual(before, copy, "the caller's bytes aren't changed");
    assert.match(latin(before), personal);
    assert.doesNotMatch(latin(after), personal);
    assert.equal(after.length, before.length);
    assert.equal(latin(after).indexOf("mdat"), latin(before).indexOf("mdat"));
    if (name === "phone.avif") assert.match(latin(after), /Credit>Cedar &amp; Co/);
    else assert.doesNotMatch(latin(after), /udta/);
  });
}

test("a GIF loses its comment and the names a program stored, and keeps its frames and loop", () => {
  const after = latin(removePhotoDetails(read("phone.gif")));
  assert.equal(latin(read("phone.gif")).match(/Jane Owner/g)?.length, 2);
  assert.doesNotMatch(after, personal);
  assert.match(after, /NETSCAPE2\.0/);
  assert.equal(after.split("!\xf9").length, 3);
});

test("a camera's own block in a film goes, wherever it is", () => {
  const film = Buffer.from(read("phone.mov"));
  const block = (type: string, body: string) => { const head = Buffer.alloc(8); head.writeUInt32BE(body.length + 8); head.write(type, 4); return Buffer.concat([head, Buffer.from(body, "latin1")]); };
  const after = latin(removePhotoDetails(new Uint8Array(Buffer.concat([
    film, block("meta", "\0\0\0\0" + latin(block("xml ", '\0\0\0\0<Device serialNo="SERIAL123"/>'))), block("free", "Jane Owner")
  ]))));
  assert.doesNotMatch(after, personal);
});

test("documents and audio come back exactly as they were", () => {
  const audio = read("phone.mov");
  audio.set(Buffer.from("M4A "), 8);
  for (const file of [new Uint8Array(), new Uint8Array(Buffer.from("%PDF-1.7")), new Uint8Array(Buffer.from("<svg/>")), new Uint8Array(Buffer.from("Tax,free,price")), audio]) {
    assert.equal(removePhotoDetails(file), file);
  }
});

const insert = (file: Uint8Array, at: number, ...parts: Uint8Array[]) => new Uint8Array(Buffer.concat([file.subarray(0, at), ...parts, file.subarray(at)]));

test("a slightly damaged photo is still cleaned, and one that can't be read is refused", () => {
  const photo = read("phone.jpg");
  const exif = latin(photo).indexOf("Exif\0\0");
  const stray = insert(photo, exif - 4, new Uint8Array([1, 2]));
  const entries = photo.slice();
  // Entries as claimed: 65,535 in a block that holds nine.
  const order = latin(photo).slice(exif + 6, exif + 8) === "II";
  new DataView(entries.buffer).setUint16(exif + 14, 0xffff, order);
  for (const file of [stray, entries]) {
    const after = latin(removePhotoDetails(file));
    assert.doesNotMatch(after, personal);
    assert.ok(after.includes(latin(photo).slice(latin(photo).indexOf("\xff\xda"), latin(photo).indexOf("SEFH"))));
  }
  const box = read("phone.mov");
  new DataView(box.buffer).setUint32(0, 7);
  for (const file of [
    read("phone.png").slice(0, 300), read("phone.webp").slice(0, 200), read("phone.mov").slice(0, 900), box,
    new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 1])
  ]) assert.throws(() => removePhotoDetails(file), /damaged, so its location and names can’t be removed/);
});

test("a file made to be slow is answered quickly", () => {
  const number = (value: number, size = 4) => { const out = Buffer.alloc(size); out.writeUIntBE(value, 0, size); return out; };
  const box = (type: string, ...body: Uint8Array[]) => { const all = Buffer.concat(body); return Buffer.concat([number(all.length + 8), Buffer.from(type), all]); };
  const packet = (text: string) => {
    const body = Buffer.from("XML:com.adobe.xmp\0\0\0\0\0" + text);
    return insert(read("phone.png"), 33, number(body.length), Buffer.from("iTXt"), body, number(0));
  };
  const million = (text: string) => text.repeat(Math.ceil(1e6 / text.length));
  // Every Exif item claims the whole file, thousands of times over.
  const items = Array.from({ length: 500 }, (_, id) => Buffer.concat([number(id + 1, 2), number(0, 2), number(2000, 2), Buffer.concat(Array.from({ length: 2000 }, () => Buffer.concat([number(0), number(4e6)])))]));
  const kinds = items.map((_, id) => box("infe", number(0x02000000), number(id + 1, 2), number(0, 2), Buffer.from("Exif\0")));
  const heic = Buffer.concat([box("ftyp", Buffer.from("heic")), box("meta", number(0), box("iinf", number(0), number(500, 2), ...kinds), box("pitm", number(0), number(1, 2)), box("iloc", number(0), number(0x4400, 2), number(500, 2), ...items))]);
  const started = performance.now();
  // 65,535 blank copyright lines, each pointing at the same long stretch.
  const line = Buffer.from([0x98, 0x82, 2, 0, 0xff, 0xff, 0, 0, 0, 0, 0, 0]);
  line.writeUInt32LE(10 + 65_535 * 12, 8);
  const tiff = Buffer.concat([Buffer.from("II*\0\x08\0\0\0\xff\xff", "latin1"), ...Array.from({ length: 65_535 }, () => line), Buffer.alloc(4000, " ")]);
  const exif = insert(read("phone.png"), 33, number(tiff.length), Buffer.from("eXIf"), tiff, number(0));
  for (const file of [exif, packet(million("<dc:rights>")), packet(million("<dc:rights ")), packet(million(" dc:rights='")), packet("<dc:rights>" + million("<") + "</dc:rights>")]) removePhotoDetails(file);
  assert.throws(() => removePhotoDetails(new Uint8Array(heic)));
  assert.ok(performance.now() - started < 2000);
});
