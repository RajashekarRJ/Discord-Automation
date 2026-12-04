import { describe, expect, it } from "vitest";
import { drainDiscoveryQueue } from "../src/discovery-queue.js";
const options = { concurrency: 1, deadline: Infinity, stopped: () => false };
describe("discovery scheduling", () => {
  it("gives other forums a turn before continuing a large forum", async () => {
    const seen: string[] = []; let pages = 0;
    const result = await drainDiscoveryQueue(["large", "small"], async forum => { seen.push(forum); return forum === "large" && ++pages < 3; }, options);
    expect(seen).toEqual(["large", "small", "large", "large"]); expect(result.remaining).toBe(false);
  });
  it("continues a fast forum while another is awaiting its response, within the worker limit", async () => {
    let release!: () => void;
    const slow = new Promise<void>(resolve => { release = resolve; });
    const seen: string[] = []; let active = 0, peak = 0;
    const done = drainDiscoveryQueue(["slow", "fast", "third"], async forum => {
      active++; peak = Math.max(peak, active); seen.push(forum);
      if (forum === "slow") await slow;
      if (forum === "third") release();
      active--; return false;
    }, { ...options, concurrency: 2 });
    await done; expect(seen).toEqual(["slow", "fast", "third"]); expect(peak).toBe(2);
  });
  it("yields unfinished sources at the deadline without replaying completed pages", async () => {
    let now = 0, pages = 0;
    const result = await drainDiscoveryQueue(["forum"], async () => { pages++; now += 10; return true; }, { ...options, deadline: 20, now: () => now });
    expect(pages).toBe(2); expect(result.remaining).toBe(true);
  });
  it("continues other sources after a failure and does not immediately spin on the failed request", async () => {
    const seen: string[] = [];
    await drainDiscoveryQueue(["failed", "good"], async forum => { seen.push(forum); if (forum === "failed") throw new Error("retry later"); return false; }, options);
    expect(seen).toEqual(["failed", "good"]);
  });
});
