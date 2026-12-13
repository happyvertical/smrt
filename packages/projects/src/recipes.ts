/**
 * Declared recipes for smrt-projects (#3590, #3604): user-facing units of
 * functionality an app or agent can pick instead of the whole package.
 * The scanner reads these statics into the `recipes` array of `manifest.json`
 * and `smrt-knowledge.json`; nothing here runs at that point.
 *
 * @packageDocumentation
 */

import { SmrtRecipe } from '@happyvertical/smrt-core';
import { Comment } from './models/Comment.js';
import { Issue } from './models/Issue.js';
import { Label } from './models/Label.js';
import { Project } from './models/Project.js';
import { ProjectDecision } from './models/ProjectDecision.js';
import { ProjectGovernanceEvent } from './models/ProjectGovernanceEvent.js';
import { ProjectQuestion } from './models/ProjectQuestion.js';
import { ProjectQuestionEffect } from './models/ProjectQuestionEffect.js';
import { ProjectWaitingItem } from './models/ProjectWaitingItem.js';

/** Projects: Track projects and the issues, labels and comments inside them. */
export class ProjectTrackerRecipe extends SmrtRecipe {
  static id = 'projects.tracker';
  static help = './tracker.recipe.md';
  static label = 'Projects';
  static labelKey = 'projects.recipe.projects';
  static summary =
    'Track projects and the issues, labels and comments inside them.';
  static summaryKey =
    'projects.recipe.track_projects_and_the_issues_labels_and_comments_inside_them';
  static synonyms = ['issues', 'tasks', 'tickets', 'bugs', 'kanban'];
  static section = {
    id: 'projects',
    label: 'Projects',
    labelKey: 'projects.recipe.projects',
    icon: 'briefcase',
    description: 'Projects, their issues, labels and comments.',
    descriptionKey: 'projects.recipe.projects_their_issues_labels_and_comments',
  };
  static models = [Project, Issue, Label, Comment];
  static nav = [
    {
      // Not "Projects": that is the section the recipe suggests.
      label: 'All projects',
      labelKey: 'projects.recipe.all_projects',
      model: Project,
      icon: 'folder',
      description: 'Bigger jobs broken into steps you can follow.',
      descriptionKey:
        'projects.recipe.bigger_jobs_broken_into_steps_you_can_follow',
    },
    {
      label: 'Issues',
      labelKey: 'projects.recipe.issues',
      model: Issue,
      icon: 'wrench',
      description: 'Problems and to-dos to track until they are done.',
      descriptionKey:
        'projects.recipe.problems_and_to_dos_to_track_until_they_are_done',
    },
    {
      label: 'Labels',
      labelKey: 'projects.recipe.labels',
      model: Label,
      icon: 'tag',
      description: 'Tags to sort your projects and issues your way.',
      descriptionKey:
        'projects.recipe.tags_to_sort_your_projects_and_issues_your_way',
    },
  ];
  static options = {
    Project: {
      fields: {
        projectId: { visibility: 'hidden' },
        projectNumber: { visibility: 'hidden' },
        providerType: { visibility: 'hidden' },
        tokenConfigKey: { visibility: 'hidden' },
        statuses: { visibility: 'hidden' },
        fields: { visibility: 'hidden' },
        statusFieldId: { visibility: 'hidden' },
        statusOptions: { visibility: 'hidden' },
        lastSyncedAt: { visibility: 'hidden' },
      },
    },
    Issue: {
      fields: {
        nodeId: { visibility: 'hidden' },
        originalBody: { visibility: 'hidden' },
        synthesisCount: { visibility: 'hidden' },
        lastSyncedAt: { visibility: 'hidden' },
        commentsCount: { visibility: 'hidden' },
        repositoryId: { visibility: 'hidden' },
        number: { visibility: 'hidden' },
      },
    },
    Comment: {
      fields: {
        commentId: { visibility: 'hidden' },
        url: { visibility: 'hidden' },
      },
    },
    Label: { fields: { repositoryId: { visibility: 'hidden' } } },
  } as const;
}

/**
 * Questions: ask, answer and track what is waiting for a person. The models
 * have no generated API; the host mounts `createProjectQuestionSurface` and
 * hands the screens a client with `setProjectQuestionsHost`.
 */
export class ProjectQuestionsRecipe extends SmrtRecipe {
  static id = 'projects.questions';
  static help = './questions.recipe.md';
  static label = 'Questions';
  static labelKey = 'projects.recipe.questions';
  static summary = 'Ask and answer questions, and see what is waiting on you.';
  static summaryKey =
    'projects.recipe.ask_and_answer_questions_and_see_what_is_waiting';
  static synonyms = ['decisions', 'approvals', 'inbox', 'waiting on me'];
  static runtime = 'server' as const;
  static section = {
    id: 'inbox',
    label: 'Inbox',
    labelKey: 'projects.recipe.inbox',
    icon: 'chat',
    description: 'Questions and decisions waiting for an answer.',
    descriptionKey:
      'projects.recipe.questions_and_decisions_waiting_for_an_answer',
  };
  static models = [
    ProjectQuestion,
    ProjectWaitingItem,
    ProjectDecision,
    ProjectGovernanceEvent,
    ProjectQuestionEffect,
  ];
  static nav = [
    {
      label: 'Questions',
      labelKey: 'projects.recipe.questions',
      model: ProjectQuestion,
      icon: 'chat',
      description: 'Every question and its answer.',
      descriptionKey: 'projects.recipe.every_question_and_its_answer',
      badge: {
        count: 'projects.questions.pending',
        label: 'Open questions',
        labelKey: 'projects.recipe.open_questions',
      },
    },
    {
      label: 'Waiting',
      labelKey: 'projects.recipe.waiting',
      model: ProjectWaitingItem,
      icon: 'calendar',
      description: 'Decisions that come with a recommendation.',
      descriptionKey:
        'projects.recipe.decisions_that_come_with_a_recommendation',
      badge: {
        count: 'projects.questions.waiting',
        label: 'Waiting on you',
        labelKey: 'projects.recipe.waiting_on_you',
      },
    },
  ];
  static surfaces = [
    {
      kind: 'route',
      path: '/m/projects/ProjectQuestion/',
      export:
        '@happyvertical/smrt-projects/svelte/questions#ProjectQuestionList',
      label: 'Questions',
      labelKey: 'projects.recipe.questions',
    },
    {
      kind: 'route',
      path: '/m/projects/ProjectWaitingItem/',
      export:
        '@happyvertical/smrt-projects/svelte/questions#ProjectWaitingList',
      label: 'Waiting',
      labelKey: 'projects.recipe.waiting',
    },
    {
      kind: 'widget',
      type: 'question-stepper',
      export:
        '@happyvertical/smrt-projects/svelte/questions#ProjectQuestionStepper',
      label: 'Questions for you',
      labelKey: 'projects.recipe.questions_for_you',
      sectionDefault: true,
      defaultSpan: 4,
    },
  ] as const;
}
