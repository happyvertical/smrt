import { isDesktopWrapper } from './desktop.ts';

// The desktop sidecar is one process. Serialize proposal decisions with the
// Settings and onboarding writes that can change the binding they reviewed.
let tail = Promise.resolve();
let generation = 0;

export function inferenceSettingsGeneration(): number {
  return generation;
}

export function withInferenceSettingsGate<T>(
  operation: () => Promise<T>,
): Promise<T> {
  const result = tail.then(operation);
  tail = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

export function writeInferenceSettings<T>(
  operation: () => Promise<T>,
): Promise<T> {
  if (!isDesktopWrapper()) return operation();
  return withInferenceSettingsGate(() => {
    generation += 1;
    return operation();
  });
}

export function noteInferenceSettingsChange(): void {
  generation += 1;
}
