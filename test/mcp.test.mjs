import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

test("works end to end over MCP stdio", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hb-mcp-"));
  const transport = new StdioClientTransport({ command: "node", args: ["dist/index.js"], env: { ...process.env, HEARDBACK_DIR: dir } });
  const client = new Client({ name: "test", version: "0" });
  await client.connect(transport);
  const tools = (await client.listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(tools, ["check_feedback_updates", "list_top_feedback", "propose_feedback", "submit_feedback"]);
  const p = await client.callTool({ name: "propose_feedback", arguments: {
    title: "Allow pinning projects", summary: "User wants to pin projects to the top.", category: "feature",
    userQuote: "Harkってピン留めできないの？", userRef: "u1", conversationId: "c1" } });
  const id = p.content[0].text.match(/draftId "(\w+)"/)[1];
  const s = await client.callTool({ name: "submit_feedback", arguments: { draftId: id, userConsented: true } });
  assert.match(s.content[0].text, /Sent to the team/);
  const top = await client.callTool({ name: "list_top_feedback", arguments: {} });
  assert.match(top.content[0].text, /1x \[open\] Allow pinning projects/);
  await client.close();
});
