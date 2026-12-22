import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..', '..');
const tokens = JSON.parse(readFileSync(join(import.meta.dirname, 'tokens.json'), 'utf8'));
const css = readFileSync(join(import.meta.dirname, 'tokens.css'), 'utf8');

describe('tokens.css', () => {
  it('is what build-tokens.mjs makes from tokens.json', () => {
    // Throws, failing the test, when the committed file has drifted.
    expect(() =>
      execFileSync('node', [join(root, 'scripts', 'build-tokens.mjs'), '--check'], { stdio: 'pipe' }),
    ).not.toThrow();
  });

  it('declares every colour token in every theme block', () => {
    const blocks = css.split(/\n\n/).filter((block) => block.includes('data-theme'));
    expect(blocks).toHaveLength(tokens.color.themes.length);
    for (const block of blocks) {
      for (const token of tokens.color.tokens) expect(block).toContain(`--${token.name}: `);
    }
  });

  it('turns an alias into a var() so it follows the theme', () => {
    expect(css).toContain('--color-success: var(--color-added);');
  });
});
