/** Continue unfinished sources at the tail so a large/slow forum cannot monopolize a worker. */
export async function drainDiscoveryQueue<T>(items: T[], work: (item: T) => Promise<boolean>, options: {
  concurrency: number; deadline: number; stopped: () => boolean; continuePages?: boolean; now?: () => number;
}) {
  const queue = [...items], now = options.now ?? Date.now;
  let next = 0;
  async function worker() {
    while (!options.stopped() && next < queue.length && now() < options.deadline) {
      const item = queue[next++];
      const more = await work(item).catch(() => false);
      if (more && options.continuePages !== false) queue.push(item);
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(6, options.concurrency)) }, () => worker()));
  return { remaining: next < queue.length };
}
