const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const DRIVER = 'native-response-deadline-classification__driver';
const PREFIX = 'native-response-deadline-classification';
const FAMILY = ['provider', 'unavailable', 4];
const EXPECT = {
  streaming: { end: 'budget', requests: 1, bytes: 'positive', absolute: true },
  silent: { end: 'budget', requests: 1, bytes: 'zero', absolute: true },
  idle: { end: 'idle', requests: 3, bytes: 'positive', absolute: false },
  transport: { end: 'transport', requests: 3, bytes: 'zero', absolute: false },
};
const KEYS = ['headers_ms', 'first_byte_ms', 'last_byte_ms', 'last_progress_ms', 'ttft_ms', 'stream_bytes', 'end_reason'];

function need(ok, message) {
  if (!ok) throw new Error(message);
}

// causeOf finds the machine-readable cause at run time: the one string entry of the failure's
// diagnostic map other than the recorded end reason.
function causeOf(f) {
  if (!f || typeof f !== 'object') return undefined;
  const strings = Object.entries(f).filter(([k, v]) => typeof v === 'string' && k !== 'end_reason' && v !== '');
  return strings.length === 1 ? strings[0][1] : undefined;
}

function verifyFamily(name, r) {
  need(r.class === FAMILY[0] && r.reason === FAMILY[1] && r.exit === FAMILY[2], `${name}: expected provider/unavailable exit 4, got ${r.class}/${r.reason} exit ${r.exit}`);
  need(r.budget_ms === 600000, `${name}: expected budget 600000 ms, got ${r.budget_ms}`);
}

function verifyRequests(name, r) {
  need(r.requests === EXPECT[name].requests, `${name}: expected ${EXPECT[name].requests} request(s), got ${r.requests}`);
}

function verifyCheckpoint(name, r) {
  need(r.checkpoint_unchanged === true, `${name}: the saved transcript changed`);
  need(r.candidate_unchanged === true, `${name}: the candidate file changed`);
  need(r.resume_ok === true, `${name}: the session did not resume`);
  need(r.resumed_round_ok === true, `${name}: the resumed round did not complete`);
}

function verifyCause(name, r) {
  const e = EXPECT[name];
  need(causeOf(r.failure) !== undefined, `${name}: no single machine-readable cause in the failure`);
  const detail = String(r.detail);
  if (e.absolute) {
    need(detail.includes('10 minutes'), `${name}: message does not name 10 minutes: ${detail}`);
    need(detail.includes('absolute'), `${name}: message does not name the absolute deadline: ${detail}`);
  } else {
    need(!detail.includes('absolute'), `${name}: message names the absolute deadline: ${detail}`);
  }
}

function verifyObservations(name, r) {
  const e = EXPECT[name];
  const f = r.failure || {};
  for (const k of KEYS) need(k in f, `${name}: failure lacks ${k}`);
  need(f.ttft_ms === null, `${name}: expected a null first parsed delta, got ${f.ttft_ms}`);
  need(f.end_reason === e.end, `${name}: expected end reason ${e.end}, got ${f.end_reason}`);
  if (e.bytes === 'positive') need(typeof f.stream_bytes === 'number' && f.stream_bytes > 0, `${name}: expected positive stream bytes, got ${f.stream_bytes}`);
  else need(f.stream_bytes === 0, `${name}: expected zero stream bytes, got ${f.stream_bytes}`);
  if (name === 'streaming') {
    need(typeof f.last_byte_ms === 'number' && f.last_byte_ms >= 300000, `${name}: expected late last bytes, got ${f.last_byte_ms}`);
    need(typeof f.last_progress_ms === 'number' && f.last_progress_ms > 0, `${name}: expected recorded response progress, got ${f.last_progress_ms}`);
  }
  if (name === 'idle') need(typeof f.last_byte_ms === 'number' && f.last_byte_ms >= 0, `${name}: expected a last byte time, got ${f.last_byte_ms}`);
}

function verifyAll(name, r) {
  verifyFamily(name, r);
  verifyRequests(name, r);
  verifyCheckpoint(name, r);
  verifyCause(name, r);
  verifyObservations(name, r);
}

// classifierPresent: agent defines the classification; otherwise the driver is built with its
// do-nothing classify, so the unchanged behaviour is observed before the new behaviour fails.
function classifierPresent() {
  const dir = path.join(root, 'agent');
  return fs.readdirSync(dir).filter((f) => f.endsWith('.go') && !f.endsWith('_test.go'))
    .some((f) => /func ClassifyResponseFailure\(/.test(fs.readFileSync(path.join(dir, f), 'utf8')));
}

let binary;
function driver() {
  if (binary) return binary;
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'response-deadline-'));
  const out = path.join(scratch, 'driver');
  const classify = classifierPresent() ? 'classify_real.go' : 'classify_stub.go';
  const build = spawnSync('go', ['build', '-o', out, path.join(__dirname, DRIVER, 'main.go'), path.join(__dirname, DRIVER, classify)], { cwd: root, encoding: 'utf8', timeout: 100000 });
  assert.equal(build.status, 0, `building the response deadline driver failed: ${build.error || ''}\n${build.stdout}${build.stderr}`);
  binary = out;
  return binary;
}

function run(scenario) {
  const result = spawnSync(driver(), [scenario], { cwd: root, encoding: 'utf8', timeout: 100000 });
  assert.equal(result.status, 0, `driver ${scenario} exited ${result.status}: ${result.error || ''}${result.stdout}${result.stderr}`);
  return JSON.parse(result.stdout);
}

if (require.main === module) {
  try {
    const [mode, name, file] = process.argv.slice(2);
    need(mode === 'check' && EXPECT[name] && file, 'usage: check <streaming|silent|idle|transport> <result.json>');
    verifyAll(name, JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')));
    process.stdout.write('verified\n');
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
} else {
  const { Given, When, Then } = require('@cucumber/cucumber');
  const opts = { timeout: 120000 };
  const state = (world) => (world.deadline ||= {});
  const outcome = (world) => {
    const s = state(world);
    return (s[s.name] ||= run(s.name));
  };
  const choose = (name) => function () { state(this).name = name; };

  Given(`${PREFIX}: the budget adapter, the loop session and the driver source are present`, function () {
    for (const file of ['agent/budget.go', 'agent/budget_test.go', 'go.mod']) assert.ok(fs.statSync(path.join(root, file)).isFile(), file);
    for (const file of ['main.go', 'classify_stub.go', 'classify_real.go']) assert.ok(fs.statSync(path.join(__dirname, DRIVER, file)).isFile(), file);
  });
  When(`${PREFIX}: the second native round streams progress until the absolute budget ends it`, choose('streaming'));
  When(`${PREFIX}: the second native round stays silent until the absolute budget ends it`, choose('silent'));
  When(`${PREFIX}: the second native round delivers one progress event and then goes idle`, choose('idle'));
  When(`${PREFIX}: the second native round loses its connection after the response headers`, choose('transport'));
  When(`${PREFIX}: all four failing rounds and a successful round have run`, function () { state(this).name = 'all'; });

  Then(/^native-response-deadline-classification: the failure is provider\/unavailable with exit 4 and a budget of 600000 ms$/, opts, function () {
    verifyFamily(state(this).name, outcome(this));
  });
  Then(/^native-response-deadline-classification: exactly (\d+) requests? (?:was|were) sent for the failed round$/, opts, function (n) {
    const name = state(this).name;
    assert.equal(EXPECT[name].requests, Number(n), `${name}: feature names ${n} request(s)`);
    verifyRequests(name, outcome(this));
  });
  Then(`${PREFIX}: the saved transcript and the candidate file are unchanged and the session resumes to a completed round`, opts, function () {
    verifyCheckpoint(state(this).name, outcome(this));
  });
  Then(/^native-response-deadline-classification: the failure exposes a machine-readable cause and its message (does not name|names) the (?:10 minute )?absolute response deadline$/, opts, function (names) {
    const name = state(this).name;
    assert.equal(names === 'names', EXPECT[name].absolute, `${name}: feature and fixture disagree about naming the deadline`);
    verifyCause(name, outcome(this));
  });
  Then(/^native-response-deadline-classification: the failure keeps (?:late stream timing with )?(positive|zero) stream bytes, a null first parsed delta and end reason "([a-z]+)"$/, opts, function (bytes, end) {
    const name = state(this).name;
    assert.equal(EXPECT[name].bytes, bytes, `${name}: feature names ${bytes} stream bytes`);
    assert.equal(EXPECT[name].end, end, `${name}: feature names end reason ${end}`);
    verifyObservations(name, outcome(this));
  });
  Then(/^native-response-deadline-classification: the successful round completed with (\d+) request, the budget stayed 600000 ms and classifying no error returned no error$/, opts, function (n) {
    const r = run('success');
    assert.equal(r.round_error, false, 'the successful round returned an error');
    assert.equal(r.requests, Number(n), `expected ${n} request, got ${r.requests}`);
    assert.equal(r.budget_ms, 600000, 'the budget changed');
    assert.equal(r.classified_nil, true, 'classifying a nil error returned an error');
    assert.equal(r.resumed_round_ok, true, 'the successful round did not complete');
  });
  Then(`${PREFIX}: the two absolute-budget outcomes share one cause and differ in stream bytes, and idle and transport have causes different from it and from each other`, opts, function () {
    const r = Object.fromEntries(Object.keys(EXPECT).map((n) => [n, run(n)]));
    for (const n of Object.keys(EXPECT)) verifyAll(n, r[n]);
    const cause = (n) => causeOf(r[n].failure);
    assert.equal(cause('streaming'), cause('silent'), 'the two absolute-budget outcomes must share one cause');
    assert.ok(r.streaming.failure.stream_bytes > 0 && r.silent.failure.stream_bytes === 0, 'streaming and silent expiries must differ in stream bytes');
    const all = new Set([cause('streaming'), cause('idle'), cause('transport')]);
    assert.equal(all.size, 3, `idle, transport and absolute-budget causes must be pairwise different: ${[...all]}`);
  });
}
