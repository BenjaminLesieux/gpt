#!/usr/bin/env node
/**
 * Generates src/styles/tokens.css from src/styles/tokens.json, the token file
 * of the Orphée design system. tokens.json is the source of truth: edit it,
 * then run `pnpm nx run @orphee/ui:tokens`. `--check` exits non-zero when the
 * committed stylesheet has drifted from the JSON instead of writing it.
 *
 * Layout of the output:
 *   :root, [data-theme="<first theme>"]  colours and shadows of the first theme
 *   [data-theme="<other theme>"]         the same names, that theme's values
 *   :root                                fonts, type styles, spacing, radii, scales
 *
 * Token names are kept exactly as tokens.json spells them (--color-bg,
 * --space-4, --radius-pill …). An alias value such as "{color-added}" becomes
 * var(--color-added), so it follows the theme it is read in.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const stylesDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'styles');
const SOURCE = join(stylesDir, 'tokens.json');
const TARGET = join(stylesDir, 'tokens.css');

/** Families laid out per theme; every other `{tokens: [...]}` family is theme-free. */
const THEMED = ['color', 'shadow'];

export function buildTokensCss(tokens) {
  const themes = tokens.color.themes.map((theme) => theme.id);
  const [first] = themes;

  const resolve = (value) =>
    typeof value === 'string' ? value.replace(/^\{([^}]+)\}$/, 'var(--$1)') : String(value);
  const valueIn = (token, theme) =>
    typeof token.value === 'object' ? (token.value[theme] ?? token.value[first]) : token.value;
  const decl = (name, value) => `  --${name}: ${resolve(value)};`;

  const blocks = themes.map((theme) => {
    const lines = [`  color-scheme: ${theme === 'light' ? 'light' : 'dark'};`];
    for (const family of THEMED) {
      for (const token of tokens[family]?.tokens ?? []) lines.push(decl(token.name, valueIn(token, theme)));
    }
    const selector = theme === first ? `:root,\n[data-theme="${theme}"]` : `[data-theme="${theme}"]`;
    return `${selector} {\n${lines.join('\n')}\n}`;
  });

  const shared = [];
  for (const [role, stack] of Object.entries(tokens.type.families)) shared.push(decl(`font-${role}`, stack));
  for (const group of tokens.type.groups) {
    for (const style of group.styles) {
      shared.push(decl(`${style.name}-font`, `var(--font-${group.family})`));
      shared.push(decl(`${style.name}-size`, style.fontSize));
      shared.push(decl(`${style.name}-weight`, style.fontWeight));
      if (style.lineHeight !== undefined) shared.push(decl(`${style.name}-leading`, style.lineHeight));
      if (style.letterSpacing !== undefined) shared.push(decl(`${style.name}-tracking`, style.letterSpacing));
    }
  }
  for (const [family, body] of Object.entries(tokens)) {
    if (THEMED.includes(family) || family === 'type' || !Array.isArray(body?.tokens)) continue;
    shared.push('', `  /* ${family} */`);
    for (const token of body.tokens) shared.push(decl(token.name, valueIn(token, first)));
  }

  return [
    `/* ${tokens.name} — generated from tokens.json by scripts/build-tokens.mjs.`,
    `   Do not edit: change tokens.json and run \`pnpm nx run @orphee/ui:tokens\`. */`,
    '',
    blocks.join('\n\n'),
    '',
    `:root {\n${shared.join('\n')}\n}`,
    '',
  ].join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const css = buildTokensCss(JSON.parse(readFileSync(SOURCE, 'utf8')));
  if (process.argv.includes('--check')) {
    if (readFileSync(TARGET, 'utf8') !== css) {
      console.error('tokens.css is out of date with tokens.json — run `pnpm nx run @orphee/ui:tokens`.');
      process.exit(1);
    }
  } else {
    writeFileSync(TARGET, css);
    console.log(`Wrote ${TARGET}`);
  }
}
