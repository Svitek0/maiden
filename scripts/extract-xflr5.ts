// Keeps the airplanes, airfoils and totals of a project from XFLR5 and leaves out the flow on
// every panel, which takes most of the file. Makes the reference data for the tests:
//   node scripts/extract-xflr5.ts "pokus 2.xfl" src/core/testdata/xflr5-controls.json
import { readFileSync, writeFileSync } from 'node:fs';
import { parseXflr5 } from '../src/core/xflr5.ts';

const [source, target] = process.argv.slice(2);
if (!source || !target) throw new Error('Usage: node scripts/extract-xflr5.ts <project.xfl> <target.json>');
writeFileSync(target, `${JSON.stringify(parseXflr5(readFileSync(source)))}\n`);
