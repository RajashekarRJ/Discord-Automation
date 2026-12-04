import { EventEmitter } from "node:events";

export interface LiveEvent { type: "scan" | "notification" | "accounts" | "channels" | "scan-history-cleared" | "opportunities"; data: unknown; at: string }
export class LiveEvents {
  private emitter = new EventEmitter().setMaxListeners(0);
  private sequence = 0;
  publish(type: LiveEvent["type"], data: unknown) {
    this.emitter.emit("event", { type, data, at: new Date().toISOString() }, ++this.sequence);
  }
  subscribe(listener: (event: LiveEvent, id: number) => void) {
    this.emitter.on("event", listener);
    return () => { this.emitter.off("event", listener); };
  }
}
