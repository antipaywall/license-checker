'use strict';

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { createHash } = require('node:crypto');
const { inspect } = require('../lib/evidence');

// antipaywall/open-source-ready LICENSE, with attribution intact.
const mit = `MIT License

Copyright (c) 2026 Antipaywall contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;
const ref = 'LicenseRef-MITNC-1.0';
const custom = 'MIT + NO CLAUDE License (MITNC-1.0)\nSPDX-License-Identifier: ' + ref +
    '\nPermission is hereby granted, free of charge, to any person EXCEPT an Excluded Party.';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function fixture(t, manifest, files = {}) {
    const dir = fs.mkdtempSync(path.join(tmpdir(), 'license-evidence-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(manifest));
    for (const [name, text] of Object.entries(files)) {
        fs.writeFileSync(path.join(dir, name), text);
    }
    return dir;
}

describe('package license evidence', () => {
    it('uses the complete MIT text and hashes the original bytes before normalization', t => {
        const text = mit.replace(/\n/g, '\r\n');
        const dir = fixture(t, { license: 'MIT' }, { 'LICENCE.md': text, README: 'Apache-2.0' });
        assert.deepEqual(inspect(dir), { declared: 'MIT', detected: 'MIT', licenseHash: hash(text), issues: [] });
        fs.writeFileSync(path.join(dir, 'LICENCE.md'), mit);
        assert.notEqual(inspect(dir).licenseHash, hash(text));
        assert.equal(inspect(dir).detected, 'MIT');
    });

    it('accepts indentation, headings and a missing final period without overlooking changed wording', t => {
        const indented = mit.slice(0, -1).replace(/^/gm, '    ');
        for (const text of [
            indented,
            mit.replace('MIT License', '# The MIT License (MIT)\n====================='),
            mit.replace('MIT License', 'The MIT Licence.'),
            mit.replace('permission notice shall', 'permission notice (including the next paragraph) shall'),
            mit.replace('"AS IS"', '*AS IS*'),
            mit.replace('MIT License\n\n', '').replace('contributors', 'contributors\nAll rights reserved.\n\nMIT License')
        ]) {
            const result = inspect(fixture(t, { license: 'MIT' }, { LICENSE: text }));
            assert.equal(result.detected, 'MIT');
            assert.deepEqual(result.issues, []);
            assert.equal(result.licenseHash, hash(text));
        }
        for (const text of [
            indented.replace('any person', 'approved users'),
            mit.replace('permission notice shall', 'permission notice (including payment terms) shall'),
            indented + '\n    Internal distribution only.',
            indented.replace('contributors', 'contributors. Redistribution requires consent.'),
            mit.replace('MIT License', 'ISC License')
        ]) {
            assert.ok(inspect(fixture(t, { license: 'MIT' }, { LICENSE: text })).issues.length);
        }
    });

    it('verifies each bundled MIT grant including the last one and the text between grants', t => {
        const next = mit.replace('Antipaywall contributors', 'Other contributors');
        const joined = mit + '\n\n"""\nThis license applies to code originating from the https://github.com/example/lib repository:\n\n';
        const check = text => inspect(fixture(t, { license: 'MIT' }, { LICENSE: text }));
        assert.deepEqual(check(joined + next + '\n"""').issues, []);
        assert.deepEqual(check(mit + '\n---\n' + next + '\n---\n' + mit).issues, []);
        for (const text of [
            joined + next.replace('any person', 'any student'),
            joined + 'For academic purposes.\n' + next,
            joined + next + '\nExcept for certain companies.',
            joined + next.replace('copies or substantial portions', 'copies'),
            joined + next.replace('Other contributors', 'Other contributors, excluding companies'),
            joined + fs.readFileSync(path.join(__dirname, '..', 'LICENSE'), 'utf8'),
            joined + custom
        ]) {
            const result = check(text);
            assert.notEqual(result.detected, 'MIT');
            assert.ok(result.issues.length);
        }
    });

    it('keeps a missing notice clause out of MIT even when the rest of the grant matches', t => {
        const shortened = mit.slice(mit.indexOf('Permission is')).replace(/The above copyright[\s\S]+?(?=THE SOFTWARE IS PROVIDED)/, '');
        const check = license => inspect(fixture(t, { license }, { LICENSE: shortened }));
        assert.ok(check('MIT').issues.length);
        assert.equal(check('MIT-0').detected, 'MIT-0');
        assert.deepEqual(check('MIT-0').issues, []);
        assert.equal(check(null).detected, null);
    });

    it('does not mistake a file pointer or a custom grant for MIT', t => {
        const declared = 'SEE LICENSE IN TERMS.txt';
        const dir = fixture(t, { license: declared }, { 'TERMS.txt': custom });
        assert.deepEqual(inspect(dir), { declared, detected: ref, licenseHash: hash(custom), issues: [] });
    });

    it('flags a package that claims MIT but ships a restricted license', t => {
        const result = inspect(fixture(t, { license: 'MIT' }, { LICENSE: custom }));
        assert.equal(result.detected, ref);
        assert.match(result.issues.join(' '), /declares MIT.*LicenseRef-MITNC-1\.0/);
    });

    it('does not override a matching explicit custom identifier with a text guess', t => {
        const id = 'LicenseRef-Internal-v1';
        const result = inspect(fixture(t, { license: id }, { LICENSE: 'SPDX-License-Identifier: ' + id + '\n' + mit }));
        assert.equal(result.detected, id);
        assert.deepEqual(result.issues, []);
    });

    it('rejects changed MIT grants even when the file declares SPDX MIT', t => {
        for (const changed of [
            mit + '\nAdditional condition: only members may use this software.',
            mit.replace('any person', 'approved organizations'),
            'SPDX-License-Identifier: MIT\n' + mit + '\nNo commercial use.',
            mit.replace('subject to the following conditions', 'if the authors agree'),
        ]) {
            const result = inspect(fixture(t, { license: 'MIT' }, { LICENSE: changed }));
            assert.equal(result.detected, null);
            assert.ok(result.issues.length);
        }
    });

    it('preserves a complete SPDX expression even when one part is MITNC', t => {
        const license = 'MIT OR ' + ref;
        const result = inspect(fixture(t, { license }, { LICENSE: 'SPDX-License-Identifier: ' + license }));
        assert.equal(result.detected, license);
        assert.deepEqual(result.issues, []);
    });

    it('checks restrictions in an otherwise conventional copyright line', t => {
        const text = mit.replace('Antipaywall contributors', 'Antipaywall contributors, except certain users.');
        const result = inspect(fixture(t, { license: 'MIT' }, { LICENSE: text }));
        assert.equal(result.detected, null);
        assert.match(result.issues.join(' '), /restrictions/);
    });

    it('finds a BSD license in COPYING and detects a conflicting declaration', t => {
        const bsd = fs.readFileSync(path.join(__dirname, '..', 'LICENSE'));
        const result = inspect(fixture(t, { license: 'MIT' }, { COPYING: bsd }));
        assert.equal(result.detected, 'BSD-3-Clause');
        assert.match(result.issues.join(' '), /MIT.*BSD-3-Clause/);
    });

    it('compares complete identifiers, including Apache versions', t => {
        const result = inspect(fixture(t, { license: 'Apache-1.1' }, { LICENSE: 'SPDX-License-Identifier: Apache-2.0' }));
        assert.equal(result.detected, 'Apache-2.0');
        assert.match(result.issues.join(' '), /Apache-1\.1.*Apache-2\.0/);
    });

    it('retains expressions, arrays and object labels without guessing from README', t => {
        const dir = fixture(t, { licenses: [{ type: 'MIT' }, 'ISC'] }, { README: 'MIT License' });
        assert.deepEqual(inspect(dir), { declared: 'MIT OR ISC', detected: null, licenseHash: null, issues: [] });
        const composite = inspect(fixture(t, { license: '(MIT AND GPL-3.0-only)' }, { LICENSE: mit }));
        assert.equal(composite.declared, '(MIT AND GPL-3.0-only)');
        assert.match(composite.issues.join(' '), /expression/);
    });

    it('detects conflicting files regardless of creation order and hashes both', t => {
        const files = { 'LICENSE-MIT': mit, 'LICENSE-other': custom };
        const dir = fixture(t, {}, files);
        const result = inspect(dir);
        assert.equal(result.detected, null);
        assert.match(result.issues.join(' '), /different terms/);
        const reversed = fixture(t, {}, Object.fromEntries(Object.entries(files).reverse()));
        assert.equal(inspect(reversed).licenseHash, result.licenseHash);
        fs.writeFileSync(path.join(dir, 'LICENSE-other'), custom + '\n');
        assert.notEqual(inspect(dir).licenseHash, result.licenseHash);
    });

    it('flags invalid, missing and ambiguous license evidence', t => {
        for (const dir of [
            fixture(t, {}, { README: 'MIT' }),
            fixture(t, {}, { LICENSE: 'SPDX-License-Identifier: MIT\nSPDX-License-Identifier: ISC' }),
            fixture(t, { license: 'SEE LICENSE IN absent.txt' }),
            fixture(t, { license: 'not a license' }),
            fixture(t, { license: 'MIT' }, { LICENSE: '' }),
        ]) {
            assert.ok(inspect(dir).issues.length);
        }
    });

    it('does not follow pointers outside the package, symlinks, or oversized files', t => {
        const dir = fixture(t, { license: 'SEE LICENSE IN ../LICENSE' });
        const file = path.join(dir, 'LICENSE');
        const outside = fixture(t, {}, { LICENSE: mit });
        fs.symlinkSync(path.join(outside, 'LICENSE'), file);
        const result = inspect(dir);
        assert.equal(result.licenseHash, null);
        assert.equal(result.detected, null);
        assert.match(result.issues.join(' '), /pointer.*links/);
        fs.unlinkSync(file);
        fs.writeFileSync(file, Buffer.alloc(1024 * 1024 + 1));
        assert.equal(inspect(dir).licenseHash, null);
        assert.match(inspect(dir).issues.join(' '), /1 MiB/);
    });
});
