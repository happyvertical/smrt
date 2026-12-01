/** Internal persistence for closed credential delegation records. @packageDocumentation */
import { SmrtCollection } from '@happyvertical/smrt-core';
import { CredentialDelegationBinding } from '../models/CredentialDelegationBinding.js';
export class CredentialDelegationBindingCollection extends SmrtCollection<CredentialDelegationBinding> {
  static readonly _itemClass = CredentialDelegationBinding;
}
