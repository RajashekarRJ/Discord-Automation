import { afterEach, describe, expect, it, vi } from "vitest";
import { Types } from "mongoose";
import { ScanJob } from "../src/models/domain.js";
import { MongoScanService } from "../src/scan-service.js";

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });
function fixture(ids: Types.ObjectId[]) {
  vi.useFakeTimers();
  const query = { sort: vi.fn(), limit: vi.fn(), select: vi.fn(), lean: vi.fn(async () => ids.map(_id => ({ _id }))) };
  query.sort.mockReturnValue(query); query.limit.mockReturnValue(query); query.select.mockReturnValue(query);
  const find = vi.spyOn(ScanJob, "find").mockReturnValue(query as never);
  const claim = vi.spyOn(ScanJob, "findOneAndUpdate").mockResolvedValue(null);
  const service = new MongoScanService(undefined, 100, 300, undefined, { automatic: false, intervalSeconds: 60, discoverySeconds: 3600, pagesPerChannel: 5, accountConcurrency: 8 });
  return { service, find, claim, query };
}
describe("scan dispatch database work", () => {
  it("does not issue claim writes when no scan is ready", async () => {
    const f = fixture([]);
    try { f.service.startWorker(); await vi.advanceTimersByTimeAsync(1); expect(f.find).toHaveBeenCalledTimes(1); expect(f.claim).not.toHaveBeenCalled(); }
    finally { await f.service.close(); }
  });
  it("claims only known ready jobs, instead of polling every empty worker slot", async () => {
    const ids = [new Types.ObjectId(), new Types.ObjectId()], f = fixture(ids);
    try {
      f.service.startWorker(); await vi.advanceTimersByTimeAsync(1);
      expect(f.claim).toHaveBeenCalledTimes(2);
      expect(f.claim).toHaveBeenNthCalledWith(1, expect.objectContaining({ _id: ids[0] }), expect.any(Object), expect.any(Object));
      expect(f.claim).toHaveBeenNthCalledWith(2, expect.objectContaining({ _id: ids[1] }), expect.any(Object), expect.any(Object));
      expect(f.query.limit).toHaveBeenCalledWith(8);
    } finally { await f.service.close(); }
  });
});
