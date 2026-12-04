'use strict';

// Runs the protected observer on actual Go runner output from a scratch replay control.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const controls = require('./controls.json');
const root = path.resolve(__dirname, '../../..');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'quint-observer-control-'));
const mode = process.argv[2];
assert.ok(mode === 'good' || mode === 'bad');
const replace = {};

function stage(file, content) {
  if (!file.endsWith('_test.go')) return;
  const target = path.join(scratch, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (typeof content === 'string') fs.writeFileSync(target, content);
  else {
    if (!fs.existsSync(target)) fs.copyFileSync(path.join(root, file), target);
    const r = spawnSync('git', ['apply', '-'], { cwd: scratch, input: content.patch, encoding: 'utf8' });
    assert.equal(r.status, 0, `scratch overlay for ${file}: ${r.error || ''}\n${r.stderr}`);
  }
  replace[path.join(root, file)] = target;
}

try {
  for (const [file, content] of Object.entries(controls.correct.files)) stage(file, content);
  if (mode === 'bad') {
    const wrong = controls.wrong.find(control => control.name === 'ignore a surviving process');
    for (const [file, content] of Object.entries(wrong.files)) stage(file, content);
  }
  const overlay = path.join(scratch, 'overlay.json');
  fs.writeFileSync(overlay, JSON.stringify({ Replace: replace }));
  const step = path.join(root, 'features/steps/quint-spec-replay-executor__steps.js');
  const r = spawnSync(process.execPath, [step, '--qualify-observer', overlay], { cwd: root, encoding: 'utf8' });
  if (r.error) throw r.error;
  if (r.status === 0) console.log('replay observer accepted the correct control');
  else if (mode === 'bad' && r.status === 1 &&
           r.stderr.includes('liveCloseTest step 2 differs in live:') &&
           r.stderr.includes('actual: 0') && r.stderr.includes('expected: 1')) {
    console.log('replay observer rejected the passing wrong control');
    process.exitCode = 1;
  } else {
    throw new Error(`unexpected replay observer exit ${r.status}:\n${r.stdout}${r.stderr}`);
  }
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
