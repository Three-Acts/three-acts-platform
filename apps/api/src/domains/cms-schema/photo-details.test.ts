import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { removePhotoDetails } from "./photo-details.js";

// Small files that carry what a phone writes: place, time, phone, serial number and owner.
const read = (name: string) => new Uint8Array(readFileSync(new URL(`../../../test/fixtures/photo-details/${name}`, import.meta.url)));
const latin = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1");
const personal = /Jane Owner|iPhone|Apple|SERIAL123|Back Camera|Photoshop 27|Cape Town|2026:12:30|33,55|33\.9250|GPSLatitude|GoPro|trailer/;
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
    // Whatever changed was blanked, or is the short block of rights that replaced it.
    const media = latin(before).indexOf("mdat");
    assert.equal(latin(after).indexOf("mdat"), media);
    if (name === "phone.avif") assert.match(latin(after), /Credit>Cedar &amp; Co/);
    else assert.doesNotMatch(latin(after), /udta|gpmd|GPSL/);
  });
}

test("a GIF loses its comment and keeps its frames", () => {
  const before = latin(read("phone.gif"));
  const after = latin(removePhotoDetails(read("phone.gif")));
  assert.match(before, personal);
  assert.doesNotMatch(after, personal);
  assert.equal(after, before.replace("!\xfe\x0aJane Owner\0", ""));
  assert.match(after, /NETSCAPE2\.0/);
});

test("other files, damaged photos and audio come back exactly as they were", () => {
  const audio = read("phone.mov");
  audio.set(Buffer.from("M4A "), 8);
  for (const file of [
    new Uint8Array(), new Uint8Array(Buffer.from("%PDF-1.7")), new Uint8Array(Buffer.from("<svg/>")),
    read("phone.png").slice(0, 300), read("phone.webp").slice(0, 200), new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 1]), audio
  ]) assert.equal(removePhotoDetails(file), file);
});
