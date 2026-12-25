export const PROBE_GLOBAL = '__libconFuzzProbe';

export type VisualCheck =
  | 'occlusion'
  | 'containment'
  | 'contrast'
  | 'targets'
  | 'affordance'
  | 'face-rule'
  | 'content-sanity'
  | 'stale-draft'
  | 'privacy';

export interface IssueRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface VisualIssue {
  readonly check: VisualCheck;
  readonly selector: string;
  readonly text: string;
  readonly rects: readonly IssueRect[];
  readonly detail: string;
}

export interface VisualProbeInput {
  readonly phone: boolean;
  readonly step: boolean;
  readonly staleDrafts: boolean;
  /** Strings the fuzzer itself authored (markers, notes, names); stripped before content scans. */
  readonly ignoreText: readonly string[];
}

export interface VisualProbeResult {
  readonly issues: readonly VisualIssue[];
  readonly iframeBoards: number;
  readonly contrastSkipped: number;
}

/** Inclusive-exclusive layout rect used inside the probe. */
export interface Rect {
  l: number;
  t: number;
  r: number;
  b: number;
}

export type RGB = [number, number, number];
export type RGBA = [number, number, number, number];
