import { describe, expect, it } from 'vitest';
import { DELIVERY_PRESETS, DELIVERY_PRESET_NAMES, matchingPreset } from '../src/lib/printer/presets';
import { DEFAULT_SETTINGS } from '../src/lib/settings';

describe('matchingPreset', () => {
  it('names the preset a fresh tablet starts with', () => {
    expect(matchingPreset(DEFAULT_SETTINGS.printer)).toBe('Sedang (bawaan)');
  });

  it('finds each preset after it was applied, whatever the other values are', () => {
    for (const name of DELIVERY_PRESET_NAMES) {
      const printer = { ...structuredClone(DEFAULT_SETTINGS.printer), ...DELIVERY_PRESETS[name] };
      expect(matchingPreset(printer)).toBe(name);
      // Values outside the presets leave the answer alone.
      expect(matchingPreset({ ...printer, rasterMode: 'escstar', baudRate: 115200, bleGuard: false, feedLines: 9 })).toBe(name);
    }
  });

  it('names no preset once any value of it was changed by hand', () => {
    for (const name of DELIVERY_PRESET_NAMES) {
      const applied = { ...structuredClone(DEFAULT_SETTINGS.printer), ...DELIVERY_PRESETS[name] };
      for (const key of Object.keys(DELIVERY_PRESETS[name]) as (keyof (typeof DELIVERY_PRESETS)[typeof name])[]) {
        const value = applied[key];
        // A value no preset uses: 7 more for a number, the remaining way of sending for the text.
        const changed = { ...applied, [key]: typeof value === 'number' ? value + 7 : 'with-response' };
        expect(matchingPreset(changed), `${name}: ${key}`).toBeNull();
      }
    }
  });

  it('keeps the presets apart: no two of them are the same values', () => {
    const seen = new Set(DELIVERY_PRESET_NAMES.map((name) => JSON.stringify(DELIVERY_PRESETS[name])));
    expect(seen.size).toBe(DELIVERY_PRESET_NAMES.length);
    expect(DELIVERY_PRESET_NAMES).toEqual(['Cepat', 'Sedang (bawaan)', 'Stabil']);
  });

  it('names no preset for values that are missing', () => {
    expect(matchingPreset({})).toBeNull();
  });
});
