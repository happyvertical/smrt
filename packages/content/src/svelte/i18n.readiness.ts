import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const readinessMessages = defineMessages({
  'content.readiness.copy_1': 'Publication Needs A Saved Draft',
  'content.readiness.copy_2':
    'Save this governed content first so reviews can run before publication.',
  'content.readiness.copy_3': 'No Publish Profile Configured',
  'content.readiness.copy_4':
    'No publication review profile is configured, so publish readiness is not being enforced here.',
  'content.readiness.copy_5': 'Blocking Reviews Must Pass',
  'content.readiness.copy_6': 'Blocking Reviews Are Not Satisfied',
  'content.readiness.copy_7':
    'Resolve the blocking review requirements before publishing this content.',
  'content.readiness.copy_8':
    'This content can still be published, but blocking review requirements are not yet satisfied.',
  'content.readiness.copy_9': 'Some Reviews Are Still Pending',
  'content.readiness.copy_10':
    'Blocking requirements are satisfied, but some advisory reviews are still missing or need follow-up.',
  'content.readiness.copy_11': 'Ready To Publish',
  'content.readiness.copy_12':
    'All configured review requirements for this publication profile are satisfied.',
  'content.readiness.missing': '{label}: not run yet',
  'content.readiness.stale': '{label}: stale, rerun required',
  'content.readiness.status': '{label}: {status}',
  'content.readiness.unsatisfied': '{label}: not satisfied',
  'content.descriptor.server_description':
    'Bounded, tenant-safe content rows, counts, facets, and continuations.',
});
