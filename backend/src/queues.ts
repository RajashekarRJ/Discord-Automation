import { Queue } from "bullmq";
import { Redis } from "ioredis";

export const SCAN_QUEUE = "scan";

export function createScanQueue(redisUrl: string) {
  const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
  return new Queue<{ scanJobId: string }>(SCAN_QUEUE, { connection });
}
