import {
  businessSettingRequirements,
  documentSettingFragments,
  getBusinessSettings,
} from '../../engine/business-settings.ts';
import { getHost } from './host.ts';
import { type Principal, requireOwner, runAs } from './owner.ts';

export async function readBusinessSettings(owner: Principal) {
  await requireOwner(owner);
  return runAs(owner, async () => {
    const { def } = await getHost();
    const settings = getBusinessSettings(def);
    return {
      revision: settings?.revision ?? 0,
      values: settings?.values ?? {},
      requirements: businessSettingRequirements(documentSettingFragments(def)),
    };
  });
}
