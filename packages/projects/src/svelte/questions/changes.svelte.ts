/**
 * Writes made without a screen's own controls (an agent's WebMCP call), so the
 * mounted screens can reload.
 */
let revision = $state(0);

export const externalQuestionChanges = {
  get revision(): number {
    return revision;
  },
  note(): void {
    revision += 1;
  },
};
