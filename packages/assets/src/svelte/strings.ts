import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const L = defineMessages({
  'assets.ui.selected': 'selected',
  'assets.ui.clear': 'Clear',
  'assets.ui.delete': 'Delete',
  'assets.ui.seo_accessibility': 'SEO & Accessibility',
  'assets.ui.name': 'Name',
  'assets.ui.description': 'Description',
  'assets.ui.metadata': 'Metadata',
  'assets.ui.type': 'Type',
  'assets.ui.status': 'Status',
  'assets.ui.version': 'Version',
  'assets.ui.created': 'Created',
  'assets.ui.updated': 'Updated',
  'assets.ui.dimensions': 'Dimensions',
  'assets.ui.px': 'px',
  'assets.ui.cancel': 'Cancel',
  'assets.ui.saving': 'Saving...',
  'assets.ui.save': 'Save',
  'assets.ui.preview': 'Preview',
  'assets.ui.images': 'Images',
  'assets.ui.videos': 'Videos',
  'assets.ui.documents': 'Documents',
  'assets.ui.audio': 'Audio',
  'assets.ui.upload': 'Upload',
  'assets.ui.may_upload_attachments': 'May upload attachments',
  'assets.ui.file': 'File',
  'assets.ui.trigger': 'Trigger',
  'assets.ui.untitled_asset': 'Untitled Asset',
  'assets.ui.unknown_type': 'Unknown type',
  'assets.ui.draft': 'draft',
  'assets.ui.copy_failed': 'Copy failed',
  'assets.ui.image': 'image',
  'assets.ui.untitled': 'Untitled',
  'assets.ui.failed_to_save_the_asset': 'Failed to save the asset.',
  'assets.ui.failed_to_delete_the_asset_s': 'Failed to delete the asset(s).',
  'assets.ui.grid': 'Grid',
  'assets.ui.list': 'List',
  'assets.ui.uploading': 'Uploading…',
  'assets.ui.saved_changes_in_the_preview_harness':
    'Saved changes in the preview harness.',
  'assets.ui.delete_requested_from_the_preview_harness':
    'Delete requested from the preview harness.',
  'assets.ui.edit_requested_from_the_preview_harness':
    'Edit requested from the preview harness.',
  'assets.ui.preview_accepts_a_local_file_but_never_sends_it':
    'Preview accepts a local file but never sends it.',
  'assets.ui.simulated_server_rejection_your_description_and_request_identity_are_retained_this_preview_does_not_upload_fil':
    'Simulated server rejection. Your description and request identity are retained; this preview does not upload files.',
  'assets.ui.captured_a_create_request_in_the_preview_harness':
    'Captured a create request in the preview harness.',
  'assets.ui.select_one_or_more_assets_to_queue_them_for_review':
    'Select one or more assets to queue them for review.',
  'assets.ui.queue_review': 'Queue Review',
  'assets.ui.selected_one': '{count} asset selected',
  'assets.ui.selected_other': '{count} assets selected',
  'assets.ui.delete_title_one': 'Delete {count} asset?',
  'assets.ui.delete_title_other': 'Delete {count} assets?',
  'assets.ui.queued_one': 'Queued {count} asset for follow-up review.',
  'assets.ui.queued_other': 'Queued {count} assets for follow-up review.',
  'assets.ui.value_draft': 'Draft',
  'assets.ui.value_active': 'Active',
  'assets.ui.value_published': 'Published',
  'assets.ui.value_archived': 'Archived',
  'assets.ui.value_pending': 'Pending',
  'assets.ui.value_image': 'Image',
  'assets.ui.value_video': 'Video',
  'assets.ui.value_document': 'Document',
  'assets.ui.value_audio': 'Audio',
  'assets.ui.value_other': 'Unknown',
  'assets.ui.queue_hint':
    'Use Queue Review in the selection action bar to see package route feedback.',
  'assets.ui.copied': '{label} copied!',
});
/** Presentation only: wire enums and host record text are never rewritten. */
export function enumLabel(
  t: (key: string) => string,
  value: string | null | undefined,
): string {
  const keys: Record<string, string> = {
    draft: 'assets.ui.value_draft',
    active: 'assets.ui.value_active',
    published: 'assets.ui.value_published',
    archived: 'assets.ui.value_archived',
    pending: 'assets.ui.value_pending',
    image: 'assets.ui.value_image',
    video: 'assets.ui.value_video',
    document: 'assets.ui.value_document',
    audio: 'assets.ui.value_audio',
  };
  const key = Object.hasOwn(keys, value ?? '') ? keys[value ?? ''] : undefined;
  return key ? t(key) : value || t(L['assets.ui.value_other']);
}
