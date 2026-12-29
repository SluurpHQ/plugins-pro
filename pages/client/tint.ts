/**
 * The header's colour while a page with a cover shows; `null` for the
 * app's own. Apart from the app's code, which imports the pages: a page rendered
 * while app.tsx is still loading would otherwise reach for it before it is
 * there.
 */
import { signal } from "@sluurp/twist/signals";

// Kept in this browser by earlier versions — header colours, a reader's own palette — and no longer read: gone.
try {
  for (const key of Object.keys(localStorage)) if (key.startsWith("sluurp.tint:") || key.endsWith("pages.colours")) localStorage.removeItem(key);
} catch {}

/** The header's colour while a page shows: the page's own, worked out when it is in. */
export const headerTint = signal<[number, number, number] | null>(null);

/** A colour's hue and saturation, when it has enough colour to lend. */
export function hueOf(rgb: [number, number, number] | null): { hue: number; sat: number } | null {
  if (!rgb) return null;
  const [r = 0, g = 0, b = 0] = rgb.map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;
  const sat = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  // A cover with next to no colour — black and white, grey — gives a
  // neutral accent rather than none: its page's controls go charcoal, not
  // back to the app's brown beside a grey header.
  if (sat < 0.15) return { hue: 0, sat: 0 };
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { hue: Math.round((h * 60 + 360) % 360), sat: Math.round(Math.min(0.85, Math.max(0.35, sat)) * 100) };
}

