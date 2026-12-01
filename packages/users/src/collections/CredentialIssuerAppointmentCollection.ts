/** Internal persistence for closed credential delegation records. @packageDocumentation */
import { SmrtCollection } from '@happyvertical/smrt-core';
import { CredentialIssuerAppointment } from '../models/CredentialIssuerAppointment.js';
export class CredentialIssuerAppointmentCollection extends SmrtCollection<CredentialIssuerAppointment> {
  static readonly _itemClass = CredentialIssuerAppointment;
}
