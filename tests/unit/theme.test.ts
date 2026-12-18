import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { parseThemePreference, resolveTheme } from "@/domain/theme/theme-preference";

const tokensCss = readFileSync(new URL("../../src/styles/tokens.css", import.meta.url), "utf8");
const globalsCss = readFileSync("src/app/globals.css", "utf8");

function block(selector: RegExp): Record<string, string> {
  const match = tokensCss.match(selector);
  if (!match?.[1]) throw new Error(`token block not found: ${selector}`);
  const tokens: Record<string, string> = {};
  for (const declaration of match[1].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    tokens[declaration[1]!] = declaration[2]!.trim();
  }
  return tokens;
}

const light = block(/:root,\s*\[data-theme="light"\]\s*\{([\s\S]*?)\n\}/);
const dark = block(/\n\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/);
const themes: Record<"light" | "dark", Record<string, string>> = { light, dark: { ...light, ...dark } };

function channels(token: string, value: string): [number, number, number] {
  const hex = value.match(/^#([0-9a-f]{6})$/i);
  if (!hex) throw new Error(`token ${token} has a colour the contrast test cannot read: ${value}`);
  const n = parseInt(hex[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function luminance(token: string, value: string): number {
  const [r, g, b] = channels(token, value).map((channel) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fgToken: string, fgValue: string, bgToken: string, bgValue: string): number {
  const a = luminance(fgToken, fgValue);
  const b = luminance(bgToken, bgValue);
  const [hi, lo] = a >= b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
}

interface Pair { fg: string; bg: string; min: 3 | 4.5; use: string }

const PAIRS: Pair[] = [
  { fg: "--color-text-primary", bg: "--color-bg-canvas", min: 4.5, use: "body text on the page" },
  { fg: "--color-text-primary", bg: "--color-bg-surface", min: 4.5, use: "text in cards, inputs and rows" },
  { fg: "--color-text-primary", bg: "--color-bg-subtle", min: 4.5, use: "hovered rows, current navigation item" },
  { fg: "--color-text-primary", bg: "--color-bg-elevated", min: 4.5, use: "dialogs" },
  { fg: "--color-text-secondary", bg: "--color-bg-canvas", min: 4.5, use: "private label, help text on the page" },
  { fg: "--color-text-secondary", bg: "--color-bg-surface", min: 4.5, use: "meta lines and help text in cards" },
  { fg: "--color-text-secondary", bg: "--color-bg-subtle", min: 4.5, use: "meta lines in hovered rows" },
  { fg: "--color-text-secondary", bg: "--color-bg-elevated", min: 4.5, use: "help text in dialogs" },
  { fg: "--color-text-tertiary", bg: "--color-bg-surface", min: 4.5, use: "input placeholder" },
  { fg: "--color-text-tertiary", bg: "--color-bg-canvas", min: 4.5, use: "tertiary text on the page" },
  { fg: "--color-text-tertiary", bg: "--color-bg-subtle", min: 4.5, use: "tertiary text in hovered rows" },
  { fg: "--color-action-primary-text", bg: "--color-action-primary", min: 4.5, use: "primary button label" },
  { fg: "--color-action-primary-text", bg: "--color-action-primary-hover", min: 4.5, use: "primary button label on hover" },
  { fg: "--color-text-primary", bg: "--color-action-secondary", min: 4.5, use: "secondary button label" },
  { fg: "--color-text-primary", bg: "--color-action-secondary-hover", min: 4.5, use: "secondary button label on hover" },
  { fg: "--color-danger", bg: "--color-bg-canvas", min: 4.5, use: "field error on the page" },
  { fg: "--color-danger", bg: "--color-bg-surface", min: 4.5, use: "field error in cards" },
  { fg: "--color-danger", bg: "--color-bg-elevated", min: 4.5, use: "field error in dialogs" },
  { fg: "--color-danger", bg: "--color-danger-surface", min: 4.5, use: "inline error and destructive notice" },
  { fg: "--color-success", bg: "--color-success-surface", min: 4.5, use: "success notice" },
  { fg: "--color-warning", bg: "--color-warning-surface", min: 4.5, use: "warning notice" },
  { fg: "--color-info", bg: "--color-info-surface", min: 4.5, use: "information notice" },
  { fg: "--color-success", bg: "--color-bg-surface", min: 4.5, use: "confirmed status text" },
  { fg: "--color-warning", bg: "--color-bg-surface", min: 4.5, use: "needs-attention status text" },
  { fg: "--color-info", bg: "--color-bg-surface", min: 4.5, use: "information status text" },
  { fg: "--color-border-control", bg: "--color-bg-surface", min: 3, use: "input and secondary button edge on cards" },
  { fg: "--color-border-control", bg: "--color-bg-canvas", min: 3, use: "input and secondary button edge on the page" },
  { fg: "--color-border-control", bg: "--color-bg-elevated", min: 3, use: "input edge in dialogs" },
  { fg: "--color-focus-ring", bg: "--color-bg-canvas", min: 3, use: "focus indicator on the page" },
  { fg: "--color-focus-ring", bg: "--color-bg-surface", min: 3, use: "focus indicator in cards" },
  { fg: "--color-focus-ring", bg: "--color-bg-subtle", min: 3, use: "focus indicator on hovered rows" },
  { fg: "--color-focus-ring", bg: "--color-bg-elevated", min: 3, use: "focus indicator in dialogs" },
  { fg: "--color-action-primary", bg: "--color-bg-surface", min: 3, use: "checked choice edge and current navigation icon" },
  { fg: "--color-action-primary", bg: "--color-bg-canvas", min: 3, use: "primary button edge on the page" },
  { fg: "--color-action-primary", bg: "--color-bg-subtle", min: 3, use: "current navigation icon on its row" },
  { fg: "--color-success", bg: "--color-bg-canvas", min: 3, use: "private-workspace status dot" },
  { fg: "--color-text-primary", bg: "--color-selection-bg", min: 4.5, use: "selected text (::selection)" },
];

const OVERRIDES = new Set<string>();

describe("theme preference", () => {
  it("accepts explicit themes, resolves OS fallback, and uses solid surfaces without CSS gradients", () => {
    expect(parseThemePreference("light")).toBe("light");
    expect(parseThemePreference("dark")).toBe("dark");
    expect(parseThemePreference("system")).toBe("system");
    expect(parseThemePreference(undefined)).toBe("system");
    expect(resolveTheme("system", "dark")).toBe("dark");
    expect(resolveTheme("system", "light")).toBe("light");
    expect(resolveTheme("dark", "light")).toBe("dark");
    expect(tokensCss).not.toMatch(/gradient/i);
    expect(globalsCss).not.toMatch(/gradient/i);
  });
});

describe("theme tokens contrast", () => {
  it("keeps text readable throughout the new-activity highlight", () => {
    for (const theme of ["light", "dark"] as const) {
      const bg = theme === "light" ? "--color-primary-100" : "--color-primary-800";
      for (const fg of ["--color-text-primary", "--color-text-secondary"]) {
        expect(contrastRatio(fg, themes[theme][fg]!, bg, themes[theme][bg]!), `${theme} ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("reads both blocks, resolves every pair token, and validates colour parser and WCAG math", () => {
    for (const theme of ["light", "dark"] as const) {
      for (const pair of PAIRS) {
        expect(themes[theme][pair.fg], `${theme}: ${pair.fg}`).toBeDefined();
        expect(themes[theme][pair.bg], `${theme}: ${pair.bg}`).toBeDefined();
      }
    }
    expect(Object.keys(dark).length).toBeGreaterThan(10);
    expect(() => channels("--color-bg-overlay", "rgb(17 22 19 / 0.48)")).toThrowError(/--color-bg-overlay/);
    expect(() => channels("--x", "#12345")).toThrowError(/--x/);
    expect(contrastRatio("a", "#000000", "b", "#ffffff")).toBeCloseTo(21, 5);
    expect(Number(contrastRatio("a", "#777777", "b", "#ffffff").toFixed(2))).toBe(4.48);
    expect(Number(contrastRatio("a", "#ffffff", "b", "#999999").toFixed(2))).toBe(2.85);
  });

  for (const theme of ["light", "dark"] as const) {
    it(`meets WCAG AA for every pair in the ${theme} theme`, () => {
      const failures: string[] = [];
      for (const pair of PAIRS) {
        const ratio = contrastRatio(pair.fg, themes[theme][pair.fg]!, pair.bg, themes[theme][pair.bg]!);
        const key = `${theme} ${pair.fg} on ${pair.bg}`;
        if (ratio + 1e-9 < pair.min && !OVERRIDES.has(key)) {
          failures.push(`${key}: ${ratio.toFixed(2)} < ${pair.min} (${pair.use})`);
        }
      }
      expect(failures).toEqual([]);
    });
  }
});

describe("T30 motion contract", () => {
  it.each([
    ["instant", "100ms"], ["fast", "120ms"], ["normal", "180ms"], ["slow", "240ms"],
  ])("defines the %s duration", (name, value) => {
    expect(tokensCss).toContain(`--motion-${name}: ${value};`);
  });

  it.each([
    ["out", "0.2, 0, 0, 1"], ["in", "0.4, 0, 1, 1"], ["standard", "0.4, 0, 0.2, 1"],
  ])("defines the %s easing", (name, value) => {
    expect(tokensCss).toContain(`--ease-${name}: cubic-bezier(${value});`);
  });

  it("limits interaction motion to 240 ms, with named loading and insertion exceptions", () => {
    const declarations = [...globalsCss.matchAll(/(?:transition(?:-duration)?|animation(?:-duration)?)\s*:\s*([^;]+);/g)];
    expect(declarations.length).toBeGreaterThan(0);
    for (const [, value] of declarations) {
      const allowedLoop = /\bui-(?:skeleton-pulse|just-added|spin)\b/.test(value!);
      for (const [, number, unit] of value!.matchAll(/(?<![\w-])([\d.]+)(ms|s)\b/g)) {
        const ms = Number(number) * (unit === "s" ? 1000 : 1);
        if (!allowedLoop) expect(ms, value).toBeLessThanOrEqual(240);
      }
    }
  });
});

function blendHex(fgToken: string, fgValue: string, bgToken: string, bgValue: string, alpha: number): string {
  const fg = channels(fgToken, fgValue);
  const bg = channels(bgToken, bgValue);
  const mix = fg.map((channel, index) => Math.round(channel * alpha + bg[index]! * (1 - alpha)));
  return `#${mix.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

describe("UI01 CSS layout, sticky offsets, touch targets, and aria-disabled primitives", () => {
  const css = globalsCss.replaceAll("\r\n", "\n");

  it("keeps aria-disabled secondary buttons at opacity 0.75 and neutral ui-message above WCAG AA in light and dark", () => {
    for (const theme of ["light", "dark"] as const) {
      const neutralRatio = contrastRatio(
        "--color-text-primary",
        themes[theme]["--color-text-primary"]!,
        "--color-bg-subtle",
        themes[theme]["--color-bg-subtle"]!,
      );
      expect(neutralRatio, `${theme} neutral .ui-message contrast`).toBeGreaterThanOrEqual(4.5);

      const blendedText = blendHex(
        "--color-text-primary",
        themes[theme]["--color-text-primary"]!,
        "--color-bg-surface",
        themes[theme]["--color-bg-surface"]!,
        0.75,
      );
      const blendedBg = blendHex(
        "--color-action-secondary",
        themes[theme]["--color-action-secondary"]!,
        "--color-bg-surface",
        themes[theme]["--color-bg-surface"]!,
        0.75,
      );
      const disabledRatio = contrastRatio("blended-fg", blendedText, "blended-bg", blendedBg);
      expect(disabledRatio, `${theme} .button-secondary[aria-disabled="true"] contrast`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("defines workspace sticky offsets, scroll margins, project form ergonomics, filters, and 44px touch rules", () => {
    expect(css).toContain("--workspace-sticky-offset: 72px;");
    expect(css).toContain("--workspace-sticky-offset: 52px;");
    expect(css).toContain('.workspace-layout:has(.workspace-mobile-header[data-hidden="true"]:not(:focus-within))');
    expect(css).toContain("top: calc(var(--workspace-sticky-offset, 0px) + var(--space-2));");
    expect(css).toContain("scroll-margin-top: calc(var(--workspace-sticky-offset, 72px) + 5.5rem);");
    expect(css).toContain("scroll-margin-top: calc(var(--workspace-sticky-offset, 72px) + var(--space-6));");
    expect(css).toContain(".project-achievement-row {\n  display: grid;\n  min-width: 0;\n  grid-template-columns: minmax(0, 1fr) auto;");
    expect(css).not.toContain(".workspace-quick-log-form");
    expect(css).not.toContain(".dashboard-loading-columns");
    expect(css).not.toContain(".import-date-grid");
    expect(css).toContain('.button-secondary[aria-disabled="true"]');
    expect(css).toContain('.button-secondary:active:not(:disabled):not([aria-disabled="true"])');
    expect(css).toContain("@media (min-width: 640px) {\n  .project-form-grid {\n    grid-template-columns: repeat(2, minmax(0, 1fr));\n  }\n}");
    expect(css).toContain(".ui-dialog.project-edit-dialog {\n  width: min(100% - 32px, 720px);\n}");
    expect(css).toContain(".workspace-filter-form.workspace-filter-form--single {\n  grid-template-columns: minmax(0, 22rem) auto;");
    expect(css).toContain(".dashboard-row:not(:has(> time)) {\n  grid-template-columns: minmax(0, 1fr);\n}");
    expect(css).toContain(".dashboard-row:hover span,");
    expect(css).not.toContain(".dashboard-row:hover .dashboard-row span");
    expect(css).toContain(".skill-tag-remove {\n  display: inline-flex;\n  min-width: var(--touch-target-min);\n  min-height: var(--touch-target-min);");
    expect(css).toContain(".import-excerpt summary {\n  cursor: pointer;\n  min-height: var(--touch-target-min);\n  align-content: center;");
    expect(css).toContain(".cv-pool summary {\n  cursor: pointer;\n  min-height: var(--touch-target-min);\n  align-content: center;");
    expect(css).not.toMatch(/\.cv-pool summary\s*\{[^}]*display:\s*flex/);
    expect(css).not.toMatch(/\.import-excerpt summary\s*\{[^}]*display:\s*flex/);
    expect(css).toContain(".import-radio,\n.import-checkbox {\n  display: inline-flex;\n  align-items: center;\n  gap: var(--space-2);\n  min-height: var(--touch-target-min);");
    expect(css).toContain(".auth-inline-button {\n  display: inline-flex;\n  min-height: var(--touch-target-min);");
    expect(css).toContain(".landing-text-link {\n  box-sizing: border-box;\n  min-height: calc(var(--touch-target-min) + 2px);");
  });
});
