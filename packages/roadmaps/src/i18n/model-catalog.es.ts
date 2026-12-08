/** Spanish captions and sourced help for exposed stock Cookbook models. */
export const modelSpanishMessages = {
  'roadmaps.models.RoadmapBlocker.label': 'Bloqueo de hoja de ruta',
  'roadmaps.models.RoadmapBlocker.description':
    'Un vínculo de bloqueo entre dos elementos de una hoja de ruta: el primero no puede terminar hasta que el segundo esté hecho o no aplique.',
  'roadmaps.models.RoadmapChange.label': 'Cambio de hoja de ruta',
  'roadmaps.models.RoadmapChange.description':
    'Una entrada del registro de cambios de la hoja de ruta: quién, un agente o una persona, cambió qué y cuándo.',
  'roadmaps.models.RoadmapGroup.label': 'Grupo de hoja de ruta',
  'roadmaps.models.RoadmapGroup.description':
    'Un grupo con nombre de la hoja de ruta de un sujeto, como producto, diseño o legal. Cada elemento está en exactamente un grupo.',
  'roadmaps.models.RoadmapItem.label': 'Elemento de hoja de ruta',
  'roadmaps.models.RoadmapItem.description':
    'Un elemento de la hoja de ruta de un sujeto: un grupo, un estado, evidencia, aprobación opcional del propietario y los elementos que lo bloquean.',
  'roadmaps.models.RoadmapWorkLink.label': 'Vínculo de trabajo de hoja de ruta',
  'roadmaps.models.RoadmapWorkLink.description':
    'Una referencia de un elemento de la hoja de ruta a un registro de trabajo por tipo e id, con si ese trabajo terminó.',
} as const;
