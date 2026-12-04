import { describe, expect, it, vi } from "vitest";
import { LiveEvents } from "../src/live-events.js";

describe("live update fanout", () => {
  it("delivers events to subscribers with increasing IDs and supports unsubscribe", () => {
    const hub = new LiveEvents(); const receive = vi.fn(); const stop = hub.subscribe(receive);
    hub.publish("accounts", { changed: 120 }); hub.publish("scan", { progress: 55 });
    expect(receive.mock.calls.map((call) => call[1])).toEqual([1, 2]);
    expect(receive.mock.calls[0][0]).toMatchObject({ type: "accounts", data: { changed: 120 } });
    stop(); hub.publish("accounts", {}); expect(receive).toHaveBeenCalledTimes(2);
  });
});
