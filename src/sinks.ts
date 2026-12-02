import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { FeedbackItem } from "./store.js";

export interface Sink {
  name: string;
  create(item: FeedbackItem, body: string): Promise<{ ref: string; url?: string }>;
  addVote(item: FeedbackItem, quote: string): Promise<void>;
  status(item: FeedbackItem): Promise<"open" | "shipped" | "closed">;
}

/** Default sink: writes JSON lines locally. Good for trying it out with no token. */
export class LocalSink implements Sink {
  name = "local";
  constructor(private path: string) {}
  private write(obj: unknown) {
    mkdirSync(dirname(this.path), { recursive: true });
    appendFileSync(this.path, JSON.stringify(obj) + "\n");
  }
  async create(item: FeedbackItem, body: string) {
    this.write({ type: "create", item: item.title, body, at: new Date().toISOString() });
    return { ref: item.title };
  }
  async addVote(item: FeedbackItem, quote: string) {
    this.write({ type: "vote", item: item.title, quote, at: new Date().toISOString() });
  }
  async status(item: FeedbackItem) { return item.status; }
}

/** GitHub Issues sink. Closed as "completed" counts as shipped. */
export class GitHubSink implements Sink {
  name = "github";
  private api = "https://api.github.com";
  constructor(private repo: string, private token: string, private labels: string[] = ["user-feedback"]) {}
  private async req(path: string, init: RequestInit = {}) {
    const res = await fetch(`${this.api}/repos/${this.repo}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        "User-Agent": "heardback",
        ...(init.headers || {}),
      },
    });
    if (!res.ok) throw new Error(`GitHub ${res.status}: ${await res.text()}`);
    return res.json() as Promise<any>;
  }
  async create(item: FeedbackItem, body: string) {
    const issue = await this.req("/issues", {
      method: "POST",
      body: JSON.stringify({ title: item.title, body, labels: [...this.labels, item.category] }),
    });
    return { ref: String(issue.number), url: issue.html_url as string };
  }
  async addVote(item: FeedbackItem, quote: string) {
    if (!item.sinkRef) return;
    await this.req(`/issues/${item.sinkRef}/comments`, {
      method: "POST",
      body: JSON.stringify({ body: `+1 from another user (total ${item.votes})\n\n> ${quote}` }),
    });
  }
  async status(item: FeedbackItem) {
    if (!item.sinkRef) return item.status;
    const issue = await this.req(`/issues/${item.sinkRef}`);
    if (issue.state === "open") return "open";
    return issue.state_reason === "completed" ? "shipped" : "closed";
  }
}
