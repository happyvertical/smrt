/** Trusted desktop wrapper/sidecar hook for a scoped OS idle-sleep inhibitor. */
export type AcquireIdleSleepInhibition = () => Promise<
  () => void | Promise<void>
>;

/** Keep the host lease only for the lifetime of an explicitly started background job. */
export async function withIdleSleepInhibition<T>(
  acquire: AcquireIdleSleepInhibition,
  job: () => Promise<T>,
): Promise<T> {
  const release = await acquire();
  try {
    return await job();
  } finally {
    await release();
  }
}
