import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (relativePath) =>
  readFileSync(new URL(relativePath, import.meta.url), "utf8");

const ownerStyles = read("../src/styles.css");
const ownerIndexHtml = read("../index.html");
const canonicalBrandTokens = read("../../src/prodx-brand-tokens.css");

function extractCssVar(css, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`${escaped}\\s*:\\s*([^;]+);`));
  return match ? match[1].trim() : null;
}

function hexToRelativeLuminance(hex) {
  const clean = hex.replace(/^#/, "");
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const linear = [r, g, b].map((c) =>
    c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(hexA, hexB) {
  const lumA = hexToRelativeLuminance(hexA);
  const lumB = hexToRelativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

describe("PRODX Design System token parity in owner-console", () => {
  const canonicalRawTokens = [
    "--brand-green-900",
    "--brand-green-800",
    "--brand-green-700",
    "--brand-green-600",
    "--brand-green-100",
    "--brand-green-50",
    "--brand-cream-50",
    "--brand-cream-100",
    "--brand-cream-200",
    "--brand-cream-300",
    "--brand-ink-900",
    "--brand-ink-700",
    "--brand-ink-500",
    "--brand-ink-400",
    "--brand-ink-300",
    "--brand-ink-200",
    "--brand-orange-500",
    "--brand-orange-hover",
    "--brand-orange-600",
    "--brand-orange-800",
    "--brand-orange-100",
    "--brand-danger-600",
    "--brand-danger-800",
    "--brand-danger-100",
    "--brand-night-bg",
    "--brand-night-surface-1",
    "--brand-night-surface-2",
    "--brand-night-text",
    "--brand-night-text-2",
    "--brand-night-border",
    "--brand-night-border-strong",
  ];

  it("mirrors canonical PRODX raw brand palette 1:1 with src/prodx-brand-tokens.css", () => {
    for (const token of canonicalRawTokens) {
      const canonicalValue = extractCssVar(canonicalBrandTokens, token);
      const ownerValue = extractCssVar(ownerStyles, token);
      assert.ok(canonicalValue, `${token} must exist in src/prodx-brand-tokens.css`);
      assert.equal(
        ownerValue,
        canonicalValue,
        `${token} in owner-console/src/styles.css must match canonical value (${canonicalValue})`,
      );
    }
  });

  it("enforces Ink Dark (#20242b) on Orange CTA and passes WCAG 2.2 AA contrast", () => {
    const ctaText = extractCssVar(ownerStyles, "--brand-cta-text");
    const onAccent = extractCssVar(ownerStyles, "--on-accent");
    assert.equal(ctaText, "var(--brand-ink-900)");
    assert.equal(onAccent, "var(--brand-cta-text)");
    assert.doesNotMatch(ownerStyles, /--on-accent:\s*#fff/i);

    const ink900 = extractCssVar(ownerStyles, "--brand-ink-900");
    const orange500 = extractCssVar(ownerStyles, "--brand-orange-500");
    const orange600 = extractCssVar(ownerStyles, "--brand-orange-600");
    const orangeHover = extractCssVar(ownerStyles, "--brand-orange-hover");
    const cream100 = extractCssVar(ownerStyles, "--brand-cream-100");
    const cream50 = extractCssVar(ownerStyles, "--brand-cream-50");
    const ink500 = extractCssVar(ownerStyles, "--brand-ink-500");
    const orange800 = extractCssVar(ownerStyles, "--brand-orange-800");
    const green800 = extractCssVar(ownerStyles, "--brand-green-800");
    const green100 = extractCssVar(ownerStyles, "--brand-green-100");
    const danger800 = extractCssVar(ownerStyles, "--brand-danger-800");
    const danger100 = extractCssVar(ownerStyles, "--brand-danger-100");
    const nightBg = extractCssVar(ownerStyles, "--brand-night-bg");
    const nightSurface1 = extractCssVar(ownerStyles, "--brand-night-surface-1");
    const nightSurface2 = extractCssVar(ownerStyles, "--brand-night-surface-2");
    const nightText = extractCssVar(ownerStyles, "--brand-night-text");
    const nightText2 = extractCssVar(ownerStyles, "--brand-night-text-2");

    const pairs = [
      ["CTA text on orange-500", ink900, orange500, 4.5],
      ["CTA text on orange-600", ink900, orange600, 4.5],
      ["CTA text on orange-hover", ink900, orangeHover, 4.5],
      ["Light primary text on cream-100", ink900, cream100, 7.0],
      ["Light muted text on cream-50", ink500, cream50, 4.5],
      ["Light accent text on cream-100", orange800, cream100, 4.5],
      ["Light security text on green-100", green800, green100, 7.0],
      ["Light error text on danger-100", danger800, danger100, 4.5],
      ["Dark primary text on night-bg", nightText, nightBg, 7.0],
      ["Dark secondary text on night-surface-1", nightText2, nightSurface1, 4.5],
      ["Dark secondary text on night-surface-2", nightText2, nightSurface2, 4.5],
      ["Dark display accent on night-bg", orangeHover, nightBg, 4.5],
    ];

    for (const [label, fg, bg, minRatio] of pairs) {
      const ratio = contrastRatio(fg, bg);
      assert.ok(
        ratio >= minRatio,
        `${label} (${fg} on ${bg}) contrast ${ratio.toFixed(2)}:1 is below ${minRatio}:1`,
      );
    }
  });

  it("enforces Modern CSS, WCAG 2.2 AA touch targets, zoom-safe clamp, 100dvh, and targeted reduced motion", () => {
    // 100dvh instead of legacy 100vh
    assert.match(ownerStyles, /min-block-size:\s*100dvh;/);
    assert.doesNotMatch(ownerStyles, /100vh/);

    // Touch target floor >= 44px
    assert.equal(extractCssVar(ownerStyles, "--ds-touch-min"), "44px");
    assert.match(ownerStyles, /\.theme-toggle-button\s*\{[^}]*min-block-size:\s*var\(--ds-touch-min\)/s);
    assert.match(ownerStyles, /\.password-toggle\s*\{[^}]*min-block-size:\s*var\(--ds-touch-min\)/s);
    assert.match(ownerStyles, /\.icon-button\s*\{[^}]*min-block-size:\s*var\(--ds-touch-min\)/s);

    // No global transition-duration: 0.01ms !important anti-pattern
    assert.doesNotMatch(ownerStyles, /0\.01ms\s*!important/i);
    assert.match(ownerStyles, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);

    // Zoom-safe clamp() on font-size declarations (rem-based with max/min <= 2.5)
    const fontClamps = [...ownerStyles.matchAll(/font-size:\s*clamp\(([^)]+)\)/g)];
    assert.ok(fontClamps.length >= 2, "Expected fluid heading clamp() declarations");
    for (const [, expr] of fontClamps) {
      const parts = expr.split(",").map((s) => s.trim());
      assert.equal(parts.length, 3, `Malformed clamp(${expr})`);
      assert.match(parts[0], /rem$/, `clamp min must use rem: ${expr}`);
      assert.match(parts[1], /rem/, `clamp preferred track must include rem for 200% zoom: ${expr}`);
      assert.match(parts[2], /rem$/, `clamp max must use rem: ${expr}`);
      const minRem = parseFloat(parts[0]);
      const maxRem = parseFloat(parts[2]);
      assert.ok(maxRem / minRem <= 2.5, `clamp(${expr}) exceeds 2.5x zoom-safety ratio`);
    }

    // Preserve explicit white QR quiet zone for TOTP scanner reliability
    assert.match(ownerStyles, /\.owner-totp-qr\s*\{[^}]*background:\s*#ffffff;/s);

    // Tabular numerals for TOTP, metrics, and audit timestamps
    assert.match(ownerStyles, /font-variant-numeric:\s*tabular-nums lining-nums;/);

    // index.html declares spacious density and canonical theme colors
    assert.match(ownerIndexHtml, /data-density="spacious"/);
    assert.match(ownerIndexHtml, /content="#12171a"/);
    assert.match(ownerIndexHtml, /content="#f7f1e8"/);
  });
});
