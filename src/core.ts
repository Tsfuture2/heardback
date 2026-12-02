import { scrub } from "./scrub.js";
import { findDuplicate } from "./dedupe.js";
import type { Store, Draft, FeedbackItem, Category } from "./store.js";
import type { Sink } from "./sinks.js";

export interface ProposeInput {
  title: string;
  summary: string;
  category: Category;
  userQuote: string;
  context?: string;
  userRef: string;
  conversationId?: string;
}

export class Heardback {
  constructor(private store: Store, private sink: Sink, private onePerConversation = true) {}

  propose(input: ProposeInput): { ok: true; draft: Draft } | { ok: false; reason: string } {
    if (this.onePerConversation && this.store.alreadyProposed(input.conversationId)) {
      return { ok: false, reason: "Already asked once in this conversation. Don't ask the user again." };
    }
    const draft = this.store.addDraft({
      ...input,
      title: scrub(input.title),
      summary: scrub(input.summary),
      userQuote: scrub(input.userQuote),
      context: input.context ? scrub(input.context) : undefined,
    });
    return { ok: true, draft };
  }

  async submit(draftId: string, userConsented: boolean) {
    const draft = this.store.takeDraft(draftId);
    if (!draft) return { ok: false as const, reason: "Unknown or already used draft id." };
    if (!userConsented) return { ok: true as const, action: "discarded" as const };

    const dup = findDuplicate(draft, this.store.items().filter((i) => i.status === "open"));
    if (dup) {
      dup.votes += 1;
      dup.quotes.push(draft.userQuote);
      if (!dup.subscribers.includes(draft.userRef)) dup.subscribers.push(draft.userRef);
      await this.sink.addVote(dup, draft.userQuote);
      this.store.update(dup);
      return { ok: true as const, action: "merged" as const, item: dup };
    }

    const item = this.store.addItem({
      title: draft.title,
      summary: draft.summary,
      category: draft.category,
      votes: 1,
      subscribers: [draft.userRef],
      quotes: [draft.userQuote],
      status: "open",
      notified: [],
    });
    const body = [
      `**Summary**\n${draft.summary}`,
      `**User's words**\n> ${draft.userQuote}`,
      draft.context ? `**What they were trying to do**\n${draft.context}` : "",
      `_Sent with the user's consent via heardback._`,
    ].filter(Boolean).join("\n\n");
    const { ref, url } = await this.sink.create(item, body);
    item.sinkRef = ref;
    item.sinkUrl = url;
    this.store.update(item);
    return { ok: true as const, action: "created" as const, item };
  }

  /** Items this user asked for that reached an outcome they haven't been told about yet. */
  async updatesFor(userRef: string) {
    const out: FeedbackItem[] = [];
    for (const item of this.store.items()) {
      if (!item.subscribers.includes(userRef) || item.notified.includes(userRef)) continue;
      const status = await this.sink.status(item);
      if (status !== item.status) { item.status = status; this.store.update(item); }
      if (status !== "open") {
        item.notified.push(userRef);
        this.store.update(item);
        out.push(item);
      }
    }
    return out;
  }

  top(limit = 10) {
    return [...this.store.items()].sort((a, b) => b.votes - a.votes).slice(0, limit);
  }
}
