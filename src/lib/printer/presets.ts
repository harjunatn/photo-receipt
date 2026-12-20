import type { Settings } from '../settings';

/**
 * Ready-made answers to "how careful should sending be". Stabil sends smaller parts of the image
 * with a pause between them (what helps a USB printer with a small memory) and halves the speed
 * over Bluetooth; it keeps packets large, since small confirmed ones take minutes per receipt.
 */
export const DELIVERY_PRESETS = {
  Cepat: { bleChunk: 180, bleChunkDelayMs: 0, bleWrite: 'without-response', bleRate: 8000, bandDelayMs: 0, bandRows: 128 },
  'Sedang (bawaan)': { bleChunk: 100, bleChunkDelayMs: 0, bleWrite: 'auto', bleRate: 4000, bandDelayMs: 0, bandRows: 96 },
  Stabil: { bleChunk: 100, bleChunkDelayMs: 0, bleWrite: 'auto', bleRate: 2000, bandDelayMs: 30, bandRows: 48 },
} as const satisfies Record<string, Partial<Settings['printer']>>;

export type DeliveryPreset = keyof typeof DELIVERY_PRESETS;

/** The presets in the order staff are offered them, fastest first. */
export const DELIVERY_PRESET_NAMES = Object.keys(DELIVERY_PRESETS) as DeliveryPreset[];

/**
 * Which preset the printer's values are right now, or null when any of the values a preset
 * sets was changed by hand. Values no preset touches (image format, baud rate) do not count.
 */
export function matchingPreset(printer: Partial<Settings['printer']>): DeliveryPreset | null {
  for (const name of DELIVERY_PRESET_NAMES) {
    const preset: Partial<Settings['printer']> = DELIVERY_PRESETS[name];
    const keys = Object.keys(preset) as (keyof Settings['printer'])[];
    if (keys.every((key) => printer[key] === preset[key])) return name;
  }
  return null;
}

/**
 * A printer that shows up as "…_BLE" as a rule has ordinary Bluetooth too, under the same name
 * without that ending. Returns that name, or null for any other printer.
 */
export function classicName(bleName: string): string | null {
  const match = /^(.+?)[ _-]BLE$/i.exec(bleName.trim());
  return match ? match[1] : null;
}
