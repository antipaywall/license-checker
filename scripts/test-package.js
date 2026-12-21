'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'license-checker-pack-'));
const npm = (cwd, ...args) => execFileSync(process.execPath,
    [process.env.npm_execpath, ...args, '--ignore-scripts'], { cwd, encoding: 'utf8' });

try {
    const [archive] = JSON.parse(npm(path.join(__dirname, '..'), 'pack', '--json', '--pack-destination', dir));
    assert.equal(archive.name, '@antipaywall/license-checker');
    assert.ok(archive.files.some(f => f.path === 'LICENSE'));
    assert.ok(archive.files.every(f => /^(?:lib\/|bin\/|(?:README|CHANGELOG)\.md$|package\.json$|LICENSE$)/.test(f.path)));
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ private: true }));
    npm(dir, 'install', '--no-audit', '--no-fund', path.join(dir, archive.filename));
    const fixture = path.join(__dirname, '../tests/fixtures/excludeBSD');
    for (const bin of ['license-checker', 'antipaywall-license-checker']) {
        const command = path.join(dir, 'node_modules/.bin', bin);
        const run = id => spawnSync(process.execPath, [command, '--start', fixture,
            '--review', '--json', '--onlyAllow', id], { cwd: dir, encoding: 'utf8' });
        const pass = run('BSD-3-Clause');
        assert.equal(pass.status, 0, pass.stderr);
        assert.equal(JSON.parse(pass.stdout).packages[0].license, 'BSD-3-Clause');
        const fail = run('BSD');
        assert.equal(fail.status, 1, fail.stderr);
        assert.match(JSON.parse(fail.stdout).packages[0].issues[0], /onlyAllow/);
    }
    console.log('Installed ' + archive.filename + ' and verified both CLI names.');
} finally {
    fs.rmSync(dir, { recursive: true, force: true });
}
