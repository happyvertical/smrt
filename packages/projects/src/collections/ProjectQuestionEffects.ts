import { SmrtCollection } from '@happyvertical/smrt-core';
import { ProjectQuestionEffect } from '../models/ProjectQuestionEffect.js';

export class ProjectQuestionEffectCollection extends SmrtCollection<ProjectQuestionEffect> {
  static readonly _itemClass = ProjectQuestionEffect;
}
