import { SmrtRecipe } from '@happyvertical/smrt-core';
import { Course, CourseSection, Lesson } from './catalog.js';
import {
  EducationGroup,
  GroupLearnerInvitation,
  GroupLearnerMembership,
  GroupLearnerRosterEntry,
  GroupRevisionComment,
  GroupSharingPolicy,
} from './group-sharing-models.js';
import { Curriculum, Enrollment, Learner, LessonProgress } from './learners.js';
import { LessonAsset } from './lesson-assets.js';

export class EducationCatalogRecipe extends SmrtRecipe {
  static id = 'education.catalog';
  static help = './education-catalog.recipe.md';
  static label = 'Course catalog';
  static labelKey = 'education.recipes.education.catalog.label';
  static summary =
    'Organize courses, sections, lessons, and their authorized learning materials.';
  static summaryKey = 'education.recipes.education.catalog.summary';
  static synonyms = ['courses', 'lessons', 'curriculum catalog'];
  static section = {
    id: 'education',
    label: 'Education',
    labelKey: 'education.recipes.education.catalog.section.label',
    icon: 'folder',
    description: 'Courses and lessons for learning.',
    descriptionKey: 'education.recipes.education.catalog.section.description',
  };
  static models = [Course, CourseSection, Lesson, LessonAsset];
  static runtime = 'both' as const;
  static nav = [
    {
      label: 'Courses',
      labelKey: 'education.recipes.education.catalog.nav.course.label',
      model: Course,
      icon: 'folder',
      description: 'Courses available to this family.',
      descriptionKey:
        'education.recipes.education.catalog.nav.course.description',
      noun: 'course',
      nounKey: 'education.recipes.education.catalog.nav.course.noun',
    },
  ];
}

/** Metadata for host composition; never grants generated CRUD authority. */
export class EducationLearnerRecipe extends SmrtRecipe {
  static id = 'education.learner';
  static help = './education-learner.recipe.md';
  static label = 'Learners';
  static labelKey = 'education.recipes.education.learner.label';
  static summary =
    'Plan learner curricula and retain enrollment-scoped progress.';
  static summaryKey = 'education.recipes.education.learner.summary';
  static synonyms = ['learners', 'enrollments', 'learning progress'];
  static section = {
    id: 'education',
    label: 'Education',
    labelKey: 'education.recipes.education.learner.section.label',
    icon: 'folder',
    description: 'Courses and lessons for learning.',
    descriptionKey: 'education.recipes.education.learner.section.description',
  };
  static models = [Learner, Curriculum, Enrollment, LessonProgress];
  static runtime = 'both' as const;
  static nav = [
    {
      label: 'Learners',
      labelKey: 'education.recipes.education.learner.nav.learner.label',
      model: Learner,
      icon: 'users',
      description: 'Authorized learners in this family.',
      descriptionKey:
        'education.recipes.education.learner.nav.learner.description',
      noun: 'learner',
      nounKey: 'education.recipes.education.learner.nav.learner.noun',
    },
  ];
}

/** Group composition metadata; hosts retain all session and route authority. */
export class EducationSupervisorRecipe extends SmrtRecipe {
  static id = 'education.supervisor';
  static help = './education-supervisor.recipe.md';
  static label = 'Homeschool groups';
  static labelKey = 'education.recipes.education.supervisor.label';
  static summary =
    'Review parent-authorized learning work and retain revision-bound comments.';
  static summaryKey = 'education.recipes.education.supervisor.summary';
  static synonyms = ['homeschool groups', 'supervisor review'];
  static section = {
    id: 'education',
    label: 'Education',
    labelKey: 'education.recipes.education.supervisor.section.label',
    icon: 'users',
    description: 'Courses and lessons for learning.',
    descriptionKey:
      'education.recipes.education.supervisor.section.description',
  };
  static models = [
    EducationGroup,
    GroupLearnerInvitation,
    GroupLearnerMembership,
    GroupLearnerRosterEntry,
    GroupSharingPolicy,
    GroupRevisionComment,
  ];
  static runtime = 'both' as const;
  static nav = [
    {
      label: 'Groups',
      labelKey:
        'education.recipes.education.supervisor.nav.educationgroup.label',
      model: EducationGroup,
      icon: 'users',
      description: 'Groups and currently authorized shared learning work.',
      descriptionKey:
        'education.recipes.education.supervisor.nav.educationgroup.description',
      noun: 'group',
      nounKey: 'education.recipes.education.supervisor.nav.educationgroup.noun',
    },
  ];
}
