import { describe, expect, it } from 'vitest';

import { parseLiteralCommands } from '../../../binding/index.js';
import { getCommandStartIndex } from '../migrator/shared.ts';

describe('native literal command analysis', () => {
  it('returns UTF-16 ranges into the original source, including quoted words', () => {
    const source = `  echo '你好🦀' && MODE="café" pnpm exec v"p" config "--no-hooks" || echo 'e\u0301'`;
    const commands = parseLiteralCommands(source, true)!;
    expect(commands.map((tokens) => tokens.map(({ value }) => value))).toEqual([
      ['echo', '你好🦀'],
      ['MODE=café', 'pnpm', 'exec', 'lined', 'config', '--no-hooks'],
      ['echo', 'e\u0301'],
    ]);
    expect(
      commands.map((tokens) => tokens.map(({ start, end }) => source.slice(start, end))),
    ).toEqual([
      ['echo', "'你好🦀'"],
      ['MODE="café"', 'pnpm', 'exec', 'v"p"', 'config', '"--no-hooks"'],
      ['echo', "'e\u0301'"],
    ]);
    const flag = commands[1].at(-1)!;
    expect(source.slice(0, flag.start) + '--hooks' + source.slice(flag.end)).toBe(
      `  echo '你好🦀' && MODE="café" pnpm exec v"p" config --hooks || echo 'e\u0301'`,
    );
  });

  it.each(['pnpm exec', 'npm exec --', 'yarn', 'bun x', 'npx', 'bunx'])(
    'keeps the %s wrapper policy in the caller',
    (wrapper) => {
      const tokens = parseLiteralCommands(`${wrapper} lined config`, false)![0];
      const values = tokens.map(({ value }) => value);
      expect(values.slice(getCommandStartIndex(values))).toEqual(['lined', 'config']);
    },
  );

  it('keeps environment assignments and stateful commands for caller policies', () => {
    expect(
      parseLiteralCommands(`MODE='unit && extra' vitest; cd child && lined test`, true)?.map(
        (tokens) => tokens.map(({ value }) => value),
      ),
    ).toEqual([
      ['MODE=unit && extra', 'vitest'],
      ['cd', 'child'],
      ['lined', 'test'],
    ]);
  });

  it('does not interpret command names inside arguments', () => {
    expect(
      parseLiteralCommands('echo lined config --no-hooks', false)?.[0].map(({ value }) => value),
    ).toEqual(['echo', 'lined', 'config', '--no-hooks']);
    expect(
      parseLiteralCommands(`lined config "" '$FLAGS; && # literal'`, false)?.[0].map(
        ({ value }) => value,
      ),
    ).toEqual(['lined', 'config', '', '$FLAGS; && # literal']);
  });

  it.each([
    'lined config "$FLAGS"',
    'MODE=$(node env.js) lined config',
    'lined config | tee log',
    'lined config > log',
    'lined config &',
    'lined config # comment',
    'lined config\nvp config',
    'lined config &&',
    'lined config;',
    'if true; then lined config; fi',
    'lined config "unterminated',
  ])('rejects unsupported syntax in %s', (source) => {
    expect(parseLiteralCommands(source, true)).toBeNull();
    expect(parseLiteralCommands(source, false)).toBeNull();
  });

  it('keeps single-command and command-list contracts distinct', () => {
    expect(parseLiteralCommands(' \t', false)).toEqual([[]]);
    expect(parseLiteralCommands(' \t', true)).toBeNull();
    expect(parseLiteralCommands('lined config && echo done', false)).toBeNull();
    expect(parseLiteralCommands('lined config && echo done', true)).toHaveLength(2);
  });
});
