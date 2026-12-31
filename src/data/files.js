import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

/** Adds a mark to the address of a file that changes when the file does, so that phones can keep the file for a long time. */
export const file = (name) => `${name}?v=${createHash('sha256').update(readFileSync(`public/${name}`)).digest('hex').slice(0, 10)}`;
