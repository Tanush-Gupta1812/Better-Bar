// Types for liquid-glass.js. Keep this file next to liquid-glass.js: TypeScript finds it from `import('./liquid-glass.js')`.

export type Look = 'prism' | 'dome' | 'crystal' | 'frost';

export interface GlassOptions {
  look?: Look;
  /** 'drag' (default), 'follow' (follows the mouse on desktop), or 'demo' (loops until grabbed). */
  mode?: 'drag' | 'follow' | 'demo';
  /** The tile's side in CSS px. */
  size?: number;
  /** Where the tile rests, as fractions of the hero: [x, y]. */
  at?: [number, number];
  /** The touch dot while the tile is held. */
  dot?: boolean;
  /** Any number of the look, in look units. */
  tune?: Record<string, unknown>;
}

export interface Glass {
  readonly element: HTMLElement;
  readonly look: Look;
  /** True when the page shows the frosted CSS tile instead of the glass. */
  readonly fallback: boolean;
  readonly canvas: HTMLCanvasElement | null;
  /** Where the tile is; stroke is the headline's upright strokes as a share of the tile's side. */
  readonly tile: { x: number; y: number; size: number; angle: number; scale: number; stroke: number };
  setLook(look: Look, tune?: Record<string, unknown>): Promise<void>;
  /** Redraws the page under the glass: call it after marked text, images or styles change. */
  refresh(): Promise<void>;
  /** Holds the tile at an exact pose; x and y in CSS px from the hero's top left. */
  pose(pose: { x?: number; y?: number; angle?: number; scale?: number; dot?: [number, number] }): void;
  release(demo?: boolean): void;
  /** Redraws the page as a browser with these canvas abilities would ({ filter: false } is Safari's): why it would fall back, or ''. */
  audit(caps: { filter?: boolean; fontVariantCaps?: boolean }): string;
  destroy(): void;
}

export interface LiquidGlassApi {
  attach(element: HTMLElement, options?: GlassOptions): Promise<Glass>;
  readonly ready: Promise<unknown>;
  readonly instances: Glass[];
}

declare global {
  interface Window {
    LiquidGlass: LiquidGlassApi;
  }
}
