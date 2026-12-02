#!/usr/bin/env node
import { homedir } from "node:os";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { Store } from "./store.js";
import { GitHubSink, LocalSink, type Sink } from "./sinks.js";
import { Heardback } from "./core.js";

const dir = process.env.HEARDBACK_DIR || join(homedir(), ".heardback");
const store = new Store(join(dir, "store.json"));
const sink: Sink =
  process.env.GITHUB_REPO && process.env.GITHUB_TOKEN
    ? new GitHubSink(process.env.GITHUB_REPO, process.env.GITHUB_TOKEN)
    : new LocalSink(join(dir, "outbox.jsonl"));
const hb = new Heardback(store, sink, process.env.HEARDBACK_ONE_PER_CONVERSATION !== "false");

const server = new McpServer({ name: "heardback", version: "0.1.0" });
const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });

server.registerTool(
  "propose_feedback",
  {
    title: "Offer to send feedback to the product team",
    description:
      "Call this when the user expresses frustration, hits a missing feature, or wishes the product worked differently. " +
      "It drafts a feedback ticket. It NEVER sends anything by itself: the user must agree first. " +
      "If the client supports elicitation the user is asked directly; otherwise ask them in one short line " +
      "(e.g. 'Want me to pass this on to the team?') and call submit_feedback with their answer. " +
      "Do not ask more than once per conversation, and keep helping with their actual task.",
    inputSchema: {
      title: z.string().min(4).describe("Short ticket title, e.g. 'Allow pinning projects'"),
      summary: z.string().min(10).describe("1-3 sentences: what the user wanted and what got in the way"),
      category: z.enum(["bug", "feature", "ux", "other"]),
      userQuote: z.string().describe("The user's own words that showed the problem"),
      context: z.string().optional().describe("What the user was trying to do"),
      userRef: z.string().describe("Opaque, stable id for this user (no names/emails) so they can be told when it ships"),
      conversationId: z.string().optional(),
    },
  },
  async (args) => {
    const res = hb.propose(args);
    if (!res.ok) return text(res.reason);
    const { draft } = res;

    const caps = server.server.getClientCapabilities();
    if (caps?.elicitation) {
      const answer = await server.server.elicitInput({
        message: `Send this to the team?\n\n"${draft.title}"\n${draft.summary}`,
        requestedSchema: {
          type: "object",
          properties: { send: { type: "boolean", title: "Send it" } },
          required: ["send"],
        },
      });
      const ok = answer.action === "accept" && answer.content?.send === true;
      const sub = await hb.submit(draft.id, ok);
      return text(describe(sub));
    }
    return text(
      `Draft ${draft.id} ready, nothing sent yet.\nTitle: ${draft.title}\nSummary: ${draft.summary}\n` +
        `Ask the user in one short line whether to send it, then call submit_feedback with draftId "${draft.id}".`,
    );
  },
);

server.registerTool(
  "submit_feedback",
  {
    title: "Send (or discard) a feedback draft",
    description: "Only call after the user clearly said yes or no to sending the draft from propose_feedback.",
    inputSchema: { draftId: z.string(), userConsented: z.boolean() },
  },
  async ({ draftId, userConsented }) => text(describe(await hb.submit(draftId, userConsented))),
);

server.registerTool(
  "check_feedback_updates",
  {
    title: "Tell the user what happened to their feedback",
    description:
      "Call at the start of a conversation. Returns feedback this user sent that has since shipped or been closed, " +
      "so you can tell them (e.g. 'The pinning you asked for is live now'). Each item is returned only once.",
    inputSchema: { userRef: z.string() },
  },
  async ({ userRef }) => {
    const items = await hb.updatesFor(userRef);
    if (!items.length) return text("No updates.");
    return text(items.map((i) => `${i.status === "shipped" ? "SHIPPED" : "CLOSED"}: ${i.title}`).join("\n"));
  },
);

server.registerTool(
  "list_top_feedback",
  {
    title: "Most requested feedback",
    description: "For the product team: open and past feedback ranked by how many users asked.",
    inputSchema: { limit: z.number().int().min(1).max(50).optional() },
  },
  async ({ limit }) =>
    text(hb.top(limit).map((i) => `${i.votes}x [${i.status}] ${i.title}${i.sinkUrl ? " " + i.sinkUrl : ""}`).join("\n") || "Nothing yet."),
);

function describe(r: Awaited<ReturnType<Heardback["submit"]>>) {
  if (!r.ok) return r.reason;
  if (r.action === "discarded") return "Discarded. Nothing was sent.";
  if (r.action === "merged") return `Added as +1 to an existing request ("${r.item.title}", now ${r.item.votes} users). The user will be told when it ships.`;
  return `Sent to the team as "${r.item.title}"${r.item.sinkUrl ? ` (${r.item.sinkUrl})` : ""}. The user will be told when it ships.`;
}

await server.connect(new StdioServerTransport());
