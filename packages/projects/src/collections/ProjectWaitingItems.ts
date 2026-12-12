import { SmrtCollection } from '@happyvertical/smrt-core';
import { ProjectWaitingItem } from '../models/ProjectWaitingItem.js';

export class ProjectWaitingItemCollection extends SmrtCollection<ProjectWaitingItem> {
  static readonly _itemClass = ProjectWaitingItem;
}
