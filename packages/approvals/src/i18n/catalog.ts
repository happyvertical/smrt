import { enumSpanishMessages } from './enum-catalog.es.js';
import { enumEnglishMessages } from './enum-messages.js';
import { fieldSpanishMessages } from './field-catalog.es.js';
import { fieldEnglishMessages } from './field-messages.js';
import { modelSpanishMessages } from './model-catalog.es.js';
import { modelEnglishMessages } from './model-messages.js';
import { modelPluralSpanishMessages } from './model-plural-catalog.es.js';
import { modelPluralEnglishMessages } from './model-plural-messages.js';
import { packageSpanishMessages } from './package-catalog.es.js';
import { packageEnglishMessages } from './package-messages.js';

/** Pure authored recipe presentation inventory; no component/runtime imports. */
const baseMessageCatalog = {
  packageName: '@happyvertical/smrt-approvals',
  messages: [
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
      key: 'approvals.recipes.approvals.requests.label',
      locale: 'en',
      template: 'Approvals',
    },
    {
      key: 'approvals.recipes.approvals.requests.summary',
      locale: 'en',
      template:
        'See what is waiting for a yes, who decided what, and the rules each kind of approval follows.',
    },
    {
      key: 'approvals.recipes.approvals.requests.section.label',
      locale: 'en',
      template: 'Approvals',
    },
    {
      key: 'approvals.recipes.approvals.requests.section.description',
      locale: 'en',
      template: 'Who has to say yes before something happens.',
    },
    {
      key: 'approvals.recipes.approvals.requests.nav.approvalrequest.label',
      locale: 'en',
      template: 'Requests',
    },
    {
      key: 'approvals.recipes.approvals.requests.nav.approvalrequest.description',
      locale: 'en',
      template:
        'Everything waiting for a yes or already decided, and where each one stands.',
    },
    {
      key: 'approvals.recipes.approvals.requests.nav.approvalrequest.noun',
      locale: 'en',
      template: 'request',
    },
    {
      key: 'approvals.recipes.approvals.requests.nav.approvalevent.label',
      locale: 'en',
      template: 'History',
    },
    {
      key: 'approvals.recipes.approvals.requests.nav.approvalevent.description',
      locale: 'en',
      template: 'Who did what on each request, and when.',
    },
    {
      key: 'approvals.recipes.approvals.requests.nav.approvalevent.noun',
      locale: 'en',
      template: 'history entry',
    },
    {
      key: 'approvals.recipes.approvals.requests.nav.approvalpolicy.label',
      locale: 'en',
      template: 'Policies',
    },
    {
      key: 'approvals.recipes.approvals.requests.nav.approvalpolicy.description',
      locale: 'en',
      template:
        'The rules for each kind of approval: how many people must agree and how long a request lasts.',
    },
    {
      key: 'approvals.recipes.approvals.requests.nav.approvalpolicy.noun',
      locale: 'en',
      template: 'policy',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalrequest.fields.requestedby.label',
      locale: 'en',
      template: 'Requested by',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalrequest.fields.requestedbytype.label',
      locale: 'en',
      template: 'Requested by a',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalrequest.fields.expiresat.label',
      locale: 'en',
      template: 'Expires',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalrequest.fields.decidedat.label',
      locale: 'en',
      template: 'Decided on',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalrequest.fields.subjecttype.label',
      locale: 'en',
      template: 'What it is about',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalrequest.fields.subjectid.label',
      locale: 'en',
      template: 'Which one',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalrequest.fields.requiredapprovals.label',
      locale: 'en',
      template: 'Approvals needed',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalrequest.fields.approvalcount.label',
      locale: 'en',
      template: 'Approvals so far',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalrequest.fields.consumedat.label',
      locale: 'en',
      template: 'Used on',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalrequest.fields.consumedby.label',
      locale: 'en',
      template: 'Used by',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalevent.fields.requestid.label',
      locale: 'en',
      template: 'Request',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalevent.fields.type.label',
      locale: 'en',
      template: 'What happened',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalevent.fields.actorid.label',
      locale: 'en',
      template: 'Who',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalevent.fields.actortype.label',
      locale: 'en',
      template: 'Who it was',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalevent.fields.occurredat.label',
      locale: 'en',
      template: 'When',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalevent.fields.selfapproved.label',
      locale: 'en',
      template: 'Decided by the requester',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalpolicy.fields.requiredapprovals.label',
      locale: 'en',
      template: 'Approvals needed',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalpolicy.fields.ttlms.label',
      locale: 'en',
      template: 'Time limit in milliseconds',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalpolicy.fields.requiredpermission.label',
      locale: 'en',
      template: 'Extra permission needed',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalpolicy.fields.updatedby.label',
      locale: 'en',
      template: 'Last changed by',
    },
    {
      key: 'approvals.recipes.approvals.requests.label',
      locale: 'es',
      template: 'Aprobaciones',
    },
    {
      key: 'approvals.recipes.approvals.requests.summary',
      locale: 'es',
      template:
        'Consulta qué está pendiente de aprobación, quién tomó cada decisión y las reglas de cada tipo de aprobación.',
    },
    {
      key: 'approvals.recipes.approvals.requests.section.label',
      locale: 'es',
      template: 'Aprobaciones',
    },
    {
      key: 'approvals.recipes.approvals.requests.section.description',
      locale: 'es',
      template: 'Quién debe aprobar algo antes de que ocurra.',
    },
    {
      key: 'approvals.recipes.approvals.requests.nav.approvalrequest.label',
      locale: 'es',
      template: 'Solicitudes',
    },
    {
      key: 'approvals.recipes.approvals.requests.nav.approvalrequest.description',
      locale: 'es',
      template:
        'Todo lo pendiente de aprobación o ya decidido, y el estado de cada solicitud.',
    },
    {
      key: 'approvals.recipes.approvals.requests.nav.approvalrequest.noun',
      locale: 'es',
      template: 'solicitud',
    },
    {
      key: 'approvals.recipes.approvals.requests.nav.approvalevent.label',
      locale: 'es',
      template: 'Historial',
    },
    {
      key: 'approvals.recipes.approvals.requests.nav.approvalevent.description',
      locale: 'es',
      template: 'Quién hizo qué en cada solicitud y cuándo.',
    },
    {
      key: 'approvals.recipes.approvals.requests.nav.approvalevent.noun',
      locale: 'es',
      template: 'entrada de historial',
    },
    {
      key: 'approvals.recipes.approvals.requests.nav.approvalpolicy.label',
      locale: 'es',
      template: 'Políticas',
    },
    {
      key: 'approvals.recipes.approvals.requests.nav.approvalpolicy.description',
      locale: 'es',
      template:
        'Las reglas de cada tipo de aprobación: cuántas personas deben estar de acuerdo y cuánto dura una solicitud.',
    },
    {
      key: 'approvals.recipes.approvals.requests.nav.approvalpolicy.noun',
      locale: 'es',
      template: 'política',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalrequest.fields.requestedby.label',
      locale: 'es',
      template: 'Solicitado por',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalrequest.fields.requestedbytype.label',
      locale: 'es',
      template: 'Tipo de solicitante',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalrequest.fields.expiresat.label',
      locale: 'es',
      template: 'Caduca',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalrequest.fields.decidedat.label',
      locale: 'es',
      template: 'Fecha de decisión',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalrequest.fields.subjecttype.label',
      locale: 'es',
      template: 'Asunto',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalrequest.fields.subjectid.label',
      locale: 'es',
      template: 'Elemento',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalrequest.fields.requiredapprovals.label',
      locale: 'es',
      template: 'Aprobaciones necesarias',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalrequest.fields.approvalcount.label',
      locale: 'es',
      template: 'Aprobaciones hasta ahora',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalrequest.fields.consumedat.label',
      locale: 'es',
      template: 'Fecha de uso',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalrequest.fields.consumedby.label',
      locale: 'es',
      template: 'Usado por',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalevent.fields.requestid.label',
      locale: 'es',
      template: 'Solicitud',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalevent.fields.type.label',
      locale: 'es',
      template: 'Qué ocurrió',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalevent.fields.actorid.label',
      locale: 'es',
      template: 'Quién',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalevent.fields.actortype.label',
      locale: 'es',
      template: 'Quién fue',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalevent.fields.occurredat.label',
      locale: 'es',
      template: 'Cuándo',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalevent.fields.selfapproved.label',
      locale: 'es',
      template: 'Decidido por el solicitante',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalpolicy.fields.requiredapprovals.label',
      locale: 'es',
      template: 'Aprobaciones necesarias',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalpolicy.fields.ttlms.label',
      locale: 'es',
      template: 'Plazo en milisegundos',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalpolicy.fields.requiredpermission.label',
      locale: 'es',
      template: 'Permiso adicional necesario',
    },
    {
      key: 'approvals.recipes.approvals.requests.options.approvalpolicy.fields.updatedby.label',
      locale: 'es',
      template: 'Último cambio realizado por',
    },
  ],
};

/** Pure qualified presentation defaults join the owning inventory once. */
export const messageCatalog = {
  packageName: baseMessageCatalog.packageName,
  messages: [
    ...baseMessageCatalog.messages,
    ...Object.entries(modelEnglishMessages).map(([key, template]) => ({
      key,
      locale: 'en',
      template,
    })),
    ...Object.entries(modelSpanishMessages).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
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
    ...Object.entries(modelPluralEnglishMessages).map(([key, template]) => ({
      key,
      locale: 'en',
      template,
    })),
    ...Object.entries(modelPluralSpanishMessages).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
    ...Object.entries(packageEnglishMessages).map(([key, template]) => ({
      key,
      locale: 'en',
      template,
    })),
    ...Object.entries(packageSpanishMessages).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
  ],
};
