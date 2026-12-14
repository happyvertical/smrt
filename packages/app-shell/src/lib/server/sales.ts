import { hostFor, requireLocalProfile } from './host.ts';
import { type Principal, principalFor } from './owner.ts';

async function localSaleHost(owner: Principal) {
  await requireLocalProfile('Sale posting');
  const host = await hostFor('live');
  return { host, principal: principalFor(owner, host.def) };
}

export async function postSale(owner: Principal, id: string) {
  const { host, principal } = await localSaleHost(owner);
  return host.postSale(principal, id);
}

export async function createPostedSale(owner: Principal, data: unknown) {
  const { host, principal } = await localSaleHost(owner);
  return host.createPostedSale(principal, data);
}
