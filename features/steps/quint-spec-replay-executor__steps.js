'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const prefix = 'quint-spec-replay-executor: ';
const root = path.resolve(__dirname, '../..');
const model = '.kogen/intents/quint-spec-replay-executor/model.qnt';
const packageDir = 'executor/claudecode';
const traceDir = 'testdata/session-replay';
const testName = 'TestConformance';
const timeout = { timeout: 120_000 }; // Cucumber limit; no subprocess timeout.
const filename = name => `${name}.itf.json`;

function run(command, args, cwd = root) {
  const r = spawnSync(command, args, { cwd, encoding: 'utf8' });
  const output = (r.stdout || '') + (r.stderr || '');
  const diagnostic = `${[command, ...args].join(' ')} in ${cwd}: exit ${r.status}, signal ${r.signal}\n${output}`;
  if (r.error) throw new Error(`${diagnostic}${r.error.message}`);
  return { status: r.status, output, diagnostic };
}

function readTraces(dir) {
  return Object.fromEntries(fs.readdirSync(dir).filter(name => name.endsWith('.itf.json')).sort().map(name =>
    [name, JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'))]));
}

function exportTraces(dir) {
  fs.mkdirSync(dir, { recursive: true });
  assert.ok(process.env.KOGEN_NODE && process.env.KOGEN_QUINT, 'Kogen Node and Quint are required');
  const r = run(process.env.KOGEN_NODE, [process.env.KOGEN_QUINT, 'test', model,
    '--backend=typescript', '--max-samples=1', `--out-itf=${path.join(dir, '{test}.itf.json')}`]);
  assert.equal(r.status, 0, r.diagnostic);
  return readTraces(dir);
}

function writeTraces(dir, traces) {
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, trace] of Object.entries(traces)) {
    fs.writeFileSync(path.join(dir, name), JSON.stringify(trace, null, 2) + '\n');
  }
}

function compile(scratch, overlay) {
  const binary = path.join(scratch, 'claudecode.test');
  const args = ['test', '-c', '-trimpath', '-o', binary];
  if (overlay) args.push('-overlay', overlay);
  const r = run('go', [...args, `./${packageDir}`]);
  assert.equal(r.status, 0, `${testName} binary failed to compile: ${r.diagnostic}`);
  return binary;
}

function compareExit(binary, cwd, exit, example) {
  // Do not rerun the unrelated conformance scripts for every trace mutation.
  const scripts = path.join(root, 'executor/conformance/scripts');
  const names = fs.readdirSync(scripts).filter(name => name.endsWith('.json')).map(name => {
    const script = JSON.parse(fs.readFileSync(path.join(scripts, name), 'utf8'));
    return script.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  });
  const r = run(binary, ['-test.count=1', `-test.run=^${testName}$`,
    `-test.skip=^${testName}$/^(${names.join('|')})$`, '-test.v'], cwd);
  const message = `${testName} (./${packageDir}), ${example}: ${r.diagnostic}`;
  assert.match(r.output, /^=== RUN\s+TestConformance$/m, `${message}\nThe required test did not run`);
  assert.equal(r.status, exit, message);
  assert.match(r.output, exit === 0 ? /^--- PASS: TestConformance \(/m : /^--- FAIL: TestConformance \(/m,
    `${message}\nThe required test did not report the expected outcome`);
}

function checkReplay(scratch, binary, traces, exit, example) {
  const cwd = fs.mkdtempSync(path.join(scratch, 'replay-'));
  try {
    writeTraces(path.join(cwd, traceDir), traces);
    compareExit(binary, cwd, exit, example);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}

function checkMissing(scratch, binary, traces, row) {
  const reduced = structuredClone(traces);
  if (row.remove === 'trace') delete reduced[filename(row.path)];
  else {
    assert.equal(row.remove, 'last step');
    reduced[filename(row.path)].states.pop();
  }
  checkReplay(scratch, binary, reduced, 1, `${row.path} missing ${row.remove}`);
}

function checkDifference(scratch, binary, traces, row) {
  const changed = structuredClone(traces);
  const state = changed[filename(row.path)].states[Number(row.step)].state;
  assert.ok(Object.hasOwn(state, row.field), `not a model field: ${row.field}`);
  if (row.field === 'launches') state.launches = { '#bigint': row.replacement };
  else if (row.field === 'live') state.live = JSON.parse(row.replacement);
  else state[row.field] = row.replacement;
  assert.notDeepEqual(changed, traces, 'the negative example must change the observation');
  checkReplay(scratch, binary, changed, 1, `${row.path} step ${row.step} differs in ${row.field}`);
}

function observations(traces) {
  return Object.entries(traces).flatMap(([name, trace]) => trace.states.slice(1).map(({ state }) => ({
    path: name.slice(0, -'.itf.json'.length), action: state.op, feedback: state.feedback,
    result: state.result, detail: state.detail, launches: state.launches['#bigint'], live: String(state.live),
  })));
}

function statesOnly(traces) {
  return Object.fromEntries(Object.entries(traces).map(([name, { states, vars }]) => [name, { vars, states }]));
}

if (require.main === module) {
  const [mode, dir] = process.argv.slice(2);
  assert.ok(mode === '--export-fixtures' || mode === '--qualify-observer');
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'quint-session-export-'));
  try {
    const traces = exportTraces(path.join(scratch, 'quint'));
    if (mode === '--export-fixtures') {
      for (const trace of Object.values(traces)) {
        delete trace['#meta'].description;
        delete trace['#meta'].timestamp;
      }
      writeTraces(path.resolve(dir), traces);
    } else {
      const binary = compile(scratch, path.resolve(dir));
      checkReplay(scratch, binary, traces, 0, 'unmodified Quint paths');
      checkDifference(scratch, binary, traces, { path: 'liveCloseTest', step: '2', field: 'live', replacement: 'true' });
    }
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
} else {
  const { Given, When, Then, After, AfterAll } = require('@cucumber/cucumber');
  let binaryScratch;
  let binary;
  let traces;
  Given(prefix + 'Quint exports the lifecycle traces', timeout, function () {
    this.quintSessionReplay = fs.mkdtempSync(path.join(os.tmpdir(), 'quint-session-replay-'));
    traces ||= exportTraces(path.join(this.quintSessionReplay, 'quint'));
    this.quintSessionTraces = traces;
  });
  When(prefix + 'the Claude Code conformance test is compiled', timeout, function () {
    binaryScratch ||= fs.mkdtempSync(path.join(os.tmpdir(), 'quint-session-bin-'));
    binary ||= compile(binaryScratch);
    this.quintSessionBinary = binary;
  });
  Then(prefix + 'the native test agrees with these ordered Quint observations', timeout, function (table) {
    const expected = table.hashes();
    const paths = new Set(expected.map(row => row.path));
    assert.deepEqual(observations(this.quintSessionTraces).filter(row => paths.has(row.path)), expected);
    checkReplay(this.quintSessionReplay, this.quintSessionBinary, this.quintSessionTraces, 0, 'unmodified Quint paths');
  });
  Then(prefix + 'the native test rejects these missing paths', timeout, function (table) {
    for (const row of table.hashes()) checkMissing(this.quintSessionReplay, this.quintSessionBinary, this.quintSessionTraces, row);
  });
  Then(prefix + 'the native test rejects these different outcomes', timeout, function (table) {
    for (const row of table.hashes()) checkDifference(this.quintSessionReplay, this.quintSessionBinary, this.quintSessionTraces, row);
  });
  Then(prefix + 'the normal Go test inputs have the same Quint states', function () {
    assert.deepEqual(statesOnly(readTraces(path.join(root, packageDir, traceDir))), statesOnly(this.quintSessionTraces));
  });
  AfterAll(function () {
    if (binaryScratch) fs.rmSync(binaryScratch, { recursive: true, force: true });
  });
  After(function () {
    if (this.quintSessionReplay) fs.rmSync(this.quintSessionReplay, { recursive: true, force: true });
  });
}
