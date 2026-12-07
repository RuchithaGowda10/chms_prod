/** utils/theme.js */

function hexToRgb(hex) {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function rgbToHex([r, g, b]) {
  return "#" + [r, g, b]
    .map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0"))
    .join("");
}

/** t=0 -> hexA, t=1 -> hexB */
function mix(hexA, hexB, t) {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  return rgbToHex(a.map((v, i) => v + (b[i] - v) * t));
}

const lighten = (hex, t) => mix(hex, "#FFFFFF", t);
const darken = (hex, t) => mix(hex, "#000000", t);

/** Perceived brightness (YIQ) of a hex color, 0-255. Used to decide whether */
function yiq(hex) {
  const [r, g, b] = hexToRgb(hex);
  return (r * 299 + g * 587 + b * 114) / 1000;
}

function luminance(hex) {
  const [r, g, b] = hexToRgb(hex).map(v => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Darken `hex` until it reaches `min` contrast against every colour in `against` (WCAG AA for small text is 4.5). */
function ensureContrast(hex, against, min = 4.5) {
  let out = hex;
  for (let t = 0; t <= 1 && !against.every(bg => contrast(out, bg) >= min); t += 0.03) out = darken(hex, t);
  return out;
}

/** The full CSS-variable name -> value map for a theme, ready to apply. */
export function deriveThemeVars(theme) {
  // Buttons, active tabs, the menu and the top bar put white text on the primary colour, so a bright primary (Emerald Glass's cyan) is deepened until
  // white text on it reads (4.5:1). The theme keeps its hue; only its lightness changes.
  const t = { ...theme, primary: ensureContrast(theme.primary, ["#FFFFFF"]) };
  // Hero (sidebar/topbar/hero-card) uses the primary color directly,
  const heroIsLight = yiq(t.primary) >= 150;
  const heroText = heroIsLight ? t.text : contrast(t.sidebarText, t.primary) >= 4.5 ? t.sidebarText : "#FFFFFF";
  const primaryLight = lighten(t.primary, 0.88);
  const tableHeader = mix(t.bg, t.border, 0.4);
  // Muted and small green text must stay readable (4.5:1) on the surfaces they sit on.
  const surfaces = ["#FFFFFF", t.bg, primaryLight, tableHeader];
  const muted = ensureContrast(t.muted, surfaces);
  const primaryText = ensureContrast(t.primary, ["#FFFFFF", primaryLight]);
  // Muted text on the hero: move the mix toward the hero text until it reads (4.5:1) on both gradient ends.
  const heroBgs = [t.primary, darken(t.primary, 0.15)];
  let heroMuted = heroText;
  for (let k = 0.5; k >= 0; k -= 0.1) {
    heroMuted = mix(heroText, t.primary, k);
    if (heroBgs.every(bg => contrast(heroMuted, bg) >= 4.5)) break;
  }

  return {
    "--color-primary": t.primary,
    "--color-primary-light": primaryLight,
    "--color-primary-text": primaryText,
    "--color-primary-dark": t.sidebar,
    "--color-accent": t.accent,
    "--color-accent-text": ensureContrast(t.accent, ["#FFFFFF", t.bg]),
    "--color-accent-light": lighten(t.accent, 0.85),
    "--color-hero": t.primary,
    "--color-hero-2": darken(t.primary, 0.15),
    "--color-hero-text": heroText,
    "--color-hero-muted": heroMuted,
    "--color-bg": t.bg,
    "--color-surface": "#FFFFFF",
    "--color-border": t.border,
    "--color-table-header": tableHeader,
    "--color-text": t.text,
    "--color-text-secondary": mix(t.text, muted, 0.3),
    "--color-text-muted": muted,
    "--color-text-disabled": lighten(t.muted, 0.35),
    "--font-display": t.serif
      ? "'Fraunces', 'Playfair Display', Georgia, serif"
      : "'Inter', 'Segoe UI', Arial, sans-serif",
  };
}
