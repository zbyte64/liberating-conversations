/**
 * The spec sieve's rules, without a DOM. A struck spec must leave the live list and stay on the
 * pile; a blank reason must not be sent; a spec's owner decides whether it is shown to me; the
 * counter reads the max specs against the min specs the sieve has kept.
 */
import { describe, expect, it } from 'vitest';

import { counterText, reasonOf, shownTo, sieveMode, splitStruck } from '#lib/surfaces/sieve';

describe('the spec sieve rules', () => {
  it('sends no reason when the field was left blank or only spaces', () => {
    expect(reasonOf('   ')).toBeUndefined();
    expect(reasonOf('')).toBeUndefined();
    expect(reasonOf("  duplicates Ada's  ")).toBe("duplicates Ada's");
  });

  it('moves a struck spec to the pile and keeps the order of the rest', () => {
    const specs = [
      { noteId: 'a', status: 'kept' },
      { noteId: 'b', status: 'struck' },
      { noteId: 'c' },
      { noteId: 'd', status: 'struck' },
    ];
    const split = splitStruck(specs, 'struck');
    expect(split.live.map((s) => s.noteId)).toEqual(['a', 'c']);
    expect(split.struck.map((s) => s.noteId)).toEqual(['b', 'd']);
  });

  it('leaves every spec live when the sieve has no struck status', () => {
    const specs = [{ noteId: 'a', status: 'struck' }];
    expect(splitStruck(specs, undefined).live).toHaveLength(1);
  });

  it('shows my own and my group’s specs, and everyone’s on a room-wide step', () => {
    const members = ['me', 'ann'];
    expect(shownTo('me', 'me', members, false)).toBe(true);
    expect(shownTo('ann', 'me', members, false)).toBe(true);
    expect(shownTo('bob', 'me', members, false)).toBe(false);
    expect(shownTo('bob', 'me', members, true)).toBe(true);
  });

  it('takes the singular noun for one spec', () => {
    expect(counterText('list', 1, 1)).toBe('1 max spec');
    expect(counterText('sieve', 1, 1)).toBe('1 max spec → 1 min spec');
    expect(counterText('room', 1, 1)).toBe('1 min spec');
  });

  it('reads the counter as max specs, then max specs to min specs, then min specs for the room', () => {
    expect(counterText('list', 6, 6)).toBe('6 max specs');
    expect(counterText('sieve', 6, 4)).toBe('6 max specs → 4 min specs');
    expect(counterText('room', 6, 4)).toBe('4 min specs');
  });

  it('keeps the room’s minimum list readable on the first-steps commitment step', () => {
    // Even when no spec carries a born-step marker, the commitment step reads the surviving
    // room list as min specs, not as a fresh "0 max specs" list.
    expect(
      sieveMode({ statuses: undefined, everyone: true, carried: false, commitmentStep: true }),
    ).toBe('room');
    expect(
      sieveMode({
        statuses: ['kept', 'struck'],
        everyone: true,
        carried: false,
        commitmentStep: false,
      }),
    ).toBe('room');
    expect(
      sieveMode({
        statuses: ['kept', 'struck'],
        everyone: false,
        carried: false,
        commitmentStep: false,
      }),
    ).toBe('sieve');
    expect(
      sieveMode({ statuses: undefined, everyone: true, carried: true, commitmentStep: false }),
    ).toBe('room');
    expect(
      sieveMode({ statuses: undefined, everyone: true, carried: false, commitmentStep: false }),
    ).toBe('list');
  });
});
