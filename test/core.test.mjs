import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scrub } from "../dist/scrub.js";
import { similarity } from "../dist/dedupe.js";
import { Store } from "../dist/store.js";
import { LocalSink } from "../dist/sinks.js";
import { Heardback } from "../dist/core.js";

const fresh = () => {
  const d = mkdtempSync(join(tmpdir(), "hb-"));
  return new Heardback(new Store(join(d, "s.json")), new LocalSink(join(d, "o.jsonl")));
};
const base = { category: "feature", summary: "User wants to pin projects to the top of the list.", userQuote: "Harkってピン留めできないの？" };

test("scrubs emails, phones and cards", () => {
  const s = scrub("mail me at a.b@example.com or +32 470 12 34 56, card 4111 1111 1111 1111");
  assert.ok(!s.includes("example.com") && !s.includes("4111") && !s.includes("470"));
});

test("CJK similarity catches paraphrases", () => {
  assert.ok(similarity("プロジェクトをピン留めしたい", "プロジェクトのピン留め機能") > 0.3);
  assert.ok(similarity("プロジェクトをピン留めしたい", "ダークモードがほしい") < 0.1);
});

test("nothing is sent without consent", async () => {
  const hb = fresh();
  const p = hb.propose({ ...base, title: "Allow pinning projects", userRef: "u1" });
  const r = await hb.submit(p.draft.id, false);
  assert.equal(r.action, "discarded");
  assert.equal(hb.top().length, 0);
});

test("asks only once per conversation", () => {
  const hb = fresh();
  assert.ok(hb.propose({ ...base, title: "Allow pinning projects", userRef: "u1", conversationId: "c1" }).ok);
  assert.equal(hb.propose({ ...base, title: "Dark mode", userRef: "u1", conversationId: "c1" }).ok, false);
});

test("duplicates merge into votes, and users hear when it ships", async () => {
  const hb = fresh();
  const a = hb.propose({ ...base, title: "プロジェクトをピン留めしたい", userRef: "u1" });
  const r1 = await hb.submit(a.draft.id, true);
  assert.equal(r1.action, "created");
  const b = hb.propose({ ...base, title: "プロジェクトのピン留め機能", userRef: "u2" });
  const r2 = await hb.submit(b.draft.id, true);
  assert.equal(r2.action, "merged");
  assert.equal(r2.item.votes, 2);

  assert.equal((await hb.updatesFor("u1")).length, 0);
  r2.item.status = "shipped"; // the team ships it
  const u1 = await hb.updatesFor("u1");
  const u2 = await hb.updatesFor("u2");
  assert.equal(u1.length, 1); assert.equal(u2.length, 1);
  assert.equal((await hb.updatesFor("u1")).length, 0, "told only once");
});
