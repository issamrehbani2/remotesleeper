/**
 * Runs the tasks a few at a time, so a week of calendar writes doesn't wait in one line.
 * After a failure nothing new starts, and the first error is thrown once the rest finish.
 */
export async function inParallel(tasks: (() => Promise<unknown>)[], limit = 4) {
  let next = 0;
  let failure: { error: unknown } | undefined;
  async function worker() {
    while (!failure && next < tasks.length) {
      try {
        await tasks[next++]();
      } catch (error) {
        failure ??= { error };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  if (failure) throw failure.error;
}
