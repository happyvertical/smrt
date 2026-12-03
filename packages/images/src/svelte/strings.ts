import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const L = defineMessages({
  'images.validation.chin_bounds': 'The chin is outside normalized bounds.',
  'images.validation.mouth_right_bounds':
    'The right mouth corner is outside normalized bounds.',
  'images.validation.mouth_left_bounds':
    'The left mouth corner is outside normalized bounds.',
  'images.validation.choose_a_photo_below_16_megapixels':
    'Choose a photo below 16 megapixels.',
  'images.validation.image_processing_is_unavailable_in_this_browser':
    'Image processing is unavailable in this browser.',
  'images.validation.segmentation_mask_does_not_match_the_original_photo':
    'Segmentation mask does not match the original photo.',
  'images.validation.no_clear_head_found_try_a_closer_front_facing_photo':
    'No clear head found. Try a closer, front-facing photo.',
  'images.validation.face_outline_needs_5_64_points':
    'face outline needs 5-64 points',
  'images.validation.face_outline_point_is_outside_normalized_bounds':
    'face outline point is outside normalized bounds',
  'images.validation.mouth_and_chin_landmarks_are_anatomically_invalid':
    'mouth and chin landmarks are anatomically invalid',
  'images.validation.setup_response_must_be_an_object':
    'setup response must be an object',
  'images.validation.setup_canvas_does_not_match_source_image':
    'setup canvas does not match source image',
  'images.validation.setup_layers_are_required': 'setup layers are required',
  'images.validation.setup_may_reference_only_the_authorized_source_asset':
    'setup may reference only the authorized source asset',
  'images.validation.setup_requires_jaw_and_mouth_interior_layers':
    'setup requires jaw and mouth-interior layers',
  'images.ui.wide': 'Wide',
  'images.ui.tall': 'Tall',
  'images.ui.square': 'Square',
  'images.ui.resize': 'Resize',
  'images.ui.width': 'Width',
  'images.ui.height': 'Height',
  'images.ui.crop': 'Crop',
  'images.ui.convert': 'Convert',
  'images.ui.back': 'Back',
  'images.ui.pictures': 'Pictures',
  'images.ui.upload': 'Upload',
  'images.ui.camera': 'Camera',
  'images.ui.or': 'or',
  'images.ui.add': 'Add',
  'images.ui.cancel': 'Cancel',
  'images.ui.loading': 'Loading...',
  'images.ui.load_more': 'Load More',
  'images.ui.failed_to_load_images': 'Failed to load images',
  'images.ui.generating': 'Generating...',
  'images.ui.apply_ai_edit': 'Apply AI Edit',
  'images.ui.image_resized_successfully_new_derivative_created':
    'Image resized successfully (new derivative created).',
  'images.ui.failed_to_resize_image': 'Failed to resize image',
  'images.ui.image_cropped_successfully_new_derivative_created':
    'Image cropped successfully (new derivative created).',
  'images.ui.failed_to_crop_image': 'Failed to crop image',
  'images.ui.failed_to_convert_image': 'Failed to convert image',
  'images.ui.ai_edit_complete_new_derivative_created':
    'AI edit complete (new derivative created).',
  'images.ui.failed_to_apply_ai_edit': 'Failed to apply AI edit',
  'images.ui.please_drop_an_image_file': 'Please drop an image file.',
  'images.ui.please_select_an_image_file': 'Please select an image file.',
  'images.ui.failed_to_generate_variation': 'Failed to generate variation',
  'images.ui.saving': 'Saving…',
  'images.ui.save_character': 'Save character',
  'images.ui.close_mouth': 'Close mouth',
  'images.ui.open_mouth': 'Open mouth',
  'images.ui.retry_head_isolation': 'Retry head isolation',
  'images.ui.isolate_head': 'Isolate head',
  'images.ui.retry_mouth_segmentation': 'Retry mouth segmentation',
  'images.ui.continue_segment_mouth': 'Continue: segment mouth',
  'images.ui.isolating_head': 'Isolating head',
  'images.ui.segmenting_mouth': 'Segmenting mouth',
  'images.ui.loading_41': 'Loading…',
  'images.ui.load_saved_character': 'Load saved character',
  'images.ui.speaking': 'Speaking…',
  'images.ui.preparing': 'Preparing…',
  'images.ui.play_speech': 'Play speech',
  'images.ui.choose_a_photo_then_isolate_its_head_on_a_transparent_background':
    'Choose a photo, then isolate its head on a transparent background.',
  'images.ui.speech_stopped': 'Speech stopped.',
  'images.ui.choose_a_png_jpeg_or_webp_below_8_mb_your_previous_photo_is_still_selected':
    'Choose a PNG, JPEG, or WebP below 8 MB. Your previous photo is still selected.',
  'images.ui.photo_is_local_isolate_head_to_remove_its_background_on_this_device':
    'Photo is local. Isolate head to remove its background on this device.',
  'images.ui.could_not_read_photo': 'Could not read photo.',
  'images.ui.saved_character_cutout_is_not_a_png':
    'Saved character cutout is not a PNG.',
  'images.ui.isolating_head_on_a_transparent_background':
    'Isolating head on a transparent background…',
  'images.ui.locating_mouth_and_chin_on_the_transparent_head':
    'Locating mouth and chin on the transparent head…',
  'images.ui.loading_local_head_isolation': 'Loading local head isolation…',
  'images.ui.isolating_original_photo_pixels_on_this_device':
    'Isolating original photo pixels on this device…',
  'images.ui.review_the_transparent_head_continue_when_the_silhouette_looks_right':
    'Review the transparent head. Continue when the silhouette looks right.',
  'images.ui.loading_local_face_landmarks': 'Loading local face landmarks…',
  'images.ui.locating_lips_and_chin_on_this_device':
    'Locating lips and chin on this device…',
  'images.ui.character_ready_open_the_mouth_to_inspect_the_horizontal_split_and_vertical_gap':
    'Character ready. Open the mouth to inspect the horizontal split and vertical gap.',
  'images.ui.head_isolation': 'Head isolation',
  'images.ui.mouth_segmentation': 'Mouth segmentation',
  'images.ui.please_retry': 'Please retry.',
  'images.ui.mouth_segmentation_cancelled_your_transparent_head_is_preserved':
    'Mouth segmentation cancelled. Your transparent head is preserved.',
  'images.ui.head_isolation_cancelled_your_photo_is_still_selected':
    'Head isolation cancelled. Your photo is still selected.',
  'images.ui.no_saved_character_setup_is_available_yet':
    'No saved character setup is available yet.',
  'images.ui.preparing_speech': 'Preparing speech…',
  'images.ui.speech_complete': 'Speech complete.',
  'images.ui.speech_preview_failed': 'Speech preview failed.',
  'images.ui.no_image_selected_from_the_uploader_yet':
    'No image selected from the uploader yet.',
  'images.ui.server_error':
    'The image service could not complete the request. Please try again.',
  'images.ui.camera_unavailable':
    'Could not access the camera. Check device permissions and try again.',
  'images.ui.converted':
    'Image converted to {format} successfully (new derivative created).',
  'images.ui.preview_failed': 'Character preview failed. {error}',
  'images.ui.head_failed': 'Head isolation failed. Please retry. {error}',
  'images.ui.mouth_failed': 'Mouth segmentation failed. Please retry. {error}',
  'images.ui.saved_at': 'Character saved locally at {time}.',
  'images.ui.loaded_at': 'Saved character loaded from {time}.',
  'images.ui.save_failed': 'Character save failed. Please retry. {error}',
  'images.ui.load_failed': 'Character load failed. Please retry. {error}',
  'images.ui.fixture_loaded': 'Loaded “{name}” from the workbench fixture.',
  'images.ui.edit_ready': 'Ready to edit “{name}”.',
  'images.ui.local_selected':
    'Selected local file “{name}”. Persist it through your app flow before opening advanced edits.',
  'images.ui.external_selected': 'Selected external image source: {source}',
  'images.ui.gallery_loaded': 'Loaded “{name}” from the gallery.',
  'images.ui.derivative_saved': 'Saved a new derivative for “{name}”.',
  'images.ui.crop_w': 'Crop width',
  'images.ui.crop_h': 'Crop height',
  'images.ui.crop_x': 'Horizontal position',
  'images.ui.crop_y': 'Vertical position',
});

/** Translate recognized package diagnostics; preserve upstream/domain messages as supplied data. */
export function photoErrorText(
  t: (key: string) => string,
  message: string,
): string {
  const keys: Record<string, string> = {
    'chin is outside normalized bounds': 'images.validation.chin_bounds',
    'mouthRight is outside normalized bounds':
      'images.validation.mouth_right_bounds',
    'mouthLeft is outside normalized bounds':
      'images.validation.mouth_left_bounds',
    'Choose a photo below 16 megapixels.':
      'images.validation.choose_a_photo_below_16_megapixels',
    'Image processing is unavailable in this browser.':
      'images.validation.image_processing_is_unavailable_in_this_browser',
    'Segmentation mask does not match the original photo.':
      'images.validation.segmentation_mask_does_not_match_the_original_photo',
    'No clear head found. Try a closer, front-facing photo.':
      'images.validation.no_clear_head_found_try_a_closer_front_facing_photo',
    'face outline needs 5-64 points':
      'images.validation.face_outline_needs_5_64_points',
    'face outline point is outside normalized bounds':
      'images.validation.face_outline_point_is_outside_normalized_bounds',
    'mouth and chin landmarks are anatomically invalid':
      'images.validation.mouth_and_chin_landmarks_are_anatomically_invalid',
    'setup response must be an object':
      'images.validation.setup_response_must_be_an_object',
    'setup canvas does not match source image':
      'images.validation.setup_canvas_does_not_match_source_image',
    'setup layers are required': 'images.validation.setup_layers_are_required',
    'setup may reference only the authorized source asset':
      'images.validation.setup_may_reference_only_the_authorized_source_asset',
    'setup requires jaw and mouth-interior layers':
      'images.validation.setup_requires_jaw_and_mouth_interior_layers',
  };
  const detail = message.replace(
    /^\[hv-animation\] invalid photo-cutout rig: /,
    '',
  );
  if (Object.hasOwn(keys, detail)) return t(keys[detail]);
  return (Object.values(L) as string[]).includes(message)
    ? t(message)
    : message;
}
