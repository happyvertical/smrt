/**
 * Display component types
 */

export type StatusType =
  | 'default'
  | 'invoice'
  | 'project'
  | 'expense'
  | 'time'
  | 'compliance'
  | 'estimate';

/** Semantic tone for custom status vocabulary. */
export type StatusTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

/** Text overrides for `DocumentViewer`; defaults come from the `ui` i18n catalog. */
export interface DocumentViewerLabels {
  /** Overrides the outer group name, which normally uses the document label. */
  region: string;
  pages: string;
  zoom: string;
  previousPage: string;
  nextPage: string;
  /** Template with `{page}` and `{pages}`. */
  pageOf: string;
  /** Template with `{label}` and `{page}`; names the PDF page canvas. */
  pageLabel: string;
  zoomOut: string;
  zoomIn: string;
  fit: string;
  loading: string;
  failed: string;
  retry: string;
  unsupported: string;
}

/** Text overrides for `Carousel`; defaults come from the `ui` i18n catalog. */
export interface CarouselLabels {
  /** Fallback accessible name for the carousel region when `label` is omitted. */
  region: string;
  /** Accessible label for the previous-slide control. */
  previousSlide: string;
  /** Accessible label for the next-slide control. */
  nextSlide: string;
  /** Template with `{current}` and `{total}` for the visible live slide counter. */
  counter: string;
  /** Template with `{current}` and `{total}` naming the active slide group. */
  slideOf: string;
  /** Accessible label for the thumbnail / slide selector list. */
  slides: string;
  /** Template with `{slide}` and `{total}` naming each thumbnail selector button. */
  goToSlide: string;
  /** Message shown when `items` is empty and no `empty` snippet is supplied. */
  empty: string;
}
