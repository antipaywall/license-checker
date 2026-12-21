'use strict';

// Optional network benchmark. See https://www.antipaywall.org/research/license-changes
// for the sampling method. This is one license template, not an npm prevalence estimate.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { gunzipSync } = require('node:zlib');
const { scan } = require('../lib');
const { compare } = require('../lib/review');
const releases = require('./releases.json');

const MiB = 1024 * 1024;

async function download({ name, version, integrity }) {
    assert.match(name, /^(?:@[a-z0-9-]+\/)?[a-z0-9-]+$/);
    assert.match(version, /^\d+\.\d+\.\d+$/);
    const filename = name.split('/').pop() + '-' + version + '.tgz';
    const url = 'https://registry.npmjs.org/' + name + '/-/' + filename;
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(url + ' returned ' + response.status);
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
        size += chunk.length;
        assert.ok(size <= 32 * MiB, 'Archive too large: ' + filename);
        chunks.push(chunk);
    }
    const archive = Buffer.concat(chunks);
    const actual = 'sha512-' + createHash('sha512').update(archive).digest('base64');
    assert.equal(actual, integrity, 'Registry integrity mismatch for ' + filename);
    return gunzipSync(archive, { maxOutputLength: 128 * MiB });
}

// These pinned npm archives use short, regular tar members. Read only two exact
// entries into memory. Never use an archive path as a destination or follow links.
function readMembers(tar) {
    const files = new Map();
    for (let offset = 0; offset + 512 <= tar.length && tar[offset];) {
        const header = tar.subarray(offset, offset + 512);
        const member = header.toString('latin1', 0, 100).split('\0')[0];
        const octal = header.toString('latin1', 124, 136).replace(/\0/g, '').trim();
        assert.match(octal, /^[0-7]+$/);
        const length = parseInt(octal, 8);
        offset += 512;
        assert.ok(offset + length <= tar.length, 'Truncated archive');
        if (member === 'package/package.json' || member === 'package/LICENSE') {
            assert.ok(!header[345] && [0, 48].includes(header[156]), 'Expected a regular file');
            assert.ok(length <= MiB && !files.has(member), 'Oversize or duplicate ' + member);
            files.set(member, tar.subarray(offset, offset + length));
        }
        offset += Math.ceil(length / 512) * 512;
    }
    assert.ok(files.has('package/package.json'), 'Missing package.json');
    return files;
}

async function check(pin) {
    const files = readMembers(await download(pin));
    const manifest = files.get('package/package.json');
    const { name, version } = JSON.parse(manifest);
    assert.equal(name, pin.name);
    assert.equal(version, pin.version);
    const start = fs.mkdtempSync(path.join(tmpdir(), 'antipaywall-pair-'));
    try {
        const dir = path.join(start, 'node_modules', name);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'package.json'), manifest);
        if (files.has('package/LICENSE')) fs.writeFileSync(path.join(dir, 'LICENSE'), files.get('package/LICENSE'));
        fs.writeFileSync(path.join(start, 'package.json'), JSON.stringify({
            name: 'fixture', version: '1.0.0', license: 'MIT', dependencies: { [name]: version }
        }));
        const options = { start, direct: true, onlyAllow: 'MIT', excludePackages: 'fixture@1.0.0' };
        const current = scan(options);
        const legacy = scan({ ...options, legacy: true });
        assert.equal(current.report.packages.length, 1);
        assert.equal(legacy.report.packages.length, 1);
        return { pkg: current.report.packages[0], strict: !current.failed, legacy: !legacy.failed };
    } finally {
        fs.rmSync(start, { recursive: true, force: true });
    }
}

async function run() {
    assert.equal(releases.length, 52);
    const before = [];
    const after = [];
    for (let i = 0; i < releases.length; i += 2) {
        const [previous, update] = await Promise.all([check(releases[i]), check(releases[i + 1])]);
        assert.equal(previous.pkg.name, update.pkg.name);
        assert.notEqual(previous.pkg.version, update.pkg.version);
        assert.equal(update.pkg.detected, 'LicenseRef-MITNC-1.0');
        before.push(previous);
        after.push(update);
    }
    assert.equal(new Set(before.map(r => r.pkg.name)).size, 26);
    const changes = compare(before.map(r => r.pkg), after.map(r => r.pkg));
    console.log('26 npm pairs verified (SHA-512). Only package.json and root LICENSE were scanned.');
    for (const key of ['legacy', 'strict']) {
        const counts = [before, after].map(group => group.filter(r => r[key]).length);
        const label = key === 'legacy' ? 'Legacy simulation' : 'Strict default';
        console.log(label + ' --onlyAllow MIT passed ' + counts[0] + '/26 before, ' + counts[1] + '/26 after.');
        assert.deepEqual(counts, key === 'legacy' ? [25, 26] : [25, 0]);
    }
    assert.equal(changes.length, 26);
    console.log('License changes detected in ' + changes.length + '/26 updates.');
}

run().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
