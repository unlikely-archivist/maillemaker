// Keeps each draft's tracing image apart, so work on a suggested draft never touches the user's own image.

/** What image belongs to which design: the draft, plus its reference artwork. */
export function sessionKey(draft: "mine" | "claude", referenceImage = ""): string {
  return `${draft}|${referenceImage}`;
}

export class ImageSessions<T> {
  private stored = new Map<string, T>();

  constructor(public key: string) {}

  /** Make `target` the live session. Returns what to load for it, or undefined for a design with no image yet. */
  switchTo(target: string, live: T): T | undefined {
    this.stored.set(this.key, live);
    this.key = target;
    return this.find(target);
  }

  /** The session for `target`. A suggested draft without one of its own starts from the user's image for the same artwork. */
  find(target: string): T | undefined {
    return this.stored.get(target) ?? (target.startsWith("claude|") ? this.stored.get(target.replace("claude|", "mine|")) : undefined);
  }

  /** The user adopted the suggested draft, so its image becomes theirs. */
  adopt(claudeKey: string, live: T): T | undefined {
    const mineKey = claudeKey.replace("claude|", "mine|");
    const adopted = this.key === claudeKey ? live : this.find(claudeKey);
    if (this.key !== claudeKey) this.stored.set(this.key, live);
    this.key = mineKey;
    return adopted;
  }

  keepOnly(keys: string[]): void {
    for (const k of this.stored.keys()) if (!keys.includes(k)) this.stored.delete(k);
  }

  clear(): void {
    this.stored.clear();
  }
}
