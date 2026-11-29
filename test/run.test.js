// Tests for the assembly simulator and the Compiler Explorer answer parser.
const assert = require('assert');
globalThis.window = globalThis;
require('../public/js/examples.js');
require('../public/js/asm-sim.js');
const r = globalThis.AsmSim.simulate(globalThis.CODE_EXAMPLES.asm, '');
assert.strictEqual(r.stdout, 'Done!\n'); assert.strictEqual(r.exitCode, 0);
assert.strictEqual(globalThis.AsmSim.simulate('extern printf\nsection .text\nmain:\n call printf\n ret', ''), null, 'unsupported code falls back to the server');
assert.strictEqual(globalThis.AsmSim.simulate('section .text\n_start:\n jmp _start', '', { maxSteps: 1000 }).timedOut, true);
import('../functions/api/run-core.mjs').then(({ normalise, asmFlavour }) => {
  const ok = normalise({ code: 0, didExecute: true, stdout: [{ text: 'hi' }], stderr: [], buildResult: { code: 0, stdout: [], stderr: [] } }, 'g142', 5);
  assert.strictEqual(ok.stdout, 'hi'); assert.strictEqual(ok.phase, 'run');
  const bad = normalise({ code: -1, didExecute: false, stdout: [], stderr: [], buildResult: { code: 1, stdout: [], stderr: [{ text: '<source>:3:5: error: x' }] } }, 'g142', 5);
  assert.strictEqual(bad.phase, 'compile'); assert.ok(bad.stderr.includes('your code:3:5'));
  const nested = normalise({ code: 0, asm: [], execResult: { code: 2, didExecute: true, stdout: [{ text: 'a' }], stderr: [{ text: 'b' }], buildResult: { code: 0 } } }, 'x', 1);
  assert.strictEqual(nested.exitCode, 2);
  assert.strictEqual(asmFlavour('section .text\n mov rax, 1'), 'nasm'); assert.strictEqual(asmFlavour('.text\n movq $1, %rax'), 'gas');
  console.log('ok - runner checks passed');
});
