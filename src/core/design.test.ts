import { describe, expect, test } from 'vitest';
import { parseDesign, serializeDesign } from './design.ts';
import { templates, trainer } from './templates.ts';

/** The saved trainer with one change made to the parsed file. */
function changed(change: (design: any) => void): string {
  const file = JSON.parse(serializeDesign(trainer));
  change(file.design);
  return JSON.stringify(file);
}

describe('saved design', () => {
  test('comes back exactly as it was saved', () => {
    for (const design of templates) expect(parseDesign(serializeDesign(design))).toEqual(design);
  });

  test('an airplane may have no tail, no fin, no ailerons and no parts', () => {
    const bare = { ...trainer, tail: null, fin: null, parts: [], wing: { ...trainer.wing, aileron: null } };
    expect(parseDesign(serializeDesign(bare))).toEqual(bare);
  });

  test('a file from before the motor had any data gets the usual one', () => {
    const { motor } = parseDesign(changed((design) => delete design.motor));
    expect(motor).toEqual({ thrust: 6, topSpeed: 20 });
  });

  test('drops fields it does not know', () => {
    const text = changed((design) => {
      design.extra = 1;
      design.wing.extra = 1;
      design.parts[0].extra = 1;
    });
    expect(parseDesign(text)).toEqual(trainer);
  });

  test('reads a file from the time when the app was called Maiden', () => {
    const old = serializeDesign(trainer).replace('wingmesh-design', 'maiden-design');
    expect(old).toContain('maiden-design');
    expect(parseDesign(old)).toEqual(trainer);
  });

  test('says what is wrong with a damaged file', () => {
    const cases: [string, string][] = [
      ['hello', 'not a JSON file'],
      ['null', 'file is missing'],
      ['{"format":"other"}', 'not a Wingmesh design'],
      ['{"format":"wingmesh-design","version":2}', 'version 2 is not supported'],
      [changed((d) => delete d.wing), 'wing is missing'],
      [changed((d) => delete d.tail), 'tail is missing'],
      [changed((d) => (d.wing.span = '1.4')), 'wing.span must be a number from 0.2 to 6'],
      [changed((d) => (d.wing.span = 0)), 'wing.span must be a number from 0.2 to 6'],
      [changed((d) => (d.tail.rootChord = null)), 'tail.rootChord must be a number'],
      [changed((d) => (d.wing.airfoil = 'toString')), 'wing.airfoil is not in the airfoil table'],
      [changed((d) => (d.wing.aileron.from = 0.99)), 'wing.aileron.from must be smaller'],
      [changed((d) => (d.fin.place = 'nose')), 'fin.place must be one of: fuselage, wingtips'],
      [changed((d) => (d.parts[1].mass = -1)), 'parts[1].mass must be a number'],
      [changed((d) => (d.parts[1].position = [0, 0])), 'parts[1].position must be three numbers'],
      [changed((d) => (d.parts = {})), 'parts must be a list'],
    ];
    for (const [text, message] of cases) expect(() => parseDesign(text), message).toThrow(message);
  });
});
