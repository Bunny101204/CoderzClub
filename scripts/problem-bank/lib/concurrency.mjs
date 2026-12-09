/** Run async work over items with a fixed concurrency bound. */
export async function mapPool(items, concurrency, worker) {
  const list = [...items];
  const results = new Array(list.length);
  let next = 0;
  const runners = Array.from({ length: Math.max(1, concurrency) }, async () => {
    while (next < list.length) {
      const index = next;
      next += 1;
      results[index] = await worker(list[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}
