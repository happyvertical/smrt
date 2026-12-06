import type { ReportFieldInfo } from '../describe.js';
/** Serialized public field metadata; node registry test proves this exact caption projection. */
export const captionFields = [
  {
    name: 'region',
    label: 'Geographic region',
    labelKey: 'fixture.region',
    type: 'string',
  },
] as const satisfies readonly ReportFieldInfo[];
