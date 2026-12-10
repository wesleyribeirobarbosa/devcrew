import { describe, expect, it } from 'vitest';
import { TOOLS, VERSION, emptyBoard, npmInstallSpec } from '../src/index.js';

describe('devcrew package entry', () => {
  it('exports init helpers and version metadata', () => {
    expect(TOOLS.length).toBe(5);
    expect(VERSION).toMatch(/^\d+\.\d+\.\d+/);
    expect(emptyBoard().cards).toEqual([]);
    expect(npmInstallSpec('1.2.3')).toBe('@bytecode.std/devcrew@1.2.3');
  });
});