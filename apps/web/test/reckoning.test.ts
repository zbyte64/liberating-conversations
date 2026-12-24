import { describe, expect, it } from 'vitest';

import type { BoardCard } from '#lib/surfaces/board';
import { columnOf, columnsDrawn, firstStepsByWay, writable } from '#lib/surfaces/reckoning';

const card = (noteId: string, extra: Partial<BoardCard> = {}): BoardCard => ({
  artifactId: 'ways',
  noteId,
  owner: 'a',
  ownerName: 'Ada',
  text: noteId,
  stepId: 's',
  bornStepId: 's',
  held: false,
  ...extra,
});

describe('the reckoning board columns', () => {
  it('draws only the left column while nothing is marked (list, combine)', () => {
    const drawn = columnsDrawn([], [card('w1'), card('w2')]);
    expect(drawn).toEqual({ left: true, middle: false, right: false });
  });

  it('draws left and middle on the reckoning step (we-do marking)', () => {
    const drawn = columnsDrawn(['we-do'], [card('w1', { status: 'we-do' })]);
    expect(drawn).toEqual({ left: true, middle: true, right: false });
  });

  it('draws middle and right on destruction (stops marked, we-do carried)', () => {
    const drawn = columnsDrawn(['stop'], [card('w1', { status: 'we-do' })]);
    expect(drawn).toEqual({ left: false, middle: true, right: true });
  });

  it('draws only the right column on share (stops carried)', () => {
    const drawn = columnsDrawn([], [card('w1', { status: 'stop' })]);
    expect(drawn).toEqual({ left: false, middle: false, right: true });
  });

  it('draws the empty right column when a step carries stops and none arrived', () => {
    const drawn = columnsDrawn([], [], ['stop']);
    expect(drawn).toEqual({ left: false, middle: false, right: true });
  });

  it('places stopped ways right, we-do ways middle, and unmarked ways in the first drawn column', () => {
    const left = columnsDrawn(['we-do'], []);
    expect(columnOf('stop', left)).toBe('right');
    expect(columnOf('we-do', left)).toBe('middle');
    expect(columnOf(undefined, left)).toBe('left');
    const noLeft = columnsDrawn(['stop'], []);
    expect(columnOf(undefined, noLeft)).toBe('middle');
  });
});

describe('the first steps under stopped ways', () => {
  it('groups each first step under the stopped way it hangs on, in written order', () => {
    const stopped = [card('w1', { status: 'stop' }), card('w2', { status: 'stop' })];
    const steps = [
      card('f1', { attachedTo: 'w2' }),
      card('f2', { attachedTo: 'w1' }),
      card('f3', { attachedTo: 'w2' }),
    ];
    const byWay = firstStepsByWay(stopped, steps);
    expect(byWay.get('w1')?.map((step) => step.noteId)).toEqual(['f2']);
    expect(byWay.get('w2')?.map((step) => step.noteId)).toEqual(['f1', 'f3']);
  });

  it('does not draw a first step whose way is no longer stopped', () => {
    const stopped = [card('w1', { status: 'stop' })];
    const steps = [card('f1', { attachedTo: 'w2' }), card('f2')];
    const byWay = firstStepsByWay(stopped, steps);
    expect([...byWay.values()].flat()).toEqual([]);
  });
});

describe('who may write', () => {
  it('lets a person write the list and the combined list, not a marking step or the room share', () => {
    expect(writable(undefined, 'solo')).toBe(true);
    expect(writable(undefined, 'groupsOf')).toBe(true);
    expect(writable(['we-do'], 'groupsOf')).toBe(false);
    expect(writable(['stop'], 'groupsOf')).toBe(false);
    expect(writable(undefined, 'all')).toBe(false);
  });
});
