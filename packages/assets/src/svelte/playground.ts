function createPreviewAssetUri(label: string, accent: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800">
    <defs>
      <linearGradient id="bg" x1="0%" x2="100%" y1="0%" y2="100%">
        <stop offset="0%" stop-color="${accent}" />
        <stop offset="100%" stop-color="#0f172a" />
      </linearGradient>
    </defs>
    <rect width="1200" height="800" fill="url(#bg)" rx="48" />
    <circle cx="260" cy="220" r="110" fill="rgba(255,255,255,0.16)" />
    <path d="M120 620L430 330l210 190 150-120 290 220H120z" fill="rgba(255,255,255,0.22)" />
    <text x="96" y="126" fill="#e2e8f0" font-size="64" font-family="Arial, sans-serif" font-weight="700">${label}</text>
    <text x="96" y="690" fill="#cbd5e1" font-size="34" font-family="Arial, sans-serif">SMRT Assets preview</text>
  </svg>`;

  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

/** Browser-safe mock data for the Asset Grid playground entry. */
export const assetGridMockAssets = [
  {
    id: 'asset-harbor-map',
    name: 'Harbor Map',
    description: 'Annotated port operations map for logistics planning.',
    sourceUri: createPreviewAssetUri('Harbor Map', '#0891b2'),
    mimeType: 'image/png',
    createdAt: '2026-03-11T09:15:00.000Z',
    updatedAt: '2026-03-18T15:44:00.000Z',
    statusSlug: 'active',
    alt: 'Stylized harbor map with highlighted shipping lanes.',
  },
  {
    id: 'asset-spring-lookbook',
    name: 'Spring Lookbook',
    description: 'Photography sheet prepared for the seasonal launch.',
    sourceUri: createPreviewAssetUri('Lookbook', '#7c3aed'),
    mimeType: 'image/jpeg',
    createdAt: '2026-03-07T13:22:00.000Z',
    updatedAt: '2026-03-19T08:05:00.000Z',
    statusSlug: 'draft',
    alt: '',
  },
  {
    id: 'asset-style-guide',
    name: 'Brand Style Guide',
    description: 'Reference PDF for typography, voice, and image treatment.',
    sourceUri: '',
    mimeType: 'application/pdf',
    createdAt: '2026-03-01T18:00:00.000Z',
    updatedAt: '2026-03-10T18:45:00.000Z',
    statusSlug: 'published',
  },
];

/** Browser-safe attachment data used by the private attachments preview. */
export const assetAttachmentMockAttachments = [
  {
    id: 'document-v2',
    name: 'Supplier quote.pdf',
    mimeType: 'application/pdf',
    version: 2,
    note: 'Corrected supplier reference',
    statusLabel: 'Awaiting review',
    versions: [
      {
        id: 'document-v1',
        name: 'Supplier quote.pdf',
        mimeType: 'application/pdf',
        version: 1,
        note: 'Original supplied document',
      },
    ],
  },
];

const loadAssetGrid = () => import('./AssetGrid.svelte');

export default {
  packageName: '@happyvertical/smrt-assets',
  displayName: 'Assets',
  displayNameKey: 'assets.metadata.assets',
  description:
    'Component previews for asset browsing, selection, and media states.',
  descriptionKey:
    'assets.metadata.component_previews_for_asset_browsing_selection_and_media_states',
  entries: [
    {
      id: 'private-attachments',
      title: 'Private Attachments',
      titleKey: 'assets.metadata.private_attachments',
      description: 'Native upload, retained metadata and version history.',
      descriptionKey:
        'assets.metadata.native_upload_retained_metadata_and_version_history',
      loadComponent: () => import('./playground/AttachmentPanelPreview.svelte'),
      order: 8,
      props: {},
      modes: { mock: { label: 'Mock', labelKey: 'assets.metadata.mock' } },
    },
    {
      id: 'asset-grid',
      title: 'Asset Grid',
      titleKey: 'assets.metadata.asset_grid',
      description:
        'Thumbnail grid preview showing selection state and missing-alt warnings.',
      descriptionKey:
        'assets.metadata.thumbnail_grid_preview_showing_selection_state_and_missing_alt_warnings',
      loadComponent: loadAssetGrid,
      order: 1,
      tags: ['grid', 'assets', 'media'],
      props: {
        assets: assetGridMockAssets,
        selectedIds: new Set(['asset-spring-lookbook']),
        loading: false,
        onSelectionChange: () => undefined,
        onAssetClick: () => undefined,
      },
      modes: {
        mock: {
          label: 'Mock',
          labelKey: 'assets.metadata.mock',
        },
      },
    },
  ],
};
