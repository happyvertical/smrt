import { assembleApplicationCatalog } from '@happyvertical/smrt-ui/i18n/catalog-tools';
import { enumSpanishMessages } from './enum-catalog.es.js';
import { enumEnglishMessages } from './enum-messages.js';
import { fieldSpanishMessages } from './field-catalog.es.js';
import { fieldEnglishMessages } from './field-messages.js';
import { interfaceSpanishMessages } from './handler-catalog.es.js';
import { interfaceEnglishMessages } from './handler-messages.js';

/** Pure authored recipe presentation inventory; no component/runtime imports. */
const enumBaseMessageCatalog = {
  packageName: '@happyvertical/smrt-education',
  messages: [
    ...Object.entries(interfaceEnglishMessages).map(([key, template]) => ({
      key,
      locale: 'en',
      template,
    })),
    ...Object.entries(interfaceSpanishMessages).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
    ...Object.entries(fieldEnglishMessages).map(([key, template]) => ({
      key,
      locale: 'en',
      template,
    })),
    ...Object.entries(fieldSpanishMessages).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
    {
      key: 'education.recipes.education.catalog.label',
      locale: 'en',
      template: 'Course catalog',
    },
    {
      key: 'education.recipes.education.catalog.summary',
      locale: 'en',
      template:
        'Organize courses, sections, lessons, and their authorized learning materials.',
    },
    {
      key: 'education.recipes.education.catalog.section.label',
      locale: 'en',
      template: 'Education',
    },
    {
      key: 'education.recipes.education.catalog.section.description',
      locale: 'en',
      template: 'Courses and lessons for learning.',
    },
    {
      key: 'education.recipes.education.catalog.nav.course.label',
      locale: 'en',
      template: 'Courses',
    },
    {
      key: 'education.recipes.education.catalog.nav.course.description',
      locale: 'en',
      template: 'Courses available to this family.',
    },
    {
      key: 'education.recipes.education.catalog.nav.course.noun',
      locale: 'en',
      template: 'course',
    },
    {
      key: 'education.recipes.education.learner.label',
      locale: 'en',
      template: 'Learners',
    },
    {
      key: 'education.recipes.education.learner.summary',
      locale: 'en',
      template: 'Plan learner curricula and retain enrollment-scoped progress.',
    },
    {
      key: 'education.recipes.education.learner.section.label',
      locale: 'en',
      template: 'Education',
    },
    {
      key: 'education.recipes.education.learner.section.description',
      locale: 'en',
      template: 'Courses and lessons for learning.',
    },
    {
      key: 'education.recipes.education.learner.nav.learner.label',
      locale: 'en',
      template: 'Learners',
    },
    {
      key: 'education.recipes.education.learner.nav.learner.description',
      locale: 'en',
      template: 'Authorized learners in this family.',
    },
    {
      key: 'education.recipes.education.learner.nav.learner.noun',
      locale: 'en',
      template: 'learner',
    },
    {
      key: 'education.recipes.education.supervisor.label',
      locale: 'en',
      template: 'Homeschool groups',
    },
    {
      key: 'education.recipes.education.supervisor.summary',
      locale: 'en',
      template:
        'Review parent-authorized learning work and retain revision-bound comments.',
    },
    {
      key: 'education.recipes.education.supervisor.section.label',
      locale: 'en',
      template: 'Education',
    },
    {
      key: 'education.recipes.education.supervisor.section.description',
      locale: 'en',
      template: 'Courses and lessons for learning.',
    },
    {
      key: 'education.recipes.education.supervisor.nav.educationgroup.label',
      locale: 'en',
      template: 'Groups',
    },
    {
      key: 'education.recipes.education.supervisor.nav.educationgroup.description',
      locale: 'en',
      template: 'Groups and currently authorized shared learning work.',
    },
    {
      key: 'education.recipes.education.supervisor.nav.educationgroup.noun',
      locale: 'en',
      template: 'group',
    },
    {
      key: 'education.recipes.education.catalog.label',
      locale: 'es',
      template: 'Catálogo de cursos',
    },
    {
      key: 'education.recipes.education.catalog.summary',
      locale: 'es',
      template:
        'Organiza cursos, secciones, lecciones y sus materiales de aprendizaje autorizados.',
    },
    {
      key: 'education.recipes.education.catalog.section.label',
      locale: 'es',
      template: 'Educación',
    },
    {
      key: 'education.recipes.education.catalog.section.description',
      locale: 'es',
      template: 'Cursos y lecciones para aprender.',
    },
    {
      key: 'education.recipes.education.catalog.nav.course.label',
      locale: 'es',
      template: 'Cursos',
    },
    {
      key: 'education.recipes.education.catalog.nav.course.description',
      locale: 'es',
      template: 'Cursos disponibles para esta familia.',
    },
    {
      key: 'education.recipes.education.catalog.nav.course.noun',
      locale: 'es',
      template: 'curso',
    },
    {
      key: 'education.recipes.education.learner.label',
      locale: 'es',
      template: 'Estudiantes',
    },
    {
      key: 'education.recipes.education.learner.summary',
      locale: 'es',
      template:
        'Planifica programas de estudio y conserva el progreso vinculado a cada matrícula.',
    },
    {
      key: 'education.recipes.education.learner.section.label',
      locale: 'es',
      template: 'Educación',
    },
    {
      key: 'education.recipes.education.learner.section.description',
      locale: 'es',
      template: 'Cursos y lecciones para aprender.',
    },
    {
      key: 'education.recipes.education.learner.nav.learner.label',
      locale: 'es',
      template: 'Estudiantes',
    },
    {
      key: 'education.recipes.education.learner.nav.learner.description',
      locale: 'es',
      template: 'Estudiantes autorizados de esta familia.',
    },
    {
      key: 'education.recipes.education.learner.nav.learner.noun',
      locale: 'es',
      template: 'estudiante',
    },
    {
      key: 'education.recipes.education.supervisor.label',
      locale: 'es',
      template: 'Grupos de educación en casa',
    },
    {
      key: 'education.recipes.education.supervisor.summary',
      locale: 'es',
      template:
        'Revisa el trabajo de aprendizaje autorizado por los padres y conserva los comentarios vinculados a cada revisión.',
    },
    {
      key: 'education.recipes.education.supervisor.section.label',
      locale: 'es',
      template: 'Educación',
    },
    {
      key: 'education.recipes.education.supervisor.section.description',
      locale: 'es',
      template: 'Cursos y lecciones para aprender.',
    },
    {
      key: 'education.recipes.education.supervisor.nav.educationgroup.label',
      locale: 'es',
      template: 'Grupos',
    },
    {
      key: 'education.recipes.education.supervisor.nav.educationgroup.description',
      locale: 'es',
      template:
        'Los grupos y el trabajo compartido de aprendizaje autorizado actualmente.',
    },
    {
      key: 'education.recipes.education.supervisor.nav.educationgroup.noun',
      locale: 'es',
      template: 'grupo',
    },
  ],
};

/** Pure qualified presentation defaults join the owning inventory once. */
const completeMessageCatalog = {
  packageName: enumBaseMessageCatalog.packageName,
  messages: [
    ...enumBaseMessageCatalog.messages,
    ...Object.entries(enumEnglishMessages).map(([key, template]) => ({
      key,
      locale: 'en',
      template,
    })),
    ...Object.entries(enumSpanishMessages).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
  ],
};

export const messageCatalog = assembleApplicationCatalog(
  [completeMessageCatalog],
  completeMessageCatalog.packageName,
);
