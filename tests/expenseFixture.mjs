import { readFileSync } from 'node:fs';
import { compileFunction } from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';

// Only injected imports are available. Never initialise Clerk, Prisma or a live AI client.
const compiled = new Map();
export function load(path, imports, logger) {
  if (!compiled.has(path)) {
    const source = readFileSync(new URL('../' + path, import.meta.url), 'utf8');
    const { outputText } = ts.transpileModule(source, {
      fileName: path,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    });
    compiled.set(path, compileFunction(outputText, ['exports', 'require', 'console', 'process'], {
      filename: path,
    }));
  }
  const exports = {};
  compiled.get(path)(exports, name => {
    if (!Object.hasOwn(imports, name)) throw new Error('Unexpected import: ' + name);
    return imports[name];
  }, logger, { env: { OPENROUTER_MODEL: 'PRIVATE-model' } });
  return exports;
}

export const validation = load('lib/expenseValidation.ts', {
  zod: { z },
  './finance/money': load('lib/finance/money.ts', {}),
});
