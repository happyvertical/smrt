/** Server-safe inventory; no component imports or global registration. */
import type { ApplicationMessageCatalog } from '@happyvertical/smrt-ui/i18n/catalog';
import { messageCatalog as english } from './catalog.generated.js';

const spanishMessages: Record<string, string> = {
  'tenancy.metadata.slots.tenant-card.label': 'Tarjeta de organización',
  'tenancy.metadata.slots.tenant-card.description':
    'Tarjeta de información y gestión de la organización',
  'tenancy.metadata.slots.tenant-switcher.label': 'Selector de organización',
  'tenancy.metadata.slots.tenant-switcher.description':
    'Menú desplegable para cambiar de organización',
  'tenancy.metadata.displayName': 'Organizaciones',
  'tenancy.metadata.description':
    'Marco de varias organizaciones con aislamiento automático',
  'tenancy.playground.tenant-card.title': 'Tarjeta de organización',
  'tenancy.playground.tenant-card.description':
    'Tarjeta de identidad y estado de la organización con recuento de miembros y acciones opcionales.',
  'tenancy.playground.tenant-switcher.title': 'Selector de organización',
  'tenancy.playground.tenant-switcher.description':
    'Selector de organización según membresías para aplicaciones de varias organizaciones.',
  'tenancy.playground.mock': 'Datos de ejemplo',

  'tenancy.tenant_card.edit': 'Editar',
  'tenancy.tenant_card.delete': 'Eliminar',
  'tenancy.tenant_card.active': 'Activo',
  'tenancy.tenant_card.inactive': 'Inactivo',
  'tenancy.tenant_card.suspended': 'Suspendido',
  'tenancy.tenant_card.archived': 'Archivado',
  'tenancy.tenant_card.unknown_status': 'Estado desconocido',
  'tenancy.tenant_card.member_one': '{count} miembro',
  'tenancy.tenant_card.member_other': '{count} miembros',
  'tenancy.tenant_switcher.unknown': 'Organización desconocida',
  'tenancy.tenant_switcher.label': 'Cambiar de organización',
};
export const messageCatalog: ApplicationMessageCatalog = {
  packageName: english.packageName,
  messages: [
    ...english.messages,
    ...Object.entries(spanishMessages).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
  ],
};
