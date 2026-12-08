/** English captions and sourced help for exposed stock Cookbook models. */
export const modelEnglishMessages = {
  'roadmaps.models.RoadmapBlocker.label': 'Roadmap Blocker',
  'roadmaps.models.RoadmapBlocker.description':
    'One "blocked by" link between two items of a roadmap: the first item cannot finish until the second is done or not applicable.',
  'roadmaps.models.RoadmapChange.label': 'Roadmap Change',
  'roadmaps.models.RoadmapChange.description':
    'One entry in the roadmap change ledger: who, an agent or a person, changed what and when.',
  'roadmaps.models.RoadmapGroup.label': 'Roadmap Group',
  'roadmaps.models.RoadmapGroup.description':
    'A named group of a subject roadmap, such as product, design or legal. Every item sits in exactly one group.',
  'roadmaps.models.RoadmapItem.label': 'Roadmap Item',
  'roadmaps.models.RoadmapItem.description':
    'One item in a subject roadmap: a group, a status, evidence, optional owner sign-off, and the items it is blocked by.',
  'roadmaps.models.RoadmapWorkLink.label': 'Roadmap Work Link',
  'roadmaps.models.RoadmapWorkLink.description':
    'A reference from a roadmap item to a work record by type and id, with whether that work has finished.',
} as const;
