/**
 * The renderer's view of source resolution.
 *
 * The logic itself lives in shared/ because the main process needs it too:
 * it is what turns a catalog row into a real URL, and that URL must never
 * reach the renderer.
 */
export { absoluteImage, buildSource, isHlsUrl } from '@shared/source';
export type { PlaybackKind, PlaybackSource } from '@shared/source';
