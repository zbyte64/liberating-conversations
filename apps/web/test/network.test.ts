import { describe, expect, it } from 'vitest';
import {
  CARD_SIZE,
  closingTriangles,
  isArrowed,
  isNewLink,
  placeOfTopLeft,
  relationsBetween,
  ringOf,
  topLeftOf,
} from '#lib/surfaces/network';

describe('the network map helpers', () => {
  it('rings a place by its distance from the centre', () => {
    expect(ringOf({ x: 0.5, y: 0.5 })).toBe('core');
    expect(ringOf({ x: 0.5, y: 0.8 })).toBe('immediate');
    expect(ringOf({ x: 0.02, y: 0.02 })).toBe('periphery');
  });

  it('places a card by its top-left and reads the same place back', () => {
    const topLeft = topLeftOf({ x: 0.3, y: 0.6 }, CARD_SIZE);
    const back = placeOfTopLeft(topLeft, CARD_SIZE);
    expect(back.x).toBeCloseTo(0.3);
    expect(back.y).toBeCloseTo(0.6);
  });

  it('keeps a card that is dragged past the map on the map', () => {
    const back = placeOfTopLeft({ x: 5000, y: -40 }, CARD_SIZE);
    expect(back).toEqual({ x: 1, y: 0 });
  });

  it('finds the open triangles: unlinked people with a shared contact', () => {
    const people = ['a', 'b', 'c'];
    expect(
      closingTriangles(people, [
        { a: 'a', b: 'c', relation: 'knows' },
        { a: 'b', b: 'c', relation: 'advises' },
      ]),
    ).toEqual([{ a: 'a', b: 'b', via: 'c' }]);
  });

  it('closes a triangle once the pair is linked by any relation', () => {
    const people = ['a', 'b', 'c'];
    const links = [
      { a: 'a', b: 'c', relation: 'knows' },
      { a: 'b', b: 'c', relation: 'knows' },
      { a: 'b', b: 'a', relation: 'influences' },
    ];
    expect(closingTriangles(people, links)).toEqual([]);
  });

  it('finds no triangle among people with no shared contact', () => {
    expect(closingTriangles(['a', 'b'], [])).toEqual([]);
  });

  it('reads the relations between a pair whichever way round it is given', () => {
    const links = [{ a: 'a', b: 'b', relation: 'knows' }];
    expect([...relationsBetween(links, 'b', 'a')]).toEqual(['knows']);
    expect(relationsBetween(links, 'a', 'c').size).toBe(0);
  });

  it('draws only influences and advises with an arrowhead', () => {
    expect(isArrowed('influences')).toBe(true);
    expect(isArrowed('advises')).toBe(true);
    expect(isArrowed('knows')).toBe(false);
  });

  it('marks a link new from the weave step on, never before', () => {
    const steps = ['roles', 'core', 'weave', 'room'];
    expect(isNewLink('core', 'weave', steps)).toBe(false);
    expect(isNewLink('weave', 'weave', steps)).toBe(true);
    expect(isNewLink('room', 'weave', steps)).toBe(true);
    expect(isNewLink('room', undefined, steps)).toBe(false);
  });
});
