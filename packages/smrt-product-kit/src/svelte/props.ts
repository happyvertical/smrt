/** Component props in plain TypeScript, so any compiler can read them. */
import type {
  SupportCategory,
  SupportSubmitResponse,
} from '@happyvertical/smrt-support-contract';
import type { SupportApi } from './api.js';

export interface MyRequestsProps {
  /** A shared client. Default: one built from `basePath` and `fetch`. */
  api?: SupportApi;
  /** Where the kit mounted its routes. Default `/api/support`. */
  basePath?: string;
  fetch?: typeof fetch;
  heading?: string;
  /** Show the visible heading above this section. */
  showHeading?: boolean;
  /** Set false when hidden to release the microphone while preserving the draft. */
  active?: boolean;
  /** Explicit display time zone; defaults to UTC. */
  timeZone?: string;
}

export interface ReportProblemProps {
  /** A shared client. Default: one built from `basePath` and `fetch`. */
  api?: SupportApi;
  /** Where the kit mounted its routes. Default `/api/support`. */
  basePath?: string;
  fetch?: typeof fetch;
  /** Categories offered. Default: every contract category. */
  categories?: readonly SupportCategory[];
  defaultCategory?: SupportCategory;
  heading?: string;
  /** Show the visible heading above this section. */
  showHeading?: boolean;
  /** Set false when hidden to release the microphone while preserving the draft. */
  active?: boolean;
  /** Sent as the report's version, platform and build. */
  clientInfo?: { version?: string; platform?: string; build?: string };
  /** Product-specific fields added to the auto-gathered diagnostics. */
  diagnosticsExtra?: () => Record<string, unknown>;
  /** Called after Work accepted the report. */
  onsubmitted?: (result: SupportSubmitResponse) => void;
}

export interface SupportPanelProps {
  api?: SupportApi;
  basePath?: string;
  heading?: string;
  /** Pass the host dialog visibility when its contents stay mounted. */
  open?: boolean;
  report?: Pick<
    ReportProblemProps,
    | 'categories'
    | 'defaultCategory'
    | 'clientInfo'
    | 'diagnosticsExtra'
    | 'onsubmitted'
  >;
  timeZone?: string;
}
