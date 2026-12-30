/**
 * The surface dispatcher (Phase 7): which component a step's declared `surface` names.
 *
 * A definition declares a component name (`merge-ladder`, `chatterfall`, …); the engine carries
 * it as opaque data. This is the one place the name meets a Svelte component, so the engine
 * stays structure- and UI-agnostic and the app decides what "a merge ladder" looks like.
 *
 * A step that declares no surface, or a name this build does not ship, gets `null`: the caller
 * then draws the generic panels, which is what every structure used before Phase 7 and what a
 * definition-only structure still gets.
 */
import type { Component } from 'svelte';

import AxisBoard from './AxisBoard.svelte';
import BundleBoard from './BundleBoard.svelte';
import CardMill from './CardMill.svelte';
import ChainLadder from './ChainLadder.svelte';
import Chatterfall from './Chatterfall.svelte';
import DrawingBoard from './DrawingBoard.svelte';
import FifteenCard from './FifteenCard.svelte';
import GridBoard from './GridBoard.svelte';
import MergeLadder from './MergeLadder.svelte';
import NetworkMap from './NetworkMap.svelte';
import PartnerCard from './PartnerCard.svelte';
import PlacementBoard from './PlacementBoard.svelte';
import ReckoningBoard from './ReckoningBoard.svelte';
import ScoreBoard from './ScoreBoard.svelte';
import SideBoardsSurface from './SideBoardsSurface.svelte';
import StatementBuilder from './StatementBuilder.svelte';
import TroikaSeats from './TroikaSeats.svelte';
import SpecSieve from './SpecSieve.svelte';
import SpotlightStage from './SpotlightStage.svelte';
import StationMap from './StationMap.svelte';
import TemplateBoard from './TemplateBoard.svelte';
import TopicQueue from './TopicQueue.svelte';
import VerdictBoard from './VerdictBoard.svelte';
import W3Ladder from './W3Ladder.svelte';
import { isSurfaceComponent, type SurfaceComponentName } from './registry';
import type { SurfaceProps } from './props';

/** The component a surface name maps to; every surface takes the same props. */
export type SurfaceComponent = Component<SurfaceProps>;

/**
 * Exhaustive by type: a name added to the registry fails to compile until it is listed here.
 * A `null` entry is declared by the schema but not yet drawn, so the dispatcher falls back to
 * the generic panels until its component lands.
 */
const SURFACES: Readonly<Record<SurfaceComponentName, SurfaceComponent | null>> = {
  'merge-ladder': MergeLadder,
  chatterfall: Chatterfall,
  'partner-card': PartnerCard,
  'w3-ladder': W3Ladder,
  'fifteen-card': FifteenCard,
  'template-board': TemplateBoard,
  'axis-board': AxisBoard,
  'network-map': NetworkMap,
  'drawing-board': DrawingBoard,
  'spec-sieve': SpecSieve,
  'reckoning-board': ReckoningBoard,
  'troika-seats': TroikaSeats,
  'spotlight-stage': SpotlightStage,
  'station-map': StationMap,
  'card-mill': CardMill,
  'chain-ladder': ChainLadder,
  'placement-board': PlacementBoard,
  'topic-queue': TopicQueue,
  'verdict-board': VerdictBoard,
  'statement-builder': StatementBuilder,
  'grid-board': GridBoard,
  'score-board': ScoreBoard,
  'side-boards': SideBoardsSurface,
  'bundle-board': BundleBoard,
};

/** The component a step's declared surface names, or `null` for the generic panels. */
export function surfaceFor(component: string | undefined): SurfaceComponent | null {
  return component !== undefined && isSurfaceComponent(component)
    ? (SURFACES[component] ?? null)
    : null;
}
