import assert from "node:assert/strict";
import test from "node:test";
import { folderAndInside, folderLabel, folderNameTaken, folderTree, toFolders } from "../src/components/assets/asset-folders";
import { formatDuration } from "../src/components/assets/asset-files";
import { readDropped } from "../src/components/assets/dropped-files";
import type { CmsRecord } from "../src/cms/types";

const row = (id: string, name: string, parent = "") => ({ id, values: { name, parent, color: "" } } as Partial<CmsRecord> as CmsRecord);

test("folders read as a tree, and a broken place falls back to the top", () => {
  const folders = toFolders([row("l", "Logos", "b"), row("b", "Brand"), row("lost", "Lost", "gone"), row("x", "Loop X", "y"), row("y", "Loop Y", "x")]);
  assert.deepEqual(folderTree(folders).map(({ folder, depth }) => `${depth} ${folder.name}`), ["0 Brand", "1 Logos", "0 Loop X", "0 Loop Y", "0 Lost"]);
  assert.equal(folderLabel(folders, "l"), "Brand / Logos");
  assert.equal(folderLabel(folders, "gone"), "");
  assert.deepEqual([...folderAndInside(folders, "b")], ["b", "l"]);
  assert.equal(folderNameTaken(folders, { name: " brand ", parent: "" }), true);
  assert.equal(folderNameTaken(folders, { name: "Brand", parent: "" }, "b"), false);
  assert.equal(folderNameTaken(folders, { name: "Logos", parent: "" }), false);
});

test("a dropped folder keeps the names on the way to each file, in every part the browser hands out", async () => {
  const file = (name: string) => ({ isFile: true, isDirectory: false, name, file: (done: (file: File) => void) => done(new File(["a"], name)) });
  const folder = (name: string, ...parts: unknown[][]) => ({
    isFile: false, isDirectory: true, name,
    createReader: () => { const left = [...parts, []]; return { readEntries: (done: (entries: unknown) => void) => done(left.shift()) }; }
  });
  const site = folder("Site", [file("a.png"), file(".DS_Store")], [folder("Icons", [file("b.svg")])]);
  const items = [site, file("c.pdf")].map(entry => ({ kind: "file", webkitGetAsEntry: () => entry }));
  const dropped = await readDropped({ items, files: [] } as never);
  assert.deepEqual(dropped.map(({ file, folders }) => [...folders, file.name].join("/")), ["Site/a.png", "Site/Icons/b.svg", "c.pdf"]);
});

test("a video's length reads like a clock", () => {
  assert.deepEqual([7, 750, 3725, 0.2, 0, Infinity].map(formatDuration), ["0:07", "12:30", "1:02:05", "0:01", "", ""]);
});
