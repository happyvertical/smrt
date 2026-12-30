import { SmrtCollection } from '@happyvertical/smrt-core';
import { MailDeletion } from '../models/MailDeletion.js';

export class MailDeletionCollection extends SmrtCollection<MailDeletion> {
  static readonly _itemClass = MailDeletion;
}
