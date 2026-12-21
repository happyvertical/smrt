// The owner session's approval decisions must name the revision they were
// shown. Tests that decide through `chat()` read it the way the browser does:
// from the assistant route's own approvals list.
const DECIDE = /approvals\/([^/]+)\/decide$/;

/**
 * `body` with `expectedRevision` filled in for an approval decision that does
 * not carry one (a test that sets its own, even a wrong one, is left alone).
 */
export async function withApprovalRevision(
  path: string,
  body: unknown,
  readList: () => Promise<Response>,
): Promise<unknown> {
  const id = DECIDE.exec(path)?.[1];
  if (
    !id ||
    !body ||
    typeof body !== 'object' ||
    'expectedRevision' in body
  )
    return body;
  try {
    const response = await readList();
    if (!response.ok) return body;
    const revision = (
      (await response.json()) as {
        approvals?: Array<{ id: string; revision?: string }>;
      }
    ).approvals?.find((approval) => approval.id === id)?.revision;
    return revision ? { ...body, expectedRevision: revision } : body;
  } catch {
    return body;
  }
}
