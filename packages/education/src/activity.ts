/** Browser-safe entry point for the versioned activity format. */
export {
  ACTIVITY_COMPONENTS,
  normalizeActivityDefinition,
} from './activity-definition.js';
export {
  evaluateActivityAnswer,
  normalizeActivityAnswer,
  normalizeActivityTeachingMaterial,
} from './activity-response.js';
export type * from './activity-types.js';
export { ActivityValidationError } from './activity-validation.js';
