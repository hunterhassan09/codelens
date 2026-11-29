// Smoke tests: every example parses, produces explanations, symbols and a flowchart.
const assert = require('assert');
global.window = {};
require('../public/js/examples.js');
const A = require('../public/js/analyzer.js');
const F = require('../public/js/flowchart.js');
let n = 0;
for (const [lang, code] of Object.entries(window.CODE_EXAMPLES)) {
  assert.strictEqual(A.detectLanguage(code), lang, `detects ${lang}`);
  const r = A.analyze(code, lang);
  const explained = r.lines.filter((l) => l.kind !== 'blank');
  assert.ok(explained.every((l) => l.explain && l.explain.length > 5), `${lang}: every line explained`);
  assert.ok(r.symbols.variables.length > 0, `${lang}: variables found`);
  assert.ok(r.symbols.functions.length > 0, `${lang}: functions found`);
  for (const s of F.scopes(r)) { const fc = F.build(r, s.id); assert.ok(/^flowchart TD/.test(fc.code) && fc.code.includes('-->'), `${lang}/${s.name}: flowchart`); }
  n++;
}
const py = A.analyze('x = 5\nif x > 3:\n    print("big")\n', 'python');
assert.deepStrictEqual(py.symbols.variables.map((v) => [v.name, v.type, v.used]), [['x', 'int', [2]]]);
const c = A.analyze('int main() {\n  int i;\n  for (i = 0; i < 3; i++)\n    printf("%d", i);\n  return 0;\n}\n', 'c');
assert.strictEqual(c.symbols.functions[0].endLine, 6, 'braceless for body closes correctly');
console.log(`ok - ${n} languages + 2 unit checks passed`);
