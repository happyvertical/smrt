import type { SupportOperationName } from '@happyvertical/smrt-product-kit/support/operations';
import type {
  ReportProblemProps,
  SupportApi,
} from '@happyvertical/smrt-product-kit/svelte';
import type { RecipeSettingsHost } from '../recipe-settings/types.js';

export interface SupportCenterProps
  extends Pick<ReportProblemProps, 'clientInfo' | 'diagnosticsExtra'>,
    Pick<
      RecipeSettingsHost<SupportOperationName>,
      'agentTools' | 'confirmToolWrite' | 'onchange'
    > {
  /** A shared client. Default: one built from `basePath`. */
  api?: SupportApi;
  /** Where the host mounted the support routes. Default `/api/support`. */
  basePath?: string;
  /** Display time zone of the request list; defaults to UTC. */
  timeZone?: string;
}
