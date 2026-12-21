'use strict';

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { inspect } = require('../lib/evidence');

// SPDX fixtures from https://github.com/spdx/license-list-data/tree/v3.29.0/text.
// The non-endorsement variant is package/LICENSE from fast-uri@3.1.9 on npm.
// Each text retains its notices. Only trailing whitespace has been trimmed.
const grant = id => fs.readFileSync(path.join(__dirname, 'fixtures/grants', id + '.txt'), 'utf8');

function check(t, license, text) {
    const dir = fs.mkdtempSync(path.join(tmpdir(), 'license-grant-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ license }));
    if (text !== undefined) fs.writeFileSync(path.join(dir, 'LICENSE'), text);
    return inspect(dir);
}

// Mirror the FAQ wrapper, heading and punctuation used in Fontsource OFL files.
function wrappedOFL() {
    const rule = '-'.repeat(59);
    const body = grant('OFL-1.1').replaceAll('—', '--').replace(
        'SIL OPEN FONT LICENSE\n\nVersion 1.1 - 26 February 2007',
        rule + '\nSIL OPEN FONT LICENSE Version 1.1 - 26 February 2007\n' + rule
    );
    return [
        'Copyright 2026 The Example Font Authors',
        '',
        'This Font Software is licensed under the SIL Open Font License, Version 1.1.',
        'This license is copied below, and is also available with a FAQ at:',
        'http://scripts.sil.org/OFL',
        '', '', body
    ].join('\n');
}

describe('complete license grants', () => {
    for (const id of ['0BSD', 'BSD-3-Clause', 'BlueOak-1.0.0', 'MIT-0', 'OFL-1.1', 'Ubuntu-font-1.0']) {
        it('recognizes the full ' + id + ' text', t => {
            const result = check(t, id, grant(id));
            assert.equal(result.detected, id);
            assert.deepEqual(result.issues, []);
        });
    }

    it('checks the entire Apache document even with a filled-in copyright field', t => {
        const text = grant('Apache-2.0').replace('[yyyy] [name of copyright owner]', '2026 Example, Inc.');
        assert.notEqual(text, grant('Apache-2.0'));
        assert.deepEqual(check(t, 'Apache-2.0', text).issues, []);
        for (const edited of [
            text.replace('Example, Inc.', 'Example, Inc. For research only'),
            text.replace('royalty-free', 'royalty-bearing'),
            text + '\nOnly for educational use.',
            'Apache License Version 2.0\nGrant of Copyright License\nEND OF TERMS AND CONDITIONS'
        ]) {
            assert.notEqual(edited, text);
            assert.ok(check(t, 'Apache-2.0', edited).issues.length);
        }
    });

    it('accepts the common ISC headings without relaxing the text check', t => {
        for (const heading of ['The ISC License', 'ISC License (ISC)']) {
            const text = grant('ISC').replace('ISC License', heading);
            assert.deepEqual(check(t, 'ISC', text).issues, []);
            assert.ok(check(t, 'ISC', text.replace('any purpose', 'academic purposes')).issues.length);
        }
    });

    it('recognizes the OFL grant inside the Fontsource FAQ wrapper', t => {
        const result = check(t, 'OFL-1.1', wrappedOFL());
        assert.equal(result.detected, 'OFL-1.1');
        assert.deepEqual(result.issues, []);
    });

    it('accepts the Ubuntu font alias only with matching evidence', t => {
        const result = check(t, 'UFL-1.0', grant('Ubuntu-font-1.0'));
        assert.equal(result.declared, 'UFL-1.0');
        assert.equal(result.detected, 'Ubuntu-font-1.0');
        assert.deepEqual(result.issues, []);
        assert.ok(check(t, 'UFL-1.0', grant('OFL-1.1')).issues.length);
        assert.ok(check(t, 'UFL-1.0').issues.length);
        assert.ok(check(t, 'UFL-1.0', 'Ubuntu-font-1.0').issues.length);
        assert.ok(check(t, 'UFL-1.0', 'SPDX-License-Identifier: Ubuntu-font-1.0').issues.length);
    });

    it('distinguishes MIT-0 from a declaration of MIT', t => {
        const result = check(t, 'MIT', grant('MIT-0'));
        assert.equal(result.detected, 'MIT-0');
        assert.ok(result.issues.length);
    });

    it('recognizes the BSD clause about using contributor names to endorse products', t => {
        const result = check(t, 'BSD-3-Clause', grant('fast-uri-3.1.9'));
        assert.equal(result.detected, 'BSD-3-Clause');
        assert.deepEqual(result.issues, []);
    });

    it('flags changes even when the BSD grant and disclaimer remain intact', t => {
        const bsd = grant('BSD-3-Clause');
        for (const modified of [
            bsd.replace('THIS SOFTWARE IS PROVIDED', '4. Users must pay a royalty.\n\nTHIS SOFTWARE IS PROVIDED'),
            bsd.replace('must retain', 'must obtain permission to retain'),
            bsd + '\nEach copy requires a paid subscription.'
        ]) {
            assert.notEqual(modified, bsd);
            assert.ok(check(t, 'BSD-3-Clause', modified).issues.length);
        }
    });

    it('checks the font conditions as well as the heading and familiar permission sentence', t => {
        const ofl = wrappedOFL();
        const ubuntu = grant('Ubuntu-font-1.0');
        const changedOFL = ofl.replace('sold by itself', 'sold in any form');
        const changedUbuntu = ubuntu.replace('must retain its name', 'must change its name');
        assert.notEqual(changedOFL, ofl);
        assert.notEqual(changedUbuntu, ubuntu);
        assert.ok(check(t, 'OFL-1.1', changedOFL).issues.length);
        assert.ok(check(t, 'UFL-1.0', changedUbuntu).issues.length);
    });
});
