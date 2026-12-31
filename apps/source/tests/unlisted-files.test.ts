import assert from "node:assert/strict";
import { test } from "node:test";
import type { ApiFetch } from "@three-acts/sdk/auth";
import { addUnlistedFiles } from "../src/components/assets/unlisted-files.ts";

test("older files are added batch by batch until none remain, or none can be added", async () => {
  const batches = [{ added: 40, remaining: 45 }, { added: 40, remaining: 5 }, { added: 5, remaining: 0 }];
  let calls = 0;
  const api = (async (path: string, init: RequestInit) => {
    assert.equal(path, "/cms/media/unlisted");
    assert.equal(init.method, "POST");
    return batches[calls++];
  }) as unknown as ApiFetch;
  const progress: number[] = [];
  assert.equal(await addUnlistedFiles(api, (added) => progress.push(added)), 85);
  assert.equal(calls, 3);
  assert.deepEqual(progress, [40, 80]);

  batches.push({ added: 0, remaining: 5 });
  assert.equal(await addUnlistedFiles(api, () => assert.fail("no progress")), 0);
  assert.equal(calls, 4);
});
