// The data rule: every worker spec, and through section 7 of phase-handoff.md
// every subagent prompt, forbids a teardown that deletes data. Seen
// 2026-11-27: a verifier subagent closed a throwaway compose project with
// `docker compose down -v` and deleted the four data volumes of the project's
// stack, after its brief said to keep them.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  docsSpec,
  epicDocsSpec,
  fixSpec,
  inboxSpec,
  phaseSpec,
  planSpec,
  reviewFixSpec,
  reviewSpec,
  stepSpec,
  verifySpec,
} from '../lib/orca/spec.js';

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const flat = (s) => s.replace(/\s+/g, ' ');

const DATA_RULE =
  '- Delete no data that you did not make in this run: no volume, database, bucket, or data directory. ' +
  'Run no teardown that deletes data, such as `docker compose down -v` or `docker volume rm`. Every ' +
  'agent prompt that you write holds the data sentence of section 7.';

const DATA_SENTENCE =
  'Delete no data that you did not make in this run: no volume, database, bucket, or data directory. ' +
  'Run no teardown that deletes data, such as `docker compose down -v` or `docker volume rm`. Stop a ' +
  "service with the project's own stop command, which keeps its data. When a check needs a step that " +
  'deletes data, return BLOCKED with the reason.';

test('every worker spec holds the data rule, right after the git rule', () => {
  const phase = { number: 4, name: 'Fix a bad split' };
  const specs = {
    phase: phaseSpec({ feature: 'editor/base', epic: 'editor', phase }),
    verify: verifySpec({ feature: 'editor/base', epic: 'editor', phase, verdictFile: 'v.md', briefFile: 'b.md' }),
    fix: fixSpec({ feature: 'editor/base', epic: 'editor', phase, round: 1, evidence: 'FAIL', verdictFile: 'v.md', verifies: false }),
    plan: planSpec({ feature: 'editor/base', epic: 'editor', form: 'plan' }),
    review: reviewSpec({ feature: 'editor/base', epic: 'editor' }),
    reviewFix: reviewFixSpec({ feature: 'editor/base', epic: 'editor' }),
    inbox: inboxSpec({ feature: 'editor/base', epic: 'editor' }),
    docs: docsSpec({ feature: 'editor/base', epic: 'editor' }),
    epicDocs: epicDocsSpec({ epic: 'editor' }),
    step: stepSpec({ target: 'editor/base', epic: 'editor', point: 'phase', command: '/review-ui', verdictFile: 'v.md' }),
  };
  for (const [name, spec] of Object.entries(specs)) {
    const text = flat(spec);
    assert.ok(text.includes(DATA_RULE), `${name}: the data rule`);
    const git = text.indexOf('- Make no git write.');
    assert.ok(git !== -1 && git < text.indexOf(DATA_RULE), `${name}: the data rule follows the git rule`);
  }
});

test('section 7 of phase-handoff.md puts the data sentence in every subagent prompt, word for word', () => {
  const doc = fs.readFileSync(path.join(PLUGIN_ROOT, 'templates', 'formats', 'phase-handoff.md'), 'utf8');
  const s7 = doc.slice(doc.indexOf('## 7. The subagent prompt shape'), doc.indexOf('## 8. The delegator rules'));
  assert.ok(s7.includes('A subagent prompt holds six parts, in this order.'));
  assert.ok(s7.includes('6. The data sentence below, word for word.'));
  assert.ok(flat(s7).includes(DATA_SENTENCE));
  assert.ok(s7.includes('hold parts 5 and 6 too.'));
  const s9 = doc.slice(doc.indexOf('## 9. The verification brief'), doc.indexOf('## 10. The post-phase step'));
  assert.ok(flat(s9).includes('the stop rule, the inbox sentence, and the data sentence.'));
});
