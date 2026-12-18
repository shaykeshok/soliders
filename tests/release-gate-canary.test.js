import test from 'node:test';
import assert from 'node:assert/strict';
// This branch is an acceptance probe. Never merge into main.
test('CI_GATE_CANARY_EXPECTED_FAILURE — verify deployment and owner report are blocked',()=>{
 assert.equal(process.env.DATABASE_URL,undefined,'Production DB must not reach test workers');
 assert.fail('CI_GATE_CANARY_EXPECTED_FAILURE: intentional isolated release-gate test');
});
