/** Pure starter defaults: safe to inventory without a Svelte loader. */
export const english = {
  'app.setup.setup_disabled': 'Local owner setup is disabled.',
  'app.setup.setup_unavailable':
    'Local owner setup is available only from this device.',
  'app.setup.setup_invalid_input':
    'Name, email, and a valid setup token are required.',
  'app.setup.setup_invalid':
    'The setup invitation is invalid, expired, or already used. Reopen the desktop app, or run smrt app stop before smrt app recover, smrt app start, and smrt app open from the app folder.',
  'app.setup.setup_conflict':
    'A workspace with the configured owner tenant slug already exists. Configure ownerTenant with another slug or adoptExisting.',

  'app.language.forbidden': 'Forbidden',
  'app.language.invalidPreference': 'Invalid language preference',
  'app.settings.languageInvalid': 'Invalid language',
  'app.settings.languageScopeInvalid': 'Invalid language scope',
  'app.settings.languageAccessDenied': 'Language settings access denied',
  'app.settings.applicationLanguageAccessDenied':
    'Application language settings access denied',
  'app.settings.signInRequired': 'Sign in required',
  'app.reports.invalidPage': 'Invalid report page',
  'app.reports.notFound': 'Report not found',
  'app.reports.unavailable': 'Report unavailable',
  'app.reports.pageUnavailable': 'Report page unavailable',
  'app.settings.promptSaved': 'Prompt overrides saved.',
  'app.settings.changeDenied': 'You are not allowed to change this setting.',
  'app.settings.changeRefused': 'The change was refused.',
  'app.cookbook.missing': 'This app has no cookbook.',
  'app.notes.signIn': 'Sign in before loading tenant data.',
  'app.notes.selectTenant':
    'Select a tenant through a membership-gated session switch.',
  'app.notes.roleDenied': 'Your active role does not grant {permission}.',
  'app.notes.loadFailed': 'Failed to load notes',
  'app.notes.authenticationRequired':
    'Authentication and an active tenant are required.',
  'app.notes.permissionMissing': 'Missing permission: {permission}',
  'app.notes.titleRequired': 'A title is required.',
  'app.notes.createFailed': 'Failed to create note',

  'template_sveltekit.workflow.step.plan': 'Planning your changes',
  'template_sveltekit.workflow.step.check': 'Checking the proposed changes',
  'template_sveltekit.workflow.note.running':
    'I’m working through your request.',
  'template_sveltekit.workflow.note.checking':
    'I’m checking the proposed changes.',
  'template_sveltekit.workflow.note.waiting_approval':
    'Your changes are ready for your review.',
  'template_sveltekit.workflow.note.stopped': 'This work is paused.',
  'template_sveltekit.workflow.note.failed':
    'I couldn’t finish this request. Please try again.',
  'template_sveltekit.workflow.note.done': 'This work is complete.',
  'template_sveltekit.workflow.note.needs_information':
    'No changes were made. I need a little more information.',
  'template_sveltekit.brand.application_title': 'smrt app',
  'app.settings.title': 'Settings · {application}',
  'app.settings.languageSaveFailed': 'Unable to save language settings.',
  'app.settings.allWorkspaces': 'All workspaces',
  'app.settings.thisWorkspace': 'This workspace',
  'app.home.title': 'Home',
  'app.home.empty': 'Nothing here yet',
  'app.home.description':
    'Add your first object in src/lib/objects, then build pages for it here.',
  'app.nav.settings': 'Settings',
  'app.nav.settingsDescription': 'Appearance, account and layout',
  'app.language.label': 'Language',
  'app.language.apply': 'Change language',
  'app.settings.inference': 'Inference',
  'app.settings.inferenceDescription':
    'Provider, model tiers, aliases, fusions and usage.',
  'app.settings.prompts': 'Prompts',
  'app.settings.promptsDescription':
    'Review and override the prompt text the app uses.',
  'app.settings.languages': 'Languages',
  'app.settings.languagesDescription':
    'Manage languages and interface translations.',
};
export const spanish: Record<keyof typeof english, string> = {
  'app.setup.setup_disabled':
    'La configuración local del propietario está desactivada.',
  'app.setup.setup_unavailable':
    'La configuración local del propietario solo está disponible desde este dispositivo.',
  'app.setup.setup_invalid_input':
    'Se requieren un nombre, un correo electrónico y un token de configuración válido.',
  'app.setup.setup_invalid':
    'La invitación de configuración no es válida, ha caducado o ya se ha utilizado. Vuelve a abrir la aplicación de escritorio, o ejecuta smrt app stop antes de smrt app recover, smrt app start y smrt app open desde la carpeta de la aplicación.',
  'app.setup.setup_conflict':
    'Ya existe un espacio de trabajo con el identificador de propietario configurado. Configura ownerTenant con otro identificador o adoptExisting.',

  'app.language.forbidden': 'Acceso prohibido',
  'app.language.invalidPreference': 'Preferencia de idioma no válida',
  'app.settings.languageInvalid': 'Idioma no válido',
  'app.settings.languageScopeInvalid': 'Ámbito de idioma no válido',
  'app.settings.languageAccessDenied':
    'Acceso denegado a la configuración de idiomas',
  'app.settings.applicationLanguageAccessDenied':
    'Acceso denegado a la configuración de idiomas de la aplicación',
  'app.settings.signInRequired': 'Debes iniciar sesión',
  'app.reports.invalidPage': 'Página de informe no válida',
  'app.reports.notFound': 'No se ha encontrado el informe',
  'app.reports.unavailable': 'Informe no disponible',
  'app.reports.pageUnavailable': 'Página de informe no disponible',
  'app.settings.promptSaved':
    'Se han guardado las instrucciones personalizadas.',
  'app.settings.changeDenied':
    'No tienes permiso para cambiar esta configuración.',
  'app.settings.changeRefused': 'Se ha rechazado el cambio.',
  'app.cookbook.missing': 'Esta aplicación no tiene un recetario.',
  'app.notes.signIn':
    'Inicia sesión antes de cargar los datos del espacio de trabajo.',
  'app.notes.selectTenant':
    'Selecciona un espacio de trabajo mediante un cambio de sesión autorizado por tu membresía.',
  'app.notes.roleDenied': 'Tu rol activo no concede {permission}.',
  'app.notes.loadFailed': 'No se han podido cargar las notas',
  'app.notes.authenticationRequired':
    'Debes iniciar sesión y tener un espacio de trabajo activo.',
  'app.notes.permissionMissing': 'Falta el permiso: {permission}',
  'app.notes.titleRequired': 'Se requiere un título.',
  'app.notes.createFailed': 'No se ha podido crear la nota',

  'template_sveltekit.workflow.step.plan': 'Planificando tus cambios',
  'template_sveltekit.workflow.step.check':
    'Comprobando los cambios propuestos',
  'template_sveltekit.workflow.note.running':
    'Estoy trabajando en tu solicitud.',
  'template_sveltekit.workflow.note.checking':
    'Estoy comprobando los cambios propuestos.',
  'template_sveltekit.workflow.note.waiting_approval':
    'Tus cambios están listos para que los revises.',
  'template_sveltekit.workflow.note.stopped': 'Este trabajo está en pausa.',
  'template_sveltekit.workflow.note.failed':
    'No he podido completar esta solicitud. Inténtalo de nuevo.',
  'template_sveltekit.workflow.note.done': 'Este trabajo está terminado.',
  'template_sveltekit.workflow.note.needs_information':
    'No se ha realizado ningún cambio. Necesito un poco más de información.',
  'template_sveltekit.brand.application_title': 'Aplicación smrt',
  'app.settings.title': 'Configuración · {application}',
  'app.settings.languageSaveFailed':
    'No se ha podido guardar la configuración de idiomas.',
  'app.settings.allWorkspaces': 'Todos los espacios de trabajo',
  'app.settings.thisWorkspace': 'Este espacio de trabajo',
  'app.home.title': 'Inicio',
  'app.home.empty': 'Todavía no hay nada aquí',
  'app.home.description':
    'Añade tu primer objeto en src/lib/objects y crea sus páginas aquí.',
  'app.nav.settings': 'Configuración',
  'app.nav.settingsDescription': 'Apariencia, cuenta y diseño',
  'app.language.label': 'Idioma',
  'app.language.apply': 'Cambiar idioma',
  'app.settings.inference': 'Inferencia',
  'app.settings.inferenceDescription':
    'Proveedor, niveles de modelos, alias, fusiones y uso.',
  'app.settings.prompts': 'Instrucciones',
  'app.settings.promptsDescription':
    'Revisa y personaliza las instrucciones que utiliza la aplicación.',
  'app.settings.languages': 'Idiomas',
  'app.settings.languagesDescription':
    'Gestiona los idiomas y las traducciones de la interfaz.',
};
