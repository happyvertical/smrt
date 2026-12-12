<script module lang="ts">
export type {
  ContentBodyEditorChange,
  ContentBodyImageChangeRequest,
} from '../types.js';
</script>

<script lang="ts">
import { useI18n as useUIText } from '../i18n-context.js';
import { L } from '../i18n.remaining.js';
const { t: uiText } = useUIText();

import type { ImageLike } from '@happyvertical/smrt-images/svelte';
import {
  createLongPress,
  highlightControl,
  primeReadyBeep,
  revealControl,
  Select,
  tryGetControlInteractionContext,
  useControlRegistration,
} from '@happyvertical/smrt-ui/forms';
import { useI18n } from '../i18n-context.js';
import { Button } from '@happyvertical/smrt-ui/ui';
import { onDestroy, type Snippet, untrack } from 'svelte';
import { slide } from 'svelte/transition';
import {
  bodyToEditorHtml,
  type ContentBodyFormat,
  type ContentBodyImage,
  type ContentBodyImagePlacement,
  editorHtmlToBody,
  extractBodyImages,
  type ImageAssetLike,
  imageAssetToHtml,
  normalizeEditorHtml,
  resolveBodyFormat,
} from '../../body-format';
import { M } from '../i18n.editor.js';
import type {
  ContentBodyEditorChange,
  ContentBodyImageChangeRequest,
} from '../types.js';

const { t } = useI18n();

export interface Props {
  /** The body content string being edited, in HTML or the configured format. */
  value: string;
  /** Format of the body content: HTML, Markdown, or auto-detected. */
  format?: ContentBodyFormat | null;
  /**
   * Show the "Save as" HTML/Markdown picker in the toolbar. Off by default:
   * the storage format is a technical choice most editors should not face, so
   * hosts opt in for technical users. The body keeps its `format` either way.
   */
  showFormatPicker?: boolean;
  /** Placeholder text shown when the editor is empty. */
  placeholder?: string;
  /** DOM id of the editable surface (default `content-body-input`). */
  id?: string;
  /** Field name; also the control id agents address (default `body`). */
  name?: string;
  /** Accessible and agent-facing label (default "Story"). */
  label?: string;
  /** Index of the currently selected image in the body, or -1 for none. */
  selectedImageIndex?: number;
  /** Fired when the body content or embedded images change. */
  onChange?: (change: ContentBodyEditorChange) => void;
  /** Fired when the user clicks to open the image chooser. */
  onOpenImageChooser?: () => void;
  /** Fired when the user selects an image within the body. */
  onSelectImage?: (index: number) => void;
  /** Fired when the user sets an image as the content thumbnail. */
  onUseImageAsThumbnail?: (assetId: string) => void;
  /**
   * Asset id of the current main picture (thumbnail). The selected image's
   * "Use as main picture" button shows as pressed when it is this one.
   */
  mainImageAssetId?: string | null;
  /** Resolves an image file, asset, or ID to a persisted image URL or object. */
  onResolveImage?: (
    selected: ImageLike | File | string,
  ) => Promise<unknown> | unknown;
  /**
   * The image panel (chooser/editor) the toolbar's image button opens. When
   * provided it renders between the toolbar and the writing surface, sliding
   * open above the text, and the image button reports `aria-expanded` /
   * `aria-controls`. Without it the button only fires `onOpenImageChooser`.
   */
  imagePanel?: Snippet;
  /** Whether the image panel is open (controlled by the parent). */
  imagePanelOpen?: boolean;
  /** Accessible name of the image panel region (default "Pictures"). */
  imagePanelLabel?: string;
  /** Fired when the panel asks to close (Escape inside it). */
  onCloseImagePanel?: () => void;
  /**
   * The person wants a picture changed. With it, a selected or hovered
   * picture shows a "Change this picture" button, the picture toolbar gets
   * one too, and pressing and holding a picture (about half a second, without
   * moving; moving is still a drag) asks with `listen: true`. Without it
   * none of these show.
   */
  onRequestImageChange?: (request: ContentBodyImageChangeRequest) => void;
}

let {
  value,
  format = null,
  showFormatPicker = false,
  placeholder: placeholderProp,
  id = 'content-body-input',
  name = 'body',
  label = undefined,
  selectedImageIndex = -1,
  onChange = undefined,
  onOpenImageChooser = undefined,
  onSelectImage = undefined,
  onUseImageAsThumbnail = undefined,
  mainImageAssetId = null,
  onResolveImage = undefined,
  imagePanel = undefined,
  imagePanelOpen = false,
  imagePanelLabel = undefined,
  onCloseImagePanel = undefined,
  onRequestImageChange = undefined,
}: Props = $props();

const placeholder = $derived(placeholderProp ?? uiText(L["content.content_body_editor.dynamic_1"]));

const imagePanelId = $derived(`${id}-image-panel`);
const resolvedImagePanelLabel = $derived(
  imagePanelLabel ?? t(M['content.content_body_editor.image_panel']),
);
let imageButtonElement = $state<HTMLElement | null>(null);
let imagePanelElement = $state<HTMLElement | null>(null);
let imagePanelWasOpen = false;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

// Opening moves focus into the panel (its region is focusable) so keyboard and
// screen-reader users land on what they opened; closing returns focus to the
// toolbar button that opened it.
$effect(() => {
  const open = Boolean(imagePanel && imagePanelOpen);
  if (open === imagePanelWasOpen) {
    return;
  }
  imagePanelWasOpen = open;
  if (open) {
    queueMicrotask(() => imagePanelElement?.focus({ preventScroll: false }));
  } else if (typeof document !== 'undefined') {
    const active = document.activeElement;
    if (
      !active ||
      active === document.body ||
      (active !== editorElement && rootElement?.contains(active))
    ) {
      imageButtonElement?.querySelector('button')?.focus();
    }
  }
});

function handleImagePanelKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && onCloseImagePanel) {
    event.stopPropagation();
    onCloseImagePanel();
  }
}

const resolvedLabel = $derived(label ?? t(M['content.content_fields.body']));
const interactionContext = tryGetControlInteractionContext();
/** The body as last received from the parent or emitted by this editor. */
let currentBody = untrack(() => value || '');

const MIN_IMAGE_WIDTH = 120;
const IMAGE_WIDTH_STEP = 80;
const INPUT_CHANGE_DEBOUNCE_MS = 120;
const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const EDITOR_TEXT_BLOCK_TAGS = new Set([
  'P',
  'DIV',
  'LI',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'BLOCKQUOTE',
  'PRE',
]);

type ImageBox = {
  top: number;
  left: number;
  width: number;
  height: number;
};

let editorElement = $state<HTMLDivElement | null>(null);
let rootElement = $state<HTMLDivElement | null>(null);
const initialFormat = untrack(() => resolveBodyFormat(format, value));
let currentFormat = $state<ContentBodyFormat>(initialFormat);
let editorHtml = $state(bodyToEditorHtml(currentBody, initialFormat));
let lastExternalKey = $state(makeExternalKey(currentBody, initialFormat));
let isFocused = $state(false);
let isDragging = $state(false);
/** Where a moved picture would land (px from the editor's top), while dragging. */
let dropIndicatorTop = $state<number | null>(null);
let selectedImageIndexState = $state(-1);
let selectedImageBox = $state<ImageBox | null>(null);
let selectedImagePlacement = $state<ContentBodyImagePlacement>('block');
let selectedImageAssetId = $state<string | null>(null);
let savedRange: Range | null = null;
let movingImageIndex: number | null = null;
let resizeState: {
  frame: HTMLElement;
  startX: number;
  startWidth: number;
} | null = null;
let moveState: {
  imageIndex: number;
  frame: HTMLElement;
} | null = null;
let lastAppliedSelectedImageIndex: number | null = null;
let inputChangeTimer: ReturnType<typeof setTimeout> | null = null;

function makeExternalKey(body: string, bodyFormat: ContentBodyFormat) {
  return `${bodyFormat}\u0000${body || ''}`;
}

$effect(() => {
  const resolvedFormat = resolveBodyFormat(format, value);
  const externalKey = makeExternalKey(value || '', resolvedFormat);
  if (externalKey === lastExternalKey) {
    return;
  }

  currentFormat = resolvedFormat;
  editorHtml = bodyToEditorHtml(value || '', resolvedFormat);
  lastExternalKey = externalKey;
  currentBody = value || '';

  if (editorElement && !isFocused && editorInnerHtml() !== editorHtml) {
    editorElement.innerHTML = editorHtml;
  }
});

$effect(() => {
  const nextSelectedImageIndex = selectedImageIndex;
  if (nextSelectedImageIndex === lastAppliedSelectedImageIndex) {
    return;
  }

  lastAppliedSelectedImageIndex = nextSelectedImageIndex;
  if (nextSelectedImageIndex >= 0) {
    focusImage(nextSelectedImageIndex);
  } else {
    clearImageSelection({ notify: false });
  }
});

$effect(() => {
  if (typeof window === 'undefined') {
    return;
  }

  const update = () => {
    if (selectedImageIndexState < 0) {
      return;
    }
    refreshSelectedImageChrome();
  };
  window.addEventListener('resize', update);
  window.addEventListener('scroll', update, true);

  return () => {
    window.removeEventListener('resize', update);
    window.removeEventListener('scroll', update, true);
  };
});

$effect(() => {
  return () => clearPendingInputChange();
});

function saveSelection() {
  if (typeof window === 'undefined' || !editorElement) {
    return;
  }

  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) {
    return;
  }

  const range = selection.getRangeAt(0);
  if (editorElement.contains(range.commonAncestorContainer)) {
    savedRange = range.cloneRange();
  }
}

function restoreSelection() {
  if (typeof window === 'undefined' || !editorElement) {
    return;
  }

  editorElement.focus();
  const selection = window.getSelection();
  if (!selection) {
    return;
  }

  selection.removeAllRanges();
  if (savedRange) {
    selection.addRange(savedRange);
    return;
  }

  const range = document.createRange();
  range.selectNodeContents(editorElement);
  range.collapse(false);
  selection.addRange(range);
  savedRange = range.cloneRange();
}

function getElementFromNode(node: Node | null): HTMLElement | null {
  if (!node) {
    return null;
  }

  if (node.nodeType === ELEMENT_NODE) {
    return node as HTMLElement;
  }

  return node.parentElement;
}

function findEditableBlock(node: Node | null): HTMLElement | null {
  let element = getElementFromNode(node);

  while (element && element !== editorElement) {
    if (EDITOR_TEXT_BLOCK_TAGS.has(element.tagName)) {
      return element;
    }

    element = element.parentElement;
  }

  return null;
}

function isImageOnlyBlock(element: HTMLElement): boolean {
  if (!EDITOR_TEXT_BLOCK_TAGS.has(element.tagName)) {
    return false;
  }

  if (element.querySelectorAll('img').length !== 1) {
    return false;
  }

  return Array.from(element.childNodes).every((child) => {
    if (child.nodeType === TEXT_NODE) {
      return !child.textContent?.trim();
    }

    if (child.nodeType !== ELEMENT_NODE) {
      return true;
    }

    const childElement = child as HTMLElement;
    return childElement.tagName === 'IMG' || childElement.tagName === 'BR';
  });
}

function isEmptyEditableBlock(element: HTMLElement): boolean {
  return (
    EDITOR_TEXT_BLOCK_TAGS.has(element.tagName) &&
    !element.textContent?.trim() &&
    !element.querySelector('img, video, iframe, table')
  );
}

function getInsertionAnchor(block: HTMLElement): HTMLElement {
  if (block.tagName === 'LI') {
    const list = block.closest('ul, ol') as HTMLElement | null;
    if (list && editorElement?.contains(list)) {
      return list;
    }
  }

  return block;
}

function createTrailingTextBlock(): HTMLParagraphElement {
  const paragraph = document.createElement('p');
  paragraph.appendChild(document.createElement('br'));
  return paragraph;
}

function insertNodesAtEditableRange(range: Range, nodes: Node[]) {
  const activeBlock = findEditableBlock(range.commonAncestorContainer);

  if (activeBlock) {
    const anchor = getInsertionAnchor(activeBlock);
    if (isEmptyEditableBlock(activeBlock) && activeBlock === anchor) {
      activeBlock.replaceWith(...nodes);
    } else {
      anchor.after(...nodes);
    }
    return;
  }

  const fragment = document.createDocumentFragment();
  fragment.append(...nodes);
  range.insertNode(fragment);
}

function setCaretInsideElement(element: HTMLElement, atStart = true) {
  if (typeof window === 'undefined') {
    return;
  }

  const selection = window.getSelection();
  if (!selection) {
    return;
  }

  const range = document.createRange();
  range.selectNodeContents(element);
  range.collapse(atStart);
  selection.removeAllRanges();
  selection.addRange(range);
  savedRange = range.cloneRange();
}

function setCaretAfterNode(node: Node) {
  if (typeof window === 'undefined') {
    return;
  }

  const selection = window.getSelection();
  if (!selection) {
    return;
  }

  const range = document.createRange();
  range.setStartAfter(node);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
  savedRange = range.cloneRange();
}

// Pictures shown only as a preview (see `previewImage`): picture -> the `src`
// and `srcset` it really has. A preview is never part of the body:
// `editorInnerHtml` reads the surface with every picture back at its real
// `src`/`srcset`, so no change event can carry a previewed picture out of the
// editor, and a copy or cut puts the real pictures on the clipboard.
interface ImageOriginal {
  src: string | null;
  srcset: string | null;
}
const imagePreviews = new Map<HTMLImageElement, ImageOriginal>();

function setOrRemove(image: Element, name: string, value: string | null) {
  if (value === null) image.removeAttribute(name);
  else image.setAttribute(name, value);
}

function restoreImage(image: Element, original: ImageOriginal) {
  setOrRemove(image, 'src', original.src);
  setOrRemove(image, 'srcset', original.srcset);
}

// Copy and cut read the live surface: put the real pictures back for the
// clipboard, then show the previews again.
function handleClipboardWithPreviews() {
  if (imagePreviews.size === 0) return;
  const shown = [...imagePreviews].map(([image]) => ({
    image,
    src: image.getAttribute('src'),
  }));
  for (const [image, original] of imagePreviews) restoreImage(image, original);
  setTimeout(() => {
    for (const { image, src } of shown) {
      if (!image.isConnected || !imagePreviews.has(image)) continue;
      setOrRemove(image, 'src', src);
      image.removeAttribute('srcset');
    }
  }, 0);
}

/** The surface's HTML as the body has it: previews put back. */
function editorInnerHtml(): string {
  if (!editorElement) return '';
  for (const image of [...imagePreviews.keys()]) {
    if (!image.isConnected) imagePreviews.delete(image);
  }
  if (imagePreviews.size === 0) return editorElement.innerHTML;
  const originals = editorElement.querySelectorAll('img');
  const inert = editorElement.ownerDocument.implementation
    .createHTMLDocument('')
    .importNode(editorElement, true) as HTMLElement;
  const copies = inert.querySelectorAll('img');
  originals.forEach((image, index) => {
    const original = imagePreviews.get(image);
    const copy = copies[index];
    if (!original || !copy) return;
    restoreImage(copy, original);
  });
  return inert.innerHTML;
}

function getEditorImages(): HTMLImageElement[] {
  if (!editorElement) {
    return [];
  }

  return Array.from(editorElement.querySelectorAll('img'));
}

function getImageFrame(image: HTMLImageElement): HTMLElement {
  const figure = image.closest(
    'figure[data-smrt-inline-image]',
  ) as HTMLElement | null;

  if (figure && editorElement?.contains(figure)) {
    return figure;
  }

  return image;
}

function getImageLayoutRoot(image: HTMLImageElement): HTMLElement {
  const frame = getImageFrame(image);
  if (frame.tagName === 'FIGURE') {
    return frame;
  }

  const block = findEditableBlock(frame);
  return block && isImageOnlyBlock(block) ? block : frame;
}

function getSelectedImage(): HTMLImageElement | null {
  const images = getEditorImages();
  return selectedImageIndexState >= 0
    ? images[selectedImageIndexState] || null
    : null;
}

function getImagePlacement(frame: HTMLElement): ContentBodyImagePlacement {
  const placement = frame.getAttribute('data-smrt-placement');
  return placement === 'left' ||
    placement === 'right' ||
    placement === 'center' ||
    placement === 'full' ||
    placement === 'block'
    ? placement
    : 'block';
}

function getImageWidth(frame: HTMLElement): number {
  const attributeWidth = Number(frame.getAttribute('data-smrt-width'));
  if (Number.isFinite(attributeWidth) && attributeWidth > 0) {
    return attributeWidth;
  }

  const rectWidth = Math.round(frame.getBoundingClientRect().width);
  if (rectWidth > 0) {
    return rectWidth;
  }

  return 360;
}

function getMaxImageWidth(): number {
  const editorWidth = editorElement?.getBoundingClientRect().width || 720;
  return Math.max(MIN_IMAGE_WIDTH, Math.round(editorWidth - 32));
}

function setImageWidth(frame: HTMLElement, width: number) {
  const clamped = Math.min(
    getMaxImageWidth(),
    Math.max(MIN_IMAGE_WIDTH, Math.round(width)),
  );

  frame.setAttribute('data-smrt-width', String(clamped));
  frame.style.setProperty('--smrt-content-body-image-width', `${clamped}px`);
  frame.style.maxWidth = '100%';

  if (getImagePlacement(frame) === 'full') {
    frame.setAttribute('data-smrt-placement', 'block');
  }
}

function getRangeFromPoint(x: number, y: number): Range | null {
  if (typeof document === 'undefined' || !editorElement) {
    return null;
  }

  const doc = editorElement.ownerDocument as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
    caretPositionFromPoint?: (
      x: number,
      y: number,
    ) => { offsetNode: Node; offset: number } | null;
  };

  if (typeof doc.caretRangeFromPoint === 'function') {
    const range = doc.caretRangeFromPoint(x, y);
    if (range && editorElement.contains(range.commonAncestorContainer)) {
      return range;
    }
  }

  if (typeof doc.caretPositionFromPoint === 'function') {
    const position = doc.caretPositionFromPoint(x, y);
    if (position && editorElement.contains(position.offsetNode)) {
      const range = doc.createRange();
      range.setStart(position.offsetNode, position.offset);
      range.collapse(true);
      return range;
    }
  }

  return savedRange?.cloneRange() || null;
}

function placementFromPoint(x: number): ContentBodyImagePlacement | null {
  if (!editorElement) {
    return null;
  }

  const rect = editorElement.getBoundingClientRect();
  const relativeX = (x - rect.left) / rect.width;
  if (relativeX < 0.28) {
    return 'left';
  }
  if (relativeX > 0.72) {
    return 'right';
  }
  return null;
}

function refreshSelectedImageChrome() {
  if (selectedImageIndexState < 0) {
    selectedImageBox = null;
    selectedImageAssetId = null;
    selectedImagePlacement = 'block';
    return;
  }

  const image = getSelectedImage();
  if (!image || !rootElement || !editorElement?.contains(image)) {
    selectedImageBox = null;
    selectedImageAssetId = null;
    selectedImagePlacement = 'block';
    return;
  }

  const frame = getImageFrame(image);
  const imageRect = frame.getBoundingClientRect();
  const rootRect = rootElement.getBoundingClientRect();

  selectedImageBox = {
    top: imageRect.top - rootRect.top,
    left: imageRect.left - rootRect.left,
    width: imageRect.width,
    height: imageRect.height,
  };
  selectedImagePlacement = getImagePlacement(frame);
  selectedImageAssetId = image.getAttribute('data-smrt-asset-id');
  refreshHoveredImageBox();
}

/** Keep the change badge on the hovered picture after it moved or resized. */
function refreshHoveredImageBox() {
  if (!hoveredImage) return;
  if (!editorElement?.contains(hoveredImage)) {
    hoveredImage = null;
    hoveredImageBox = null;
    return;
  }
  hoveredImageBox = imageBoxFor(hoveredImage);
}

function placeCaretAfterImage(image: HTMLImageElement) {
  if (!editorElement) {
    return;
  }

  const root = getImageLayoutRoot(image);
  const parent = root.parentElement;
  if (!parent || parent !== editorElement) {
    setCaretAfterNode(root);
    return;
  }

  let next = root.nextSibling;
  while (next?.nodeType === TEXT_NODE && !next.textContent?.trim()) {
    next = next.nextSibling;
  }

  if (
    next?.nodeType === ELEMENT_NODE &&
    EDITOR_TEXT_BLOCK_TAGS.has((next as HTMLElement).tagName)
  ) {
    setCaretInsideElement(next as HTMLElement);
    return;
  }

  const trailingBlock = createTrailingTextBlock();
  root.after(trailingBlock);
  setCaretInsideElement(trailingBlock);
}

function selectImageElement(
  image: HTMLImageElement,
  options: { notify?: boolean } = {},
) {
  const images = getEditorImages();
  const index = images.indexOf(image);
  if (index < 0) {
    return;
  }

  for (const candidate of images) {
    candidate.removeAttribute('data-smrt-selected');
  }

  image.setAttribute('data-smrt-selected', 'true');
  selectedImageIndexState = index;
  refreshSelectedImageChrome();
  placeCaretAfterImage(image);

  if (options.notify !== false) {
    onSelectImage?.(index);
  }
}

function clearImageSelection(options: { notify?: boolean } = {}) {
  const hadSelection =
    selectedImageIndexState >= 0 ||
    getEditorImages().some((image) => image.hasAttribute('data-smrt-selected'));

  for (const image of getEditorImages()) {
    image.removeAttribute('data-smrt-selected');
  }
  selectedImageIndexState = -1;
  selectedImageBox = null;
  selectedImageAssetId = null;

  if (hadSelection && options.notify !== false) {
    onSelectImage?.(-1);
  }
}

function clearPendingInputChange() {
  if (inputChangeTimer) {
    clearTimeout(inputChangeTimer);
    inputChangeTimer = null;
  }
}

function scheduleInputChange() {
  clearPendingInputChange();
  inputChangeTimer = setTimeout(() => {
    inputChangeTimer = null;
    emitChange();
  }, INPUT_CHANGE_DEBOUNCE_MS);
}

function emitChange(options: { syncDom?: boolean } = {}) {
  if (!editorElement) {
    return;
  }

  clearPendingInputChange();
  const rawHtml = editorInnerHtml();
  const normalizedHtml = normalizeEditorHtml(rawHtml);
  if (options.syncDom && editorInnerHtml() !== normalizedHtml) {
    editorElement.innerHTML = normalizedHtml;
    editorHtml = normalizedHtml;
  }

  const body = editorHtmlToBody(normalizedHtml, currentFormat);
  lastExternalKey = makeExternalKey(body, currentFormat);
  currentBody = body;
  onChange?.({
    body,
    bodyFormat: currentFormat,
    images: extractBodyImages(body, currentFormat),
  });
  refreshSelectedImageChrome();
}

/** Replace the whole body (an applied agent proposal) in the current format. */
function replaceBody(next: unknown) {
  const body = typeof next === 'string' ? next : String(next ?? '');
  clearPendingInputChange();
  editorHtml = bodyToEditorHtml(body, currentFormat);
  if (editorElement) editorElement.innerHTML = editorHtml;
  lastExternalKey = makeExternalKey(body, currentFormat);
  currentBody = body;
  onChange?.({
    body,
    bodyFormat: currentFormat,
    images: extractBodyImages(body, currentFormat),
  });
}

// One agent-addressable control for the whole story, in the body's own
// format (HTML or Markdown). Proposals are staged; a person applies them.
useControlRegistration(() => {
  const surface = editorElement;
  if (!surface || !name) return false;
  return {
    controlId: name,
    metadata: {
      kind: 'textarea',
      label: resolvedLabel,
      description:
        currentFormat === 'markdown'
          ? uiText(L["content.content_body_editor.dynamic_2"])
          : uiText(L["content.content_body_editor.dynamic_3"]),
    },
    getValue: () => currentBody,
    setValue: replaceBody,
    clear: () => {
      replaceBody('');
      return true;
    },
    focus: () => surface.focus(),
    reveal: () => revealControl(surface),
    highlight: (durationMs) => highlightControl(surface, durationMs),
  };
});

function runCommand(command: string, value?: string) {
  restoreSelection();
  document.execCommand(command, false, value);
  saveSelection();
  emitChange();
}

function setBodyFormat(nextFormat: ContentBodyFormat) {
  currentFormat = nextFormat;
  emitChange();
}

function insertHtml(html: string) {
  if (!html || !editorElement) {
    return;
  }

  restoreSelection();
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) {
    return;
  }

  const range = selection.getRangeAt(0);
  range.deleteContents();
  const fragment = range.createContextualFragment(html);
  const lastNode = fragment.lastChild;
  range.insertNode(fragment);

  if (lastNode) {
    range.setStartAfter(lastNode);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  saveSelection();
  emitChange();
}

function insertImageHtml(html: string) {
  if (!html || !editorElement) {
    return;
  }

  restoreSelection();
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) {
    return;
  }

  const range = selection.getRangeAt(0);
  range.deleteContents();

  const template = document.createElement('template');
  template.innerHTML = html.trim();
  const image = template.content.querySelector('img');
  if (!image) {
    insertHtml(html);
    return;
  }

  const insertedImage = image.cloneNode(true) as HTMLImageElement;
  const trailingBlock = createTrailingTextBlock();
  insertNodesAtEditableRange(range, [insertedImage, trailingBlock]);
  setCaretInsideElement(trailingBlock);
  saveSelection();
  emitChange();
}

export function insertImageAsset(asset: ImageAssetLike | null | undefined) {
  insertImageHtml(imageAssetToHtml(asset, currentFormat));
}

/**
 * Replace the picture at `index` (in story order) with `asset`, keeping its
 * place, size, and layout: for example a cropped or edited version of the
 * same picture. Returns false when there is no picture at `index` or the
 * asset has no usable source.
 */
export function replaceImage(
  index: number,
  asset: (ImageAssetLike & { height?: unknown }) | null | undefined,
): boolean {
  const image = getEditorImages()[index];
  const template = document.createElement('template');
  template.innerHTML = imageAssetToHtml(asset).trim();
  const next = template.content.querySelector('img');
  const src = next?.getAttribute('src');
  if (!image || !src) {
    return false;
  }
  // Accepting a picture replaces any preview of it, and the old picture's
  // responsive sources go with it.
  imagePreviews.delete(image);
  image.setAttribute('src', src);
  setOrRemove(image, 'srcset', next?.getAttribute('srcset') ?? null);
  setOrRemove(image, 'sizes', next?.getAttribute('sizes') ?? null);
  const assetId = next?.getAttribute('data-smrt-asset-id');
  if (assetId) {
    image.setAttribute('data-smrt-asset-id', assetId);
  }
  refreshSelectedImageChrome();
  emitChange();
  return true;
}

/**
 * Show `src` on the picture at `index` WITHOUT changing the story: a preview
 * the person can accept (`replaceImage`) or put back (`previewImage(index,
 * null)`). It is never written to the body, never reported by `onChange`, and
 * goes away with the editor. Only same-origin paths (`/…`) are shown. Returns
 * false when there is no picture at `index` or `src` is not allowed.
 */
export function previewImage(index: number, src: string | null): boolean {
  const image = getEditorImages()[index];
  if (!image) return false;
  if (src === null) {
    const original = imagePreviews.get(image);
    if (original) {
      restoreImage(image, original);
      imagePreviews.delete(image);
      refreshSelectedImageChrome();
    }
    return true;
  }
  if (!/^\/(?![/\\])/.test(src) || /[\s\\]/.test(src)) return false;
  if (!imagePreviews.has(image))
    imagePreviews.set(image, {
      src: image.getAttribute('src'),
      srcset: image.getAttribute('srcset'),
    });
  // A srcset would keep showing the real picture: the preview is `src` only.
  image.removeAttribute('srcset');
  image.setAttribute('src', src);
  refreshSelectedImageChrome();
  return true;
}

/** Put every previewed picture back (see `previewImage`). */
export function clearImagePreviews() {
  for (const [image, original] of imagePreviews) restoreImage(image, original);
  imagePreviews.clear();
}

export function focusImage(index: number) {
  if (!editorElement || index < 0) {
    return;
  }

  const images = Array.from(editorElement.querySelectorAll('img'));
  const target = images[index];
  for (const image of images) {
    image.removeAttribute('data-smrt-selected');
  }

  if (!target) {
    return;
  }

  target.setAttribute('data-smrt-selected', 'true');
  selectedImageIndexState = index;
  target.scrollIntoView?.({ block: 'center', inline: 'nearest' });

  placeCaretAfterImage(target);
  refreshSelectedImageChrome();
}

function applyImagePlacement(placement: ContentBodyImagePlacement) {
  const image = getSelectedImage();
  if (!image) {
    return;
  }

  const frame = getImageFrame(image);
  frame.setAttribute('data-smrt-inline-image', 'true');
  frame.setAttribute('data-smrt-placement', placement);

  if (placement === 'full') {
    frame.removeAttribute('data-smrt-width');
    frame.style.removeProperty('--smrt-content-body-image-width');
    frame.style.maxWidth = '100%';
  } else if (placement === 'left' || placement === 'right') {
    const wrappedWidth = Math.min(360, Math.round(getMaxImageWidth() * 0.45));
    setImageWidth(frame, Math.min(getImageWidth(frame), wrappedWidth));
  } else if (
    frame.style.getPropertyValue('--smrt-content-body-image-width') === '100%'
  ) {
    frame.style.removeProperty('--smrt-content-body-image-width');
  }

  selectImageElement(image, { notify: false });
  emitChange();
}

function resizeSelectedImage(delta: number) {
  const image = getSelectedImage();
  if (!image) {
    return;
  }

  const frame = getImageFrame(image);
  setImageWidth(frame, getImageWidth(frame) + delta);
  selectImageElement(image, { notify: false });
  emitChange();
}

function removeSelectedImage() {
  const image = getSelectedImage();
  if (!image) {
    return;
  }

  const frame = getImageFrame(image);
  frame.remove();
  clearImageSelection();
  emitChange();
}

function useSelectedImageAsThumbnail() {
  if (selectedImageAssetId) {
    onUseImageAsThumbnail?.(selectedImageAssetId);
  }
}

function handleResizePointerMove(event: PointerEvent) {
  if (!resizeState) {
    return;
  }

  const delta = event.clientX - resizeState.startX;
  setImageWidth(resizeState.frame, resizeState.startWidth + delta);
  refreshSelectedImageChrome();
}

function handleResizePointerUp() {
  if (!resizeState) {
    return;
  }

  resizeState.frame.removeAttribute('data-smrt-resizing');
  resizeState = null;
  window.removeEventListener('pointermove', handleResizePointerMove);
  window.removeEventListener('pointerup', handleResizePointerUp);
  emitChange();
}

function startImageResize(event: PointerEvent) {
  event.preventDefault();
  event.stopPropagation();

  const image = getSelectedImage();
  if (!image) {
    return;
  }

  const frame = getImageFrame(image);
  resizeState = {
    frame,
    startX: event.clientX,
    startWidth: getImageWidth(frame),
  };
  frame.setAttribute('data-smrt-resizing', 'true');
  window.addEventListener('pointermove', handleResizePointerMove);
  window.addEventListener('pointerup', handleResizePointerUp);
}

/** A top-level node that shows something (text or a picture). */
function isSignificantBlock(node: Node): boolean {
  if (node.nodeType === TEXT_NODE) {
    return Boolean(node.textContent?.trim());
  }
  if (node.nodeType !== ELEMENT_NODE) {
    return false;
  }
  const element = node as HTMLElement;
  return (
    Boolean(element.textContent?.trim()) ||
    Boolean(element.tagName === 'IMG' || element.querySelector('img'))
  );
}

function significantBlocks(exclude?: Node | null): Node[] {
  if (!editorElement) {
    return [];
  }
  return Array.from(editorElement.childNodes).filter(
    (node) => node !== exclude && isSignificantBlock(node),
  );
}

function nodeRect(node: Node): DOMRect | null {
  if (node.nodeType === ELEMENT_NODE) {
    return (node as Element).getBoundingClientRect();
  }
  const range = document.createRange();
  range.selectNodeContents(node);
  return range.getBoundingClientRect();
}

/** The picture's movable unit: its top-level block, or the picture itself when it sits inside text. */
function imageMoveUnit(image: HTMLImageElement): HTMLElement {
  const root = getImageLayoutRoot(image);
  return root.parentElement === editorElement ? root : getImageFrame(image);
}

/** The top-level block holding `node`. */
function topLevelBlockOf(node: Node): Node | null {
  let current: Node | null = node;
  while (current && current.parentNode !== editorElement) {
    current = current.parentNode;
  }
  return current;
}

/**
 * The gap between top-level blocks nearest to `clientY`: the block to go in
 * front of (null: the end), and where to draw the drop line.
 */
function dropSlotFromPoint(
  clientY: number,
  exclude: Node | null,
): { before: Node | null; top: number } | null {
  if (!editorElement || !rootElement) {
    return null;
  }
  const rootTop = rootElement.getBoundingClientRect().top;
  const blocks = significantBlocks(exclude);
  for (const block of blocks) {
    const rect = nodeRect(block);
    if (rect && clientY < rect.top + rect.height / 2) {
      return { before: block, top: rect.top - rootTop - 2 };
    }
  }
  const last = blocks.at(-1);
  const lastRect = last ? nodeRect(last) : null;
  const editorRect = editorElement.getBoundingClientRect();
  return {
    before: null,
    top: (lastRect ? lastRect.bottom : editorRect.top + 8) - rootTop + 2,
  };
}

/** Put the picture in front of `before` (null: at the end of the story). */
function moveImageBefore(image: HTMLImageElement, before: Node | null) {
  if (!editorElement) {
    return;
  }
  const unit = imageMoveUnit(image);
  if (before === unit) {
    return;
  }
  editorElement.insertBefore(unit, before);
  selectImageElement(image);
  emitChange();
}

function imageMoveTargets(image: HTMLImageElement): {
  up: Node | null | undefined;
  down: Node | null | undefined;
} {
  const unit = imageMoveUnit(image);
  if (unit.parentElement !== editorElement) {
    // Inside a paragraph: up puts it just above that paragraph, down just below.
    const block = topLevelBlockOf(unit);
    return {
      up: block,
      down: block ? (block.nextSibling ?? null) : undefined,
    };
  }
  const blocks = significantBlocks();
  const index = blocks.indexOf(unit);
  const previous = index > 0 ? blocks[index - 1] : undefined;
  const next = index >= 0 ? blocks[index + 1] : undefined;
  return {
    up: previous,
    down: next ? (next.nextSibling ?? null) : undefined,
  };
}

/** Move the selected picture one block up or down (the keyboard and touch path). */
function moveSelectedImage(direction: 'up' | 'down') {
  const image = getSelectedImage();
  if (!image) {
    return;
  }
  const target = imageMoveTargets(image)[direction];
  if (target === undefined) {
    return;
  }
  moveImageBefore(image, target);
  image.scrollIntoView?.({ block: 'nearest' });
}

const selectedImageMoves = $derived.by(() => {
  // Recomputed whenever the selection chrome refreshes.
  void selectedImageBox;
  const image = selectedImageIndexState >= 0 ? getSelectedImage() : null;
  if (!image) {
    return { up: false, down: false };
  }
  const targets = imageMoveTargets(image);
  return { up: targets.up !== undefined, down: targets.down !== undefined };
});

function showDropIndicator(clientY: number, exclude: Node | null) {
  const slot = dropSlotFromPoint(clientY, exclude);
  dropIndicatorTop = slot ? slot.top : null;
}

function moveImageToRange(
  imageIndex: number,
  range: Range | null,
  clientX?: number,
) {
  if (!editorElement || !range) {
    return;
  }

  const image = getEditorImages()[imageIndex];
  if (!image) {
    return;
  }

  const frame = getImageFrame(image);
  const layoutRoot = getImageLayoutRoot(image);
  if (layoutRoot.contains(range.commonAncestorContainer)) {
    return;
  }

  const nextPlacement =
    typeof clientX === 'number' ? placementFromPoint(clientX) : null;

  layoutRoot.remove();
  insertNodesAtEditableRange(range, [layoutRoot]);
  range.setStartAfter(layoutRoot);
  range.collapse(true);
  savedRange = range.cloneRange();

  if (nextPlacement) {
    frame.setAttribute('data-smrt-placement', nextPlacement);
  }

  selectImageElement(image);
  emitChange();
}

function handleMovePointerUp(event: PointerEvent) {
  if (!moveState) {
    return;
  }

  moveState.frame.removeAttribute('data-smrt-moving');
  const imageIndex = moveState.imageIndex;
  moveState = null;
  window.removeEventListener('pointerup', handleMovePointerUp);
  window.removeEventListener('pointermove', handleMovePointerMove);
  dropIndicatorTop = null;
  const image = getEditorImages()[imageIndex];
  if (!image) {
    return;
  }
  const slot = dropSlotFromPoint(event.clientY, imageMoveUnit(image));
  if (slot) {
    moveImageBefore(image, slot.before);
  }
}

function handleMovePointerMove(event: PointerEvent) {
  if (!moveState) {
    return;
  }
  const image = getEditorImages()[moveState.imageIndex];
  showDropIndicator(event.clientY, image ? imageMoveUnit(image) : null);
}

function startImageMove(event: PointerEvent) {
  event.preventDefault();
  event.stopPropagation();

  const image = getSelectedImage();
  if (!image || selectedImageIndexState < 0) {
    return;
  }

  const frame = getImageFrame(image);
  frame.setAttribute('data-smrt-moving', 'true');
  moveState = {
    imageIndex: selectedImageIndexState,
    frame,
  };
  window.addEventListener('pointerup', handleMovePointerUp);
  window.addEventListener('pointermove', handleMovePointerMove);
}

async function resolveAndInsertImage(selected: ImageLike | File | string) {
  // Dynamic boundary: the consumer-supplied `onResolveImage` callback returns an
  // opaque resolved value (or, without it, the raw ImageLike/File/string). The
  // image helpers read optional fields defensively, so coerce to the structural
  // ImageAssetLike shape rather than widening the public insertImageAsset param.
  const asset = onResolveImage ? await onResolveImage(selected) : selected;
  if (asset) {
    insertImageAsset(asset as ImageAssetLike);
  }
}

/**
 * Images dragged in from a picker: `application/x-smrt-image` carries one
 * image object, or an array of them when several are dragged together.
 */
function parseDraggedImages(dataTransfer: DataTransfer): ImageLike[] {
  const payload = dataTransfer.getData('application/x-smrt-image');
  if (!payload) {
    return [];
  }

  try {
    const parsed = JSON.parse(payload) as unknown;
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return list.filter(
      (item): item is ImageLike => Boolean(item) && typeof item === 'object',
    );
  } catch {
    return [];
  }
}

function handleDragOver(event: DragEvent) {
  event.preventDefault();
  isDragging = true;
  if (movingImageIndex !== null) {
    const image = getEditorImages()[movingImageIndex];
    showDropIndicator(event.clientY, image ? imageMoveUnit(image) : null);
  }
  if (event.dataTransfer) {
    event.dataTransfer.dropEffect = movingImageIndex === null ? 'copy' : 'move';
  }
}

function handleDragLeave(event: DragEvent) {
  const relatedTarget = event.relatedTarget as Node | null;
  const currentTarget = event.currentTarget as Node;
  if (relatedTarget && currentTarget.contains(relatedTarget)) {
    return;
  }

  isDragging = false;
  dropIndicatorTop = null;
}

async function handleDrop(event: DragEvent) {
  event.preventDefault();
  isDragging = false;
  dropIndicatorTop = null;
  if (!event.dataTransfer) {
    return;
  }

  const dropRange = getRangeFromPoint(event.clientX, event.clientY);
  const bodyImageIndex = event.dataTransfer.getData(
    'application/x-smrt-body-image-index',
  );
  const parsedBodyImageIndex =
    bodyImageIndex === '' ? movingImageIndex : Number(bodyImageIndex);
  if (
    typeof parsedBodyImageIndex === 'number' &&
    Number.isInteger(parsedBodyImageIndex) &&
    parsedBodyImageIndex >= 0
  ) {
    // A picture already in the story goes into the gap between blocks
    // nearest the pointer: above the first paragraph, between any two, or
    // at the end.
    const image = getEditorImages()[parsedBodyImageIndex];
    const slot = image
      ? dropSlotFromPoint(event.clientY, imageMoveUnit(image))
      : null;
    if (image && slot) {
      moveImageBefore(image, slot.before);
    } else {
      moveImageToRange(parsedBodyImageIndex, dropRange, event.clientX);
    }
    movingImageIndex = null;
    return;
  }

  const draggedImages = parseDraggedImages(event.dataTransfer);
  if (draggedImages.length > 0) {
    if (dropRange) {
      savedRange = dropRange.cloneRange();
    }
    for (const draggedImage of draggedImages) {
      await resolveAndInsertImage(draggedImage);
    }
    return;
  }

  const imageFiles = Array.from(event.dataTransfer.files).filter((file) =>
    file.type.startsWith('image/'),
  );
  if (imageFiles.length > 0) {
    if (dropRange) {
      savedRange = dropRange.cloneRange();
    }
    for (const file of imageFiles) {
      await resolveAndInsertImage(file);
    }
    return;
  }

  const url =
    event.dataTransfer.getData('text/uri-list') ||
    event.dataTransfer.getData('text/plain');
  if (url && /^https?:\/\//i.test(url.trim())) {
    if (dropRange) {
      savedRange = dropRange.cloneRange();
    }
    await resolveAndInsertImage(url.trim());
  }
}

// ---- Change this picture ---------------------------------------------

let hoveredImageBox = $state<ImageBox | null>(null);
let hoveredImage: HTMLImageElement | null = null;

function imageBoxFor(image: HTMLImageElement): ImageBox | null {
  if (!rootElement) return null;
  const frameRect = getImageFrame(image).getBoundingClientRect();
  const rootRect = rootElement.getBoundingClientRect();
  return {
    top: frameRect.top - rootRect.top,
    left: frameRect.left - rootRect.left,
    width: frameRect.width,
    height: frameRect.height,
  };
}

function requestImageChange(image: HTMLImageElement | null, listen: boolean) {
  if (!onRequestImageChange || !image) return;
  const index = getEditorImages().indexOf(image);
  if (index < 0) return;
  const rect = getImageFrame(image).getBoundingClientRect();
  onRequestImageChange({
    index,
    assetId: image.getAttribute('data-smrt-asset-id'),
    alt: image.getAttribute('alt') ?? '',
    src: image.getAttribute('src') ?? '',
    listen,
    rect: {
      top: rect.top,
      left: rect.left,
      width: rect.width,
      height: rect.height,
    },
  });
}

/** The picture the "change" badge is on: the hovered one, else the selected one. */
const changeBadgeBox = $derived(
  onRequestImageChange ? (hoveredImageBox ?? selectedImageBox) : null,
);

function handleSurfacePointerOver(event: PointerEvent) {
  if (!onRequestImageChange || event.pointerType !== 'mouse') return;
  const image = (event.target as Element | null)?.closest(
    'img',
  ) as HTMLImageElement | null;
  if (!image || !editorElement?.contains(image)) return;
  hoveredImage = image;
  hoveredImageBox = imageBoxFor(image);
}

function handleRootPointerLeave() {
  hoveredImage = null;
  hoveredImageBox = null;
}

function handleSurfacePointerOut(event: PointerEvent) {
  if (!hoveredImage) return;
  const next = event.relatedTarget as Element | null;
  // Moving onto the badge keeps it; moving elsewhere in the text hides it.
  if (next?.closest?.('.smrt-content-body-editor__image-change-badge')) return;
  if (next && next === hoveredImage) return;
  hoveredImage = null;
  hoveredImageBox = null;
}

function handleChangeBadgeClick() {
  const image = hoveredImage ?? getSelectedImage();
  requestImageChange(image, false);
}

// Press and hold a picture: ask for a change, listening for speech. Moving
// past the tolerance first is a drag (native picture drag and Move keep
// working); the context menu is held back only during a press on a picture.
const pictureLongPress = createLongPress({
  filter: (event) => {
    if (!onRequestImageChange) return null;
    const image = (event.target as Element | null)?.closest('img');
    return image && editorElement?.contains(image) ? image : null;
  },
  onPressStart: () => primeReadyBeep(),
  onLongPress: ({ target }) => {
    const image = target as HTMLImageElement;
    selectImageElement(image);
    navigator.vibrate?.(15);
    requestImageChange(image, true);
  },
  preventContextMenu: true,
});

function handleWindowPointerMove(event: PointerEvent) {
  pictureLongPress.handlePointerMove(event);
}
function handleWindowPointerUp(event: PointerEvent) {
  pictureLongPress.handlePointerUp(event);
}
function handleWindowPointerCancel(event: PointerEvent) {
  pictureLongPress.handlePointerCancel(event);
}

$effect(() => {
  if (!onRequestImageChange || typeof window === 'undefined') return;
  window.addEventListener('pointermove', handleWindowPointerMove);
  window.addEventListener('pointerup', handleWindowPointerUp);
  window.addEventListener('pointercancel', handleWindowPointerCancel);
  return () => {
    window.removeEventListener('pointermove', handleWindowPointerMove);
    window.removeEventListener('pointerup', handleWindowPointerUp);
    window.removeEventListener('pointercancel', handleWindowPointerCancel);
  };
});

onDestroy(() => {
  pictureLongPress.cancel();
  imagePreviews.clear();
});

function handleSurfaceClick(event: MouseEvent) {
  const target = event.target as Element | null;
  const image = target?.closest('img') as HTMLImageElement | null;
  if (image && editorElement?.contains(image)) {
    event.preventDefault();
    selectImageElement(image);
    return;
  }

  clearImageSelection();
  saveSelection();
}

function handleEditorDragStart(event: DragEvent) {
  pictureLongPress.handleDragStart();
  hoveredImageBox = null;
  const target = event.target as Element | null;
  const image =
    (target?.closest('img') as HTMLImageElement | null) ||
    (target
      ?.closest('figure[data-smrt-inline-image]')
      ?.querySelector('img') as HTMLImageElement | null);
  if (!image || !editorElement?.contains(image) || !event.dataTransfer) {
    return;
  }

  selectImageElement(image);
  movingImageIndex = selectedImageIndexState;
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData(
    'application/x-smrt-body-image-index',
    String(selectedImageIndexState),
  );
}

function handleEditorDragEnd() {
  movingImageIndex = null;
  isDragging = false;
  dropIndicatorTop = null;
  refreshSelectedImageChrome();
}
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div bind:this={rootElement} class="smrt-content-body-editor__root" onpointerleave={handleRootPointerLeave} data-smrt-component="ContentBodyEditor">
  <div class="smrt-content-body-editor__toolbar" data-smrt-part="actions" aria-label={t(M['content.content_body_editor.toolbar'])}>
    <Button variant="ghost" size="sm" class="editor-toolbar-button" type="button" title={t(M['content.content_body_editor.bold'])} aria-label={t(M['content.content_body_editor.bold'])} onclick={() => runCommand('bold')}>
      <strong>{uiText(L["content.content_body_editor.copy_1"])}</strong>
    </Button>
    <Button variant="ghost" size="sm" class="editor-toolbar-button" type="button" title={t(M['content.content_body_editor.italic'])} aria-label={t(M['content.content_body_editor.italic'])} onclick={() => runCommand('italic')}>
      <em>{uiText(L["content.content_body_editor.copy_2"])}</em>
    </Button>
    <Button variant="ghost" size="sm" class="editor-toolbar-button" type="button" title={t(M['content.content_body_editor.heading'])} aria-label={t(M['content.content_body_editor.heading'])} onclick={() => runCommand('formatBlock', 'h2')}>
      {uiText(L["content.content_body_editor.copy_3"])}
    </Button>
    <Button variant="ghost" size="sm" class="editor-toolbar-button" type="button" title={t(M['content.content_body_editor.bulleted_list'])} aria-label={t(M['content.content_body_editor.bulleted_list'])} onclick={() => runCommand('insertUnorderedList')}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
        <line x1="9" y1="6" x2="21" y2="6"></line>
        <line x1="9" y1="12" x2="21" y2="12"></line>
        <line x1="9" y1="18" x2="21" y2="18"></line>
        <circle cx="4" cy="6" r="1"></circle>
        <circle cx="4" cy="12" r="1"></circle>
        <circle cx="4" cy="18" r="1"></circle>
      </svg>
    </Button>
    <span class="smrt-content-body-editor__toolbar-slot" data-smrt-part="trigger" bind:this={imageButtonElement}>
    <Button
      variant="ghost"
      size="sm"
      class="editor-toolbar-button"
      type="button"
      title={t(M['content.content_body_editor.insert_image'])}
      aria-label={t(M['content.content_body_editor.insert_image'])}
      aria-expanded={imagePanel ? imagePanelOpen : undefined}
      aria-controls={imagePanel ? imagePanelId : undefined}
      onclick={() => onOpenImageChooser?.()}
    >
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <rect x="3" y="3" width="18" height="18" rx="2"></rect>
        <circle cx="8.5" cy="8.5" r="1.5"></circle>
        <polyline points="21 15 16 10 5 21"></polyline>
      </svg>
    </Button>
    </span>

    {#if showFormatPicker}
      <label class="smrt-content-body-editor__format-select" data-smrt-part="field">
        <span>{t(M['content.content_body_editor.save_as'])}</span>
        <Select
          value={currentFormat}
          onchange={(event) => setBodyFormat((event.currentTarget as HTMLSelectElement).value as ContentBodyFormat)}
        >
          <option value="html">{uiText(L["content.content_body_editor.copy_4"])}</option>
          <option value="markdown">{uiText(L["content.content_body_editor.copy_5"])}</option>
        </Select>
      </label>
    {/if}
  </div>

  {#if imagePanel && imagePanelOpen}
    <!-- Escape bubbling up from any control inside the panel closes it. -->
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <section
      bind:this={imagePanelElement}
      id={imagePanelId}
      class="smrt-content-body-editor__image-panel"
      data-smrt-part="panel"
      aria-label={resolvedImagePanelLabel}
      tabindex="-1"
      onkeydown={handleImagePanelKeydown}
      transition:slide={{ duration: prefersReducedMotion() ? 0 : 180 }}
    >
      {@render imagePanel()}
    </section>
  {/if}

  {#if dropIndicatorTop !== null}
    <div
      class="smrt-content-body-editor__drop-indicator"
      data-smrt-part="indicator"
      style={`top: ${dropIndicatorTop}px;`}
      aria-hidden="true"
      data-testid="body-drop-indicator"
    ></div>
  {/if}

  {#if selectedImageBox}
    <div
      class="smrt-content-body-editor__image-control-popover"
      data-smrt-part="actions"
      style={`top: ${Math.max(44, selectedImageBox.top + 8)}px; left: ${selectedImageBox.left + selectedImageBox.width / 2}px;`}
      aria-label={t(M['content.content_body_editor.selected_image_controls'])}
    >
      {#if onRequestImageChange}
        <Button variant="ghost" size="sm" class="editor-popover-button editor-popover-button--change" type="button" title={t(M['content.content_body_editor.change_image_hint'])} aria-label={t(M['content.content_body_editor.change_image'])} onclick={() => requestImageChange(getSelectedImage(), false)}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z"></path>
            <path d="M19 15v4"></path>
            <path d="M17 17h4"></path>
          </svg>
          <span class="smrt-content-body-editor__popover-button-text" data-smrt-part="label">{t(M['content.content_body_editor.change_image_short'])}</span>
        </Button>
      {/if}
      <Button variant="ghost" size="sm" class="editor-popover-button" type="button" title={t(M['content.content_body_editor.move_image'])} aria-label={t(M['content.content_body_editor.move_image'])} onpointerdown={startImageMove}>
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 2v20"></path>
          <path d="M2 12h20"></path>
          <path d="m5 9-3 3 3 3"></path>
          <path d="m19 9 3 3-3 3"></path>
          <path d="m9 5 3-3 3 3"></path>
          <path d="m9 19 3 3 3-3"></path>
        </svg>
      </Button>
      <Button variant="ghost" size="sm" class="editor-popover-button editor-popover-button--move" type="button" title={t(M['content.content_body_editor.move_image_up'])} aria-label={t(M['content.content_body_editor.move_image_up'])} disabled={!selectedImageMoves.up} onclick={() => moveSelectedImage('up')}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12 19V5"></path>
          <path d="m5 12 7-7 7 7"></path>
        </svg>
      </Button>
      <Button variant="ghost" size="sm" class="editor-popover-button editor-popover-button--move" type="button" title={t(M['content.content_body_editor.move_image_down'])} aria-label={t(M['content.content_body_editor.move_image_down'])} disabled={!selectedImageMoves.down} onclick={() => moveSelectedImage('down')}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12 5v14"></path>
          <path d="m19 12-7 7-7-7"></path>
        </svg>
      </Button>
      <span class="smrt-content-body-editor__image-control-divider" data-smrt-part="marker"></span>
      <Button
        variant="ghost"
        size="sm"
        class={`editor-popover-button${selectedImagePlacement === 'left' ? ' editor-popover-button--active' : ''}`}
        type="button"
        title={t(M['content.content_body_editor.wrap_text_on_right'])}
        aria-label={t(M['content.content_body_editor.wrap_text_on_right'])}
        aria-pressed={selectedImagePlacement === 'left'}
        onclick={() => applyImagePlacement('left')}
      >
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <rect x="3" y="5" width="8" height="8" rx="1"></rect>
          <path d="M14 6h7"></path>
          <path d="M14 10h7"></path>
          <path d="M3 17h18"></path>
          <path d="M3 21h14"></path>
        </svg>
      </Button>
      <Button
        variant="ghost"
        size="sm"
        class={`editor-popover-button${selectedImagePlacement === 'center' || selectedImagePlacement === 'block' ? ' editor-popover-button--active' : ''}`}
        type="button"
        title={t(M['content.content_body_editor.center_image'])}
        aria-label={t(M['content.content_body_editor.center_image'])}
        aria-pressed={selectedImagePlacement === 'center' || selectedImagePlacement === 'block'}
        onclick={() => applyImagePlacement('center')}
      >
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <path d="M4 6h16"></path>
          <rect x="7" y="9" width="10" height="6" rx="1"></rect>
          <path d="M4 18h16"></path>
        </svg>
      </Button>
      <Button
        variant="ghost"
        size="sm"
        class={`editor-popover-button${selectedImagePlacement === 'right' ? ' editor-popover-button--active' : ''}`}
        type="button"
        title={t(M['content.content_body_editor.wrap_text_on_left'])}
        aria-label={t(M['content.content_body_editor.wrap_text_on_left'])}
        aria-pressed={selectedImagePlacement === 'right'}
        onclick={() => applyImagePlacement('right')}
      >
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <rect x="13" y="5" width="8" height="8" rx="1"></rect>
          <path d="M3 6h7"></path>
          <path d="M3 10h7"></path>
          <path d="M3 17h18"></path>
          <path d="M7 21h14"></path>
        </svg>
      </Button>
      <Button
        variant="ghost"
        size="sm"
        class={`editor-popover-button${selectedImagePlacement === 'full' ? ' editor-popover-button--active' : ''}`}
        type="button"
        title={t(M['content.content_body_editor.full_width'])}
        aria-label={t(M['content.content_body_editor.full_width'])}
        aria-pressed={selectedImagePlacement === 'full'}
        onclick={() => applyImagePlacement('full')}
      >
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M3 5h18"></path>
          <rect x="4" y="8" width="16" height="8" rx="1"></rect>
          <path d="M3 19h18"></path>
        </svg>
      </Button>
      <span class="smrt-content-body-editor__image-control-divider" data-smrt-part="marker"></span>
      <Button variant="ghost" size="sm" class="editor-popover-button" type="button" title={t(M['content.content_body_editor.make_smaller'])} aria-label={t(M['content.content_body_editor.make_image_smaller'])} onclick={() => resizeSelectedImage(-IMAGE_WIDTH_STEP)}>
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <path d="M5 12h14"></path>
          <path d="M9 8 5 12l4 4"></path>
          <path d="m15 8 4 4-4 4"></path>
        </svg>
      </Button>
      <Button variant="ghost" size="sm" class="editor-popover-button" type="button" title={t(M['content.content_body_editor.make_larger'])} aria-label={t(M['content.content_body_editor.make_image_larger'])} onclick={() => resizeSelectedImage(IMAGE_WIDTH_STEP)}>
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <path d="M3 12h18"></path>
          <path d="m7 8-4 4 4 4"></path>
          <path d="m17 8 4 4-4 4"></path>
        </svg>
      </Button>
      {#if selectedImageAssetId && onUseImageAsThumbnail}
        <Button variant="ghost" size="sm" class={`editor-popover-button${mainImageAssetId && selectedImageAssetId === mainImageAssetId ? ' editor-popover-button--active' : ''}`} type="button" title={t(M['content.content_body_editor.use_as_primary_image'])} aria-label={t(M['content.content_body_editor.use_as_primary_image'])} aria-pressed={Boolean(mainImageAssetId) && selectedImageAssetId === mainImageAssetId} onclick={useSelectedImageAsThumbnail}>
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round">
            <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2 7.5 14 3 9.6l6.2-.9L12 3Z"></path>
          </svg>
        </Button>
      {/if}
      <Button variant="ghost" size="sm" class="editor-popover-button" type="button" title={t(M['content.content_body_editor.remove_image'])} aria-label={t(M['content.content_body_editor.remove_image'])} onclick={removeSelectedImage}>
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M3 6h18"></path>
          <path d="M8 6V4h8v2"></path>
          <path d="M19 6l-1 14H6L5 6"></path>
        </svg>
      </Button>
    </div>

    <!-- raw-primitive-allow: custom press-and-drag image resize handle driven by onpointerdown pointer-capture gesture and absolute positioning; no Button primitive owns this draggable resize grabber -->
    <button
      type="button"
      class="smrt-content-body-editor__image-resize-handle"
      data-smrt-part="meta"
      title={t(M['content.content_body_editor.resize_image'])}
      aria-label={t(M['content.content_body_editor.resize_selected_image'])}
      style={`top: ${selectedImageBox.top + selectedImageBox.height - 12}px; left: ${selectedImageBox.left + selectedImageBox.width - 12}px;`}
      onpointerdown={startImageResize}
    >
      <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
        <path d="M8 20h12V8"></path>
        <path d="M12 20l8-8"></path>
      </svg>
    </button>
  {/if}

  {#if changeBadgeBox}
    <!-- raw-primitive-allow: a round 44px icon button pinned to a picture's corner (absolute position over the story); Button's padding and layout do not fit an overlay badge -->
    <button
      type="button"
      class="smrt-content-body-editor__image-change-badge"
      data-smrt-part="badge"
      title={t(M['content.content_body_editor.change_image_hint'])}
      aria-label={t(M['content.content_body_editor.change_image'])}
      style={`top: ${changeBadgeBox.top + changeBadgeBox.height - 52}px; left: ${changeBadgeBox.left + 8}px;`}
      onclick={handleChangeBadgeClick}
    >
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z"></path>
        <path d="M19 15v4"></path>
        <path d="M17 17h4"></path>
      </svg>
    </button>
  {/if}

  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    bind:this={editorElement}
    {id}
    aria-label={resolvedLabel}
    data-smrt-control={name || undefined}
    data-smrt-form={interactionContext?.formId}
    class="smrt-content-body-editor__surface"
    class:smrt-content-body-editor__surface--dragging={isDragging}
    data-smrt-part="body"
    contenteditable="true"
    role="textbox"
    aria-multiline="true"
    tabindex="0"
    data-placeholder={placeholder}
    oninput={scheduleInputChange}
    onblur={() => {
      isFocused = false;
      saveSelection();
      emitChange({ syncDom: true });
    }}
    onfocus={() => {
      isFocused = true;
      saveSelection();
    }}
    onclick={handleSurfaceClick}
    onpointerdown={(event) => pictureLongPress.handlePointerDown(event)}
    onpointerover={handleSurfacePointerOver}
    onpointerout={handleSurfacePointerOut}
    oncontextmenu={(event) => pictureLongPress.handleContextMenu(event)}
    onclickcapture={(event) => pictureLongPress.handleClick(event)}
    onkeyup={saveSelection}
    ondragover={handleDragOver}
    ondragleave={handleDragLeave}
    ondragstart={handleEditorDragStart}
    ondragend={handleEditorDragEnd}
    ondrop={(event) => void handleDrop(event)}
    oncopy={handleClipboardWithPreviews}
    oncut={handleClipboardWithPreviews}
  >
    {@html editorHtml}
  </div>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-content-body-editor__root {
    position: relative;
    display: flex;
    flex-direction: column;
    overflow: visible;
  }
  .smrt-content-body-editor__toolbar {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    padding: 0.45rem 0.55rem;
  }
  /* Icon buttons are a fixed square. smrt-ui's `size="sm"` padding
  (0.5rem 0.75rem) would leave a 2rem button ~6px of content width, which
  squeezed the SVG icons (list, image) far below the text glyphs (B, I, H2).
  Zero the padding and never let an icon shrink: every toolbar glyph renders
  at the same --smrt-content-editor-icon-size. */
  .smrt-content-body-editor__toolbar :global(.editor-toolbar-button) {
    width: 2.25rem;
    height: 2.25rem;
    min-width: 2.25rem;
    padding: 0;
    display: inline-grid;
    place-items: center;
    cursor: pointer;
  }
  .smrt-content-body-editor__toolbar :global(.editor-toolbar-button svg),
  .smrt-content-body-editor__image-control-popover :global(.editor-popover-button svg) {
    flex-shrink: 0;
    width: var(--smrt-content-editor-icon-size, 1.125rem);
    height: var(--smrt-content-editor-icon-size, 1.125rem);
  }
  /* Touch screens: 44px targets (WCAG 2.5.5), same icon size. The toolbar
  wraps rather than scrolling off a phone. */
  @media (pointer: coarse) {
    .smrt-content-body-editor__toolbar {
      flex-wrap: wrap;
    }
    .smrt-content-body-editor__toolbar :global(.editor-toolbar-button) {
      width: 2.75rem;
      height: 2.75rem;
      min-width: 2.75rem;
    }
  }
  .smrt-content-body-editor__toolbar-slot {
    display: inline-flex;
  }
  /* The image panel sits between the toolbar and the text so it opens above
  the story rather than below it. Full width, in the page flow (no modal),
  so it works the same on a phone. */
  .smrt-content-body-editor__image-panel {
    padding: 0.75rem;
    max-height: min(70vh, 40rem);
    overflow: auto;
    overscroll-behavior: contain;
  }
  .smrt-content-body-editor__format-select {
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
  }
  .smrt-content-body-editor__format-select :global([data-smrt-component="Select"]) {
    min-height: 2rem;
    padding: 0 0.5rem;
  }
  .smrt-content-body-editor__surface {
    min-height: 22rem;
    padding: clamp(1rem, 2vw, 1.5rem);
    overflow: auto;
    overflow-wrap: anywhere;
  }
  .smrt-content-body-editor__surface::after {
    display: block;
    clear: both;
    content: '';
  }
  .smrt-content-body-editor__surface:empty::before {
    content: attr(data-placeholder);
    pointer-events: none;
  }
  .smrt-content-body-editor__surface :global(p:first-child),
  .smrt-content-body-editor__surface :global(h1:first-child),
  .smrt-content-body-editor__surface :global(h2:first-child),
  .smrt-content-body-editor__surface :global(h3:first-child) {
    margin-top: 0;
  }
  .smrt-content-body-editor__surface :global(p:last-child) {
    margin-bottom: 0;
  }
  .smrt-content-body-editor__surface :global(p) {
    min-height: 1.65em;
  }
  .smrt-content-body-editor__surface :global(h1),
  .smrt-content-body-editor__surface :global(h2),
  .smrt-content-body-editor__surface :global(h3) {
    margin: 1.25em 0 0.5em;
  }
  .smrt-content-body-editor__surface :global(figure[data-smrt-inline-image]) {
    display: block;
    width: var(--smrt-content-body-image-width, min(100%, 32rem));
    max-width: 100%;
    margin: 1.25rem 0;
    clear: none;
  }
  .smrt-content-body-editor__surface :global(figure[data-smrt-inline-image] img) {
    display: block;
    width: 100%;
    max-width: 100%;
  }
  .smrt-content-body-editor__surface :global(figure[data-smrt-placement='left']),
  .smrt-content-body-editor__surface :global(img[data-smrt-placement='left']) {
    float: left;
    width: var(--smrt-content-body-image-width, min(45%, 22rem));
    margin: 0.4rem 1.25rem 0.75rem 0;
  }
  .smrt-content-body-editor__surface :global(figure[data-smrt-placement='right']),
  .smrt-content-body-editor__surface :global(img[data-smrt-placement='right']) {
    float: right;
    width: var(--smrt-content-body-image-width, min(45%, 22rem));
    margin: 0.4rem 0 0.75rem 1.25rem;
  }
  .smrt-content-body-editor__surface :global(figure[data-smrt-placement='center']),
  .smrt-content-body-editor__surface :global(figure[data-smrt-placement='block']),
  .smrt-content-body-editor__surface :global(img[data-smrt-placement='center']),
  .smrt-content-body-editor__surface :global(img[data-smrt-placement='block']) {
    float: none;
    display: block;
    clear: both;
    margin-left: auto;
    margin-right: auto;
  }
  .smrt-content-body-editor__surface :global(figure[data-smrt-placement='full']),
  .smrt-content-body-editor__surface :global(img[data-smrt-placement='full']),
  .smrt-content-body-editor__surface :global(img[data-smrt-inline-image][data-smrt-placement='full']) {
    float: none;
    width: 100%;
    max-width: 100%;
    margin-left: 0;
    margin-right: 0;
    clear: both;
  }
  .smrt-content-body-editor__surface :global(img) {
    display: block;
    width: var(--smrt-content-body-image-width, auto);
    max-width: min(100%, 44rem);
    height: auto;
    /* iOS: no callout on a long press, which asks for a change instead. */
    -webkit-touch-callout: none;
  }
  .smrt-content-body-editor__surface :global(img[data-smrt-inline-image]) {
    width: var(--smrt-content-body-image-width, min(100%, 32rem));
    max-width: 100%;
    margin-top: 1.25rem;
    margin-bottom: 1.25rem;
    clear: both;
  }
  .smrt-content-body-editor__surface :global(img[data-smrt-inline-image][data-smrt-placement='left']),
  .smrt-content-body-editor__surface :global(img[data-smrt-inline-image][data-smrt-placement='right']) {
    width: var(--smrt-content-body-image-width, min(45%, 22rem));
    clear: none;
  }
  .smrt-content-body-editor__surface :global(figure[data-smrt-inline-image] img) {
    width: 100%;
    max-width: 100%;
    margin: 0;
  }
  .smrt-content-body-editor__surface :global(img[data-smrt-placement='full']),
  .smrt-content-body-editor__surface :global(img[data-smrt-inline-image][data-smrt-placement='full']) {
    width: 100%;
    max-width: 100%;
  }
  .smrt-content-body-editor__surface :global(img[data-smrt-thumbnail][data-smrt-placement='full']) {
    margin-top: 0;
  }
  .smrt-content-body-editor__surface :global(img[data-smrt-thumbnail][data-smrt-placement='right']) {
    margin-top: 0.25rem;
  }
  /* Phones: wrapped images stack full width, as the published page shows them. */
  @media (max-width: 36rem) {
    .smrt-content-body-editor__surface :global(figure[data-smrt-placement='left']),
    .smrt-content-body-editor__surface :global(figure[data-smrt-placement='right']),
    .smrt-content-body-editor__surface :global(img[data-smrt-placement='left']),
    .smrt-content-body-editor__surface :global(img[data-smrt-placement='right']),
    .smrt-content-body-editor__surface :global(img[data-smrt-inline-image][data-smrt-placement='left']),
    .smrt-content-body-editor__surface :global(img[data-smrt-inline-image][data-smrt-placement='right']) {
      float: none;
      width: 100%;
      margin: 0.75rem 0;
    }
  }
  .smrt-content-body-editor__image-change-badge {
    position: absolute;
    z-index: 19;
    display: inline-grid;
    place-items: center;
    inline-size: 44px;
    block-size: 44px;
    padding: 0;
    cursor: pointer;
  }
  .smrt-content-body-editor__image-control-popover :global(.editor-popover-button.editor-popover-button--change) {
    inline-size: auto;
    min-inline-size: 44px;
    block-size: 44px;
    padding: 0 0.7rem 0 0.55rem;
    gap: 0.3rem;
    display: inline-flex;
  }
  /* Phones: the picture toolbar is already wide; Change is icon-only there
  (still 44px and named "Change this picture"). */
  @media (max-width: 48rem) {
    .smrt-content-body-editor__image-control-popover :global(.smrt-content-body-editor__popover-button-text) {
      display: none;
    }
    .smrt-content-body-editor__image-control-popover :global(.editor-popover-button.editor-popover-button--change) {
      padding: 0;
      inline-size: 44px;
    }
  }
  .smrt-content-body-editor__image-control-popover {
    position: absolute;
    z-index: 20;
    display: inline-flex;
    align-items: center;
    gap: 0.1rem;
    padding: 0.25rem;
    transform: translateX(-50%);
  }
  .smrt-content-body-editor__image-control-popover :global(.editor-popover-button),
  .smrt-content-body-editor__image-resize-handle {
    display: inline-grid;
    place-items: center;
    cursor: pointer;
  }
  .smrt-content-body-editor__image-control-popover :global(.editor-popover-button) {
    width: 2rem;
    height: 2rem;
    min-width: 2rem;
    padding: 0;
  }
  /* Move up / Move down: full 44px touch targets. */
  .smrt-content-body-editor__image-control-popover :global(.editor-popover-button.editor-popover-button--move) {
    width: 2.75rem;
    height: 2.75rem;
    min-width: 2.75rem;
  }
  .smrt-content-body-editor__image-control-popover :global(.editor-popover-button:disabled) {
    cursor: default;
  }
  .smrt-content-body-editor__drop-indicator {
    position: absolute;
    z-index: 19;
    left: 1rem;
    right: 1rem;
    height: 4px;
    pointer-events: none;
  }
  .smrt-content-body-editor__image-control-divider {
    width: 1px;
    height: 1.15rem;
    margin: 0 0.15rem;
  }
  .smrt-content-body-editor__image-resize-handle {
    position: absolute;
    z-index: 21;
    width: 1.45rem;
    height: 1.45rem;
    cursor: nwse-resize;
  }
}

@layer smrt.theme {
  .smrt-content-body-editor__root {
    border: var(--smrt-hairline);
    border-radius: 0.85rem;
    background: var(--smrt-color-surface);
  }
  .smrt-content-body-editor__toolbar {
    border-bottom: var(--smrt-hairline);
    background: var(--smrt-color-surface-container-low, var(--smrt-color-surface-container));
  }
  /* Icon buttons are a fixed square. smrt-ui's `size="sm"` padding
  (0.5rem 0.75rem) would leave a 2rem button ~6px of content width, which
  squeezed the SVG icons (list, image) far below the text glyphs (B, I, H2).
  Zero the padding and never let an icon shrink: every toolbar glyph renders
  at the same --smrt-content-editor-icon-size. */
  .smrt-content-body-editor__toolbar :global(.editor-toolbar-button) {
    border: 1px solid transparent;
    border-radius: 0.45rem;
    background: transparent;
    color: var(--smrt-color-on-surface);
  }
  .smrt-content-body-editor__toolbar :global(.editor-toolbar-button[aria-expanded='true']) {
    border-color: var(--smrt-color-primary);
    background: var(--smrt-color-primary-container, var(--smrt-color-surface-container));
    color: var(--smrt-color-on-primary-container, var(--smrt-color-primary));
  }
  .smrt-content-body-editor__toolbar :global(.editor-toolbar-button:hover) {
    border-color: var(--smrt-hairline-color);
    background: var(--smrt-color-surface-container);
  }
  /* The image panel sits between the toolbar and the text so it opens above
  the story rather than below it. Full width, in the page flow (no modal),
  so it works the same on a phone. */
  .smrt-content-body-editor__image-panel {
    border-bottom: var(--smrt-hairline);
    background: var(--smrt-color-surface-container-lowest, var(--smrt-color-surface));
  }
  .smrt-content-body-editor__image-panel:focus-visible {
    outline: 2px solid var(--smrt-color-primary);
    outline-offset: -2px;
  }
  .smrt-content-body-editor__format-select {
    font-size: var(--smrt-typography-label-medium-size, 0.78rem);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-content-body-editor__format-select :global([data-smrt-component="Select"]) {
    border: var(--smrt-hairline);
    border-radius: 0.45rem;
    background: var(--smrt-color-surface);
    color: var(--smrt-color-on-surface);
  }
  .smrt-content-body-editor__surface {
    outline: none;
    color: var(--smrt-color-on-surface);
    font-size: var(--smrt-typography-body-large-size, 1.05rem);
    line-height: var(--smrt-typography-body-large-line-height, 1.65);
  }
  .smrt-content-body-editor__surface:empty::before {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-content-body-editor__surface--dragging {
    box-shadow: inset 0 0 0 2px var(--smrt-color-primary);
    background: color-mix(in srgb, var(--smrt-color-primary) 6%, var(--smrt-color-surface));
  }
  .smrt-content-body-editor__surface :global(h1),
  .smrt-content-body-editor__surface :global(h2),
  .smrt-content-body-editor__surface :global(h3) {
    line-height: 1.2;
  }
  .smrt-content-body-editor__surface :global(img) {
    border-radius: 0.55rem;
  }
  .smrt-content-body-editor__surface :global(img[data-smrt-selected='true']) {
    outline: 3px solid var(--smrt-color-primary);
    outline-offset: 3px;
  }
  .smrt-content-body-editor__surface :global([data-smrt-moving='true']),
  .smrt-content-body-editor__surface :global([data-smrt-resizing='true']) {
    opacity: 0.78;
  }
  .smrt-content-body-editor__image-change-badge {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-full);
    background: color-mix(in srgb, var(--smrt-color-surface) 94%, transparent);
    color: var(--smrt-color-primary);
    box-shadow: var(--smrt-elevation-3, 0 0.4rem 1rem color-mix(in srgb, var(--smrt-color-shadow) 20%, transparent));
  }
  .smrt-content-body-editor__image-change-badge:hover,
  .smrt-content-body-editor__image-change-badge:focus-visible {
    background: var(--smrt-color-primary-container);
  }
  .smrt-content-body-editor__image-control-popover :global(.editor-popover-button.editor-popover-button--change) {
    color: var(--smrt-color-primary);
    font-weight: var(--smrt-typography-weight-semibold, 600);
  }
  .smrt-content-body-editor__image-control-popover {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-full);
    background: color-mix(in srgb, var(--smrt-color-surface) 96%, transparent);
    color: var(--smrt-color-on-surface);
    box-shadow: var(--smrt-elevation-5, 0 0.75rem 1.75rem color-mix(in srgb, var(--smrt-color-shadow) 18%, transparent));
    backdrop-filter: blur(10px);
  }
  .smrt-content-body-editor__image-control-popover :global(.editor-popover-button),
  .smrt-content-body-editor__image-resize-handle {
    border: 0;
    background: transparent;
    color: inherit;
  }
  .smrt-content-body-editor__image-control-popover :global(.editor-popover-button) {
    border-radius: var(--smrt-radius-full);
  }
  .smrt-content-body-editor__image-control-popover :global(.editor-popover-button:disabled) {
    opacity: 0.4;
  }
  .smrt-content-body-editor__drop-indicator {
    border-radius: var(--smrt-radius-sm);
    background: var(--smrt-color-primary);
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--smrt-color-primary) 25%, transparent);
  }
  .smrt-content-body-editor__image-control-popover :global(.editor-popover-button:hover),
  .smrt-content-body-editor__image-control-popover :global(.editor-popover-button.editor-popover-button--active) {
    background: var(--smrt-color-surface-container);
    color: var(--smrt-color-primary);
  }
  .smrt-content-body-editor__image-control-divider {
    background: var(--smrt-color-outline-variant);
  }
  .smrt-content-body-editor__image-resize-handle {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-surface);
    box-shadow: var(--smrt-elevation-4, 0 0.45rem 1rem color-mix(in srgb, var(--smrt-color-shadow) 18%, transparent));
  }
  .smrt-content-body-editor__image-resize-handle:hover {
    color: var(--smrt-color-primary);
  }
}

</style>
