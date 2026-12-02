import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";

export type Category = "bug" | "feature" | "ux" | "other";

export interface Draft {
  id: string;
  title: string;
  summary: string;
  category: Category;
  userQuote: string;
  context?: string;
  userRef: string;
  conversationId?: string;
  createdAt: string;
}

export interface FeedbackItem {
  id: string;
  title: string;
  summary: string;
  category: Category;
  votes: number;
  subscribers: string[]; // opaque user refs to notify when it ships
  quotes: string[];
  sinkRef?: string; // e.g. GitHub issue number
  sinkUrl?: string;
  status: "open" | "shipped" | "closed";
  notified: string[]; // user refs already told about the outcome
  createdAt: string;
}

interface Data { drafts: Draft[]; items: FeedbackItem[]; proposedConversations: string[] }

export class Store {
  private data: Data;
  constructor(private path: string) {
    this.data = existsSync(path)
      ? JSON.parse(readFileSync(path, "utf8"))
      : { drafts: [], items: [], proposedConversations: [] };
  }
  private save() {
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, JSON.stringify(this.data, null, 2));
  }
  addDraft(d: Omit<Draft, "id" | "createdAt">): Draft {
    const draft = { ...d, id: randomUUID().slice(0, 8), createdAt: new Date().toISOString() };
    this.data.drafts.push(draft);
    if (d.conversationId) this.data.proposedConversations.push(d.conversationId);
    this.save();
    return draft;
  }
  alreadyProposed(conversationId?: string) {
    return !!conversationId && this.data.proposedConversations.includes(conversationId);
  }
  takeDraft(id: string): Draft | undefined {
    const i = this.data.drafts.findIndex((d) => d.id === id);
    if (i < 0) return undefined;
    const [d] = this.data.drafts.splice(i, 1);
    this.save();
    return d;
  }
  items() { return this.data.items; }
  addItem(it: Omit<FeedbackItem, "id" | "createdAt">): FeedbackItem {
    const item = { ...it, id: randomUUID().slice(0, 8), createdAt: new Date().toISOString() };
    this.data.items.push(item);
    this.save();
    return item;
  }
  update(item: FeedbackItem) {
    const i = this.data.items.findIndex((x) => x.id === item.id);
    if (i >= 0) this.data.items[i] = item;
    this.save();
  }
}
