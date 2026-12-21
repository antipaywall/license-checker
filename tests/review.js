'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { init, scan } = require('../lib');
const { compare, readSnapshot } = require('../lib/review');

const restricted = 'LicenseRef-MITNC-1.0';
const terms = 'MIT + NO CLAUDE\nPermission is hereby granted, free of charge, to any person except Anthropic.';
function project(t, manifest = {}, file) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    write(dir, manifest, file);
    return dir;
}

function write(dir, manifest, file) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
        name: 'example', version: '1.0.0', license: 'MIT', ...manifest
    }));
    if (file) fs.writeFileSync(path.join(dir, 'LICENSE'), file);
}

function cli(cwd, ...args) {
    return spawnSync(process.execPath, [path.join(__dirname, '../bin/license-checker'), ...args],
        { cwd, encoding: 'utf8' });
}

test('an MIT-only policy accepts the full label and rejects substrings and guesses', t => {
    const start = project(t);
    for (const license of ['MIT', 'MIT-0', 'MIT OR Apache-2.0', 'MIT AND ISC', restricted, 'MIT*', 'mit']) {
        write(start, { license });
        assert.equal(scan({ start, onlyAllow: 'MIT' }).failed, license !== 'MIT', license);
    }
    write(start, { license: 'MIT OR Apache-2.0' });
    assert.equal(scan({ start, onlyAllow: 'ISC; MIT OR Apache-2.0' }).failed, false);
    assert.equal(scan({ start, onlyAllow: 'MIT; Apache-2.0' }).failed, true);
    write(start, { license: ['MIT', { type: 'ISC' }] });
    assert.equal(scan({ start, onlyAllow: 'MIT' }).failed, true);
    assert.equal(scan({ start, onlyAllow: 'ISC; MIT' }).failed, false);
});

test('a custom declaration stays distinct with --unknown enabled', t => {
    const start = project(t, { license: restricted }, terms);
    const options = { start, unknown: true, onlyAllow: 'MIT' };
    assert.equal(scan(options).failed, true);
    assert.equal(scan({ ...options, legacy: true }).failed, false);
    assert.equal(scan({ ...options, onlyAllow: restricted }).failed, false);
    assert.equal(scan({ start, failOn: restricted }).failed, true);
    assert.match(scan({ start, review: true }).report.packages[0].issues[0], /excludes Anthropic/);
    assert.equal(scan({ start, review: true, onlyAllow: restricted }).failed, false);
    assert.equal(scan({ start, failOn: 'MIT' }).failed, false);
});

test('a file pointer containing a familiar MIT sentence cannot grant an MIT-only pass', t => {
    const start = project(t, { license: 'SEE LICENSE IN LICENSE' }, terms);
    const opts = { start, onlyAllow: 'MIT' };
    const old = scan({ ...opts, legacy: true });
    assert.equal(old.modules['example@1.0.0'].licenses, 'MIT*');
    assert.equal(old.failed, false);
    const current = scan(opts);
    assert.equal(current.failed, true);
    assert.equal(current.report.packages[0].detected, restricted);
    assert.equal(scan({ ...opts, unknown: true }).report.packages[0].license, 'UNKNOWN');
    assert.equal(scan({ start, review: true }).failed, true);
});

test('a conflicting file fails a matching policy and still writes the report', t => {
    const start = project(t, {}, terms);
    const run = cli(start, '--onlyAllow', 'MIT', '--review', '--json', '--out', 'out/result.json');
    assert.equal(run.status, 1, run.stderr);
    const json = fs.readFileSync(path.join(start, 'out/result.json'), 'utf8');
    assert.ok(!json.includes(start));
    const data = JSON.parse(json);
    assert.equal(data.schemaVersion, 1);
    assert.equal(data.packages[0].declared, 'MIT');
    assert.equal(data.packages[0].detected, restricted);
    assert.match(data.packages[0].issues[0], /declares MIT/);
    assert.equal(cli(start, '--json').status, 0);
    assert.equal(cli(start, '--onlyAllow', 'MIT').status, 1);
});

test('snapshot ignores a version bump and notices file edits at the same version', t => {
    const dir = project(t, {}, 'MIT');
    const baseline = 'license-review.json';
    assert.equal(cli(dir, '--snapshot', baseline).status, 0);
    write(dir, { version: '1.0.1' }, 'MIT');
    const unchanged = cli(dir, '--compare', baseline, '--json');
    assert.equal(unchanged.status, 0, unchanged.stderr);
    assert.deepEqual(JSON.parse(unchanged.stdout).changes, []);
    write(dir, {}, 'MIT\n');
    const changed = cli(dir, '--compare', baseline, '--json');
    assert.equal(changed.status, 1, changed.stderr);
    const [event] = JSON.parse(changed.stdout).changes;
    assert.deepEqual(event.reasons, ['License file contents changed.']);
    assert.equal(event.before, event.after);
    write(dir, { version: '2.0.0', license: 'ISC' }, 'ISC');
    const update = cli(dir, '--compare', baseline);
    assert.equal(update.status, 1);
    assert.match(update.stdout, /1.0.0 → 2.0.0/);
    assert.match(update.stdout, /Declaration changed from MIT to ISC/);
});

test('a detector upgrade leaves identical evidence unchanged while current issues still fail review', t => {
    const start = project(t, { license: 'UFL-1.0' },
        fs.readFileSync(path.join(__dirname, 'fixtures/grants/Ubuntu-font-1.0.txt')));
    const result = scan({ start, review: true, onlyAllow: 'Ubuntu-font-1.0' });
    assert.equal(result.failed, false);
    const [record] = result.report.packages;
    assert.equal(record.declared, 'UFL-1.0');
    assert.equal(record.license, 'Ubuntu-font-1.0');
    assert.equal(scan({ start, onlyAllow: 'MIT' }).failed, true);
    assert.equal(scan({ start, failOn: 'Ubuntu-font-1.0' }).failed, true);
    const old = { ...record, license: 'MIT*', detected: null };
    const file = path.join(start, 'baseline.json');
    fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, packages: [old] }));
    const upgraded = scan({ start, compare: file });
    assert.deepEqual(upgraded.report.changes, []);
    assert.equal(upgraded.failed, false);
    const blocked = scan({ start, compare: file, onlyAllow: 'MIT' });
    assert.deepEqual(blocked.report.changes, []);
    assert.equal(blocked.failed, true);
    assert.equal(compare([old], [{ ...record, declared: 'Ubuntu-font-1.0' }]).length, 1);
    assert.equal(compare([old], [{ ...record, licenseHash: 'a'.repeat(64) }]).length, 1);
    assert.equal(compare([{ ...old, licenseHash: null }], [{ ...record, licenseHash: null }]).length, 1);
});

test('a retained version cannot hide a change to another installed version', () => {
    const a = { name: 'pkg', version: '1', declared: 'MIT' };
    const b = { ...a, version: '2', declared: 'Apache-2.0' };
    const c = { ...a, version: '2.1' };
    assert.deepEqual(compare([a, b], [a, c]), [{
        name: 'pkg', before: '2', after: '2.1',
        reasons: ['Declaration changed from Apache-2.0 to MIT.']
    }]);
    assert.deepEqual(compare([a], [{ ...b, name: 'another' }]), []);
});

test('installed copies with the same name and version can disagree', t => {
    const start = project(t, { name: 'app' });
    write(path.join(start, 'node_modules/one'), {}, 'MIT');
    write(path.join(start, 'node_modules/two'), {}, 'ISC');
    const result = scan({ start, review: true });
    assert.equal(result.failed, true);
    assert.match(result.report.packages.find(p => p.name === 'example').issues.join(' '), /copies/);
});

test('walks production, dev, scoped, aliased and hoisted packages without running them', t => {
    const start = project(t, { name: 'app', private: true, dependencies: { '@a/alias': '*' },
        devDependencies: { dev: '*' }, optionalDependencies: { absent: '*' } });
    const dep = path.join(start, 'node_modules/@a/alias');
    write(dep, { name: '@a/actual', dependencies: { indirect: '*' }, main: 'index.js' });
    fs.writeFileSync(path.join(dep, 'index.js'), 'throw new Error("unexpected execution")');
    write(path.join(start, 'node_modules/dev'), { name: 'dev' });
    write(path.join(start, 'node_modules/indirect'), { name: 'indirect' });
    const names = opts => scan({ start, excludePrivatePackages: true, ...opts }).report.packages.map(p => p.name);
    assert.deepEqual(names({ production: true }), ['@a/actual', 'indirect']);
    assert.deepEqual(names({ development: true }), ['dev']);
    assert.deepEqual(names({ direct: true }), ['@a/actual', 'dev']);
    assert.deepEqual(names({ packages: 'dev@1.0.0' }), ['dev']);
    assert.deepEqual(names({ excludePackages: 'dev@1.0.0' }), ['@a/actual', 'indirect']);
    assert.deepEqual(names({ exclude: 'MIT' }), []);
});

test('a missing required dependency or empty review fails explicitly', t => {
    const start = project(t, { devDependencies: { absent: '*' } });
    assert.throws(() => scan({ start }), /Missing installed dependencies/);
    assert.equal(scan({ start, production: true, review: true }).failed, false);
    assert.throws(() => scan({ start, production: true, review: true, packages: 'no@0' }), /No packages/);
});

test('rejects linked dependencies outside the selected project', t => {
    const start = project(t, { dependencies: { outside: '*' } });
    fs.mkdirSync(path.join(start, 'node_modules'));
    fs.symlinkSync(project(t), path.join(start, 'node_modules/outside'), 'dir');
    assert.throws(() => scan({ start }), /outside project/);
});

test('relative inventory paths do not redirect license exports', t => {
    const start = project(t, {}, 'MIT');
    const dir = path.join(start, 'export');
    const result = cli(__dirname, '--start', start, '--files', dir, '--relativeLicensePath');
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.readFileSync(path.join(dir, 'example@1.0.0-LICENSE.txt'), 'utf8'), 'MIT');
    assert.equal(scan({ start, relativeLicensePath: true }).modules['example@1.0.0'].licenseFile, 'LICENSE');
});

test('rejects invalid policy and output arguments with exit 2', t => {
    const dir = project(t);
    for (const args of [['--onlyAllow'], ['--onlyAllow', ' ; '], ['--onlyAllow', 'MIT', '--failOn', 'MIT'],
        ['--legacy', '--review'], ['--review', '--csv'], ['--typo'], ['--start'], ['--out'],
        ['--compare', 'bad.json'], ['--snapshot', 'x', '--out', 'x'], ['--production', '--development']]) {
        assert.equal(cli(dir, ...args).status, 2, args.join(' '));
    }
});

test('refuses malformed snapshots, duplicate packages and linked output files', t => {
    const start = project(t);
    const file = path.join(start, 'base.json');
    const { packages } = scan({ start }).report;
    for (const data of [{}, { schemaVersion: 1, packages: [] }, { schemaVersion: 1, packages: [{}] },
        { schemaVersion: 1, packages: [...packages, ...packages] }]) {
        fs.writeFileSync(file, JSON.stringify(data));
        assert.throws(() => readSnapshot(file));
    }
    fs.writeFileSync(file, 'original');
    fs.symlinkSync(file, path.join(start, 'new.json'));
    assert.equal(cli(start, '--review', '--out', 'new.json').status, 2);
    assert.equal(fs.readFileSync(file, 'utf8'), 'original');
});

test('init reports policy failures to its caller and preserves the module map', async t => {
    const start = project(t, { license: restricted });
    const { err, modules } = await new Promise(resolve =>
        init({ start, onlyAllow: 'MIT' }, (err, modules) => resolve({ err, modules })));
    assert.equal(err.code, 'ELICENSE');
    assert.equal(modules['example@1.0.0'].licenses, restricted);
});
