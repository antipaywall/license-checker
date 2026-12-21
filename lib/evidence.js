'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const parse = require('spdx-expression-parse');

const MAX_BYTES = 1024 * 1024;
const MAX_FILES = 16;
const MITNC = 'LicenseRef-MITNC-1.0';
const digest = data => createHash('sha256').update(data).digest('hex');

// SHA-256 of the full normalized grant, conditions and disclaimer. Based on
// spdx/license-list-data/text and antipaywall/platform's licenseCheck.ts.
// Keep this separate from the raw file hash used for release comparisons.
const templates = new Map([
    ['fe2a9817987f862eaced948f0468c7f51d2fedfc48c5c505b246a49a3870e9a5', 'MIT'],
    ['4829cc8e654be69dd1edcebedbda21758a239c230e38f532d6bf4b0adc1a0427', 'ISC'],
    ['971850f7f84e5dc88bd6b52e0d0c1fbffdaec4eae2fd311b1511d42bf7855c51', 'BSD-2-Clause'],
    ['70435d703f5e4bdca9a1fa6b9291501b0dd850d2ad5457b491ce936217b1e063', 'BSD-3-Clause'],
    ['0ffddef9e48f8a09aed5caf2d44f7ba1c1be2d9b8e0a6f693b1635b2d5566645', 'Apache-2.0'],
    ['958e28cd3f37c23ec02881fe20cb82d4151668349e1c7beb2daea4ce2640dcf0', 'Apache-2.0'],
    ['e8ba82e63ba908724aaee6043943c5a2629b9ebf1af581ea0eea19a713123685', 'MPL-2.0'],
    ['2069c208cba553e43cd0b730df8a0c10bf1b1101b96f661e2f1307c73b9722e3', 'Unlicense'],
]);

function readFile(directory, name, limit = MAX_BYTES) {
    const file = path.join(directory, name);
    if (!fs.lstatSync(file).isFile()) {
        throw new Error('Expected a regular file');
    }
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
        const stat = fs.fstatSync(fd);
        if (!stat.isFile() || stat.size > limit) {
            throw new Error('Invalid file or size');
        }
        const bytes = Buffer.alloc(stat.size);
        if (fs.readSync(fd, bytes) !== stat.size || fs.fstatSync(fd).size !== stat.size) {
            throw new Error('File changed during scan');
        }
        return bytes;
    } finally {
        fs.closeSync(fd);
    }
}

function declaration(manifest) {
    const value = manifest.license ?? manifest.licenses;
    const labels = (Array.isArray(value) ? value : [value]).map(item => {
        const label = typeof item === 'string' ? item : item?.type ?? item?.name;
        return typeof label === 'string' ? label.trim() : '';
    });
    return labels.length && labels.every(Boolean) ? labels.join(' OR ') : null;
}

function validExpression(value) {
    if (!value || value.length > 512) {
        return false;
    }
    try {
        parse(value);
        return true;
    } catch {
        return false;
    }
}

function identify(text, name, issues) {
    const source = text.trim().replace(/\r\n?/g, '\n');
    const headers = source.match(/^SPDX-License-Identifier:[^\n]*/gmi) || [];
    const header = headers[0]?.split(':').slice(1).join(':').trim();
    if (headers.length > 1 || (headers.length && !validExpression(header))) {
        issues.push(name + ' contains multiple or invalid SPDX identifiers.');
        return null;
    }

    const body = headers.length ? source.replace(headers[0], '').trim() : source;
    if (!body && header) {
        return header;
    }
    if (!header && validExpression(body)) {
        return body;
    }
    // A restricted grant can start with the same sentence as MIT. Check for
    // exclusions before removing attribution lines or considering a heading.
    if (/\bMITNC-1\.0\b|MIT\s*\+\s*NO CLAUDE/i.test(source)) {
        if (header && header !== MITNC) {
            issues.push(name + ' mentions MITNC but has a different SPDX identifier.');
        }
        return MITNC;
    }
    if (header && /^LicenseRef-[a-z0-9.-]+$/i.test(header)) {
        return header;
    }
    if (/^Copyright [^\n]*\b(?:except|excluding|restricted|only for|unless|no ai|subject to)\b/im.test(source) ||
        /\b(?:excluded part(?:y|ies)|non[- ]commercial|no commercial use|not permitted|prohibited|forbidden|may not be used)\b/i.test(source)) {
        issues.push(name + ' contains possible restrictions. Review the full terms.');
        return null;
    }

    if (/\bdual[- ]licen[sc]ed\b/i.test(source)) {
        issues.push(name + ' describes multiple licensing options. Review the full terms.');
        return null;
    }
    const heading = body.match(/^\(?(?:The )?(MIT|ISC|BSD [23]-Clause) License(?: \(\1\))?\)?\n+/i);
    const normalized = body.slice(heading?.[0].length || 0)
        .replace(/^(?:Copyright [^\n]+\n+)+(?=Permission |Redistribution )/i, '')
        .replace(/['“”]/g, '"')
        .replace(/\s+/g, ' ').trim();
    let detected = templates.get(digest(normalized));
    if (!detected && /^Apache License Version 2\.0\b/i.test(normalized) &&
        normalized.includes('Grant of Copyright License') && normalized.includes('END OF TERMS AND CONDITIONS')) {
        detected = 'Apache-2.0';
    }
    if (!detected && /^Redistribution and use in source and binary forms/i.test(normalized) &&
        normalized.includes('Redistributions in binary form') && normalized.includes('THIS SOFTWARE IS PROVIDED')) {
        if (/advertising materials/i.test(normalized)) {
            detected = 'BSD-4-Clause';
        } else {
            detected = /Neither the name/i.test(normalized) ? 'BSD-3-Clause' : 'BSD-2-Clause';
        }
    }
    if (!detected && header && validExpression(body)) {
        detected = body;
    }
    if (!detected) {
        const looksMIT = header === 'MIT' || /\bMIT\b|Permission is hereby granted/i.test(source);
        issues.push(name + (looksMIT ? ' has modified or incomplete MIT terms.' : ' has unrecognized terms. Review the file.'));
        return null;
    }
    if ((header && header !== detected) ||
        (heading && heading[1].toUpperCase().replace(' ', '-') !== detected.toUpperCase())) {
        issues.push(name + ' has a heading or SPDX identifier that conflicts with the text.');
    }
    return detected;
}

exports.inspect = function(directory) {
    const issues = [];
    const result = { declared: null, detected: null, licenseHash: null, issues };
    let names;
    try {
        names = fs.readdirSync(directory);
        const manifest = JSON.parse(readFile(directory, 'package.json', 4 * MAX_BYTES).toString('utf8').replace(/^\uFEFF/, ''));
        result.declared = declaration(manifest);
    } catch {
        issues.push('Cannot read package.json safely. Check the file, permissions and 4 MiB size limit.');
        return result;
    }
    const { declared } = result;
    const pointer = declared?.match(/^SEE LICENSE IN (?:\.\/)?(.+)$/i);
    const files = names.filter(name =>
        /^(?:licen[cs]e|copying)(?:[._-][a-z0-9._+-]+)?$/i.test(name) &&
        !/\.(?:js|ts|mjs|cjs|py|sh|go|rs|map|json|lock|csv|yml|yaml)$/i.test(name));
    if (pointer) {
        const target = pointer[1];
        if (!/^[a-z0-9][a-z0-9._+-]*$/i.test(target) || !names.includes(target)) {
            issues.push('The license pointer does not name an available file at the package root.');
        } else if (!files.includes(target)) {
            files.push(target);
        }
    } else if (declared && declared !== 'UNLICENSED' && !validExpression(declared)) {
        issues.push('The license declaration is not a recognized SPDX expression.');
    }
    if (!files.length && !declared) {
        issues.push('No license declaration or root license file found.');
    }
    if (files.length > MAX_FILES) {
        issues.push('Too many potential license files to verify. Review the package manually.');
        return result;
    }
    const hashes = [];
    const labels = new Set();
    for (const name of files.sort()) {
        let bytes;
        try {
            bytes = readFile(directory, name);
        } catch {
            issues.push('Cannot inspect ' + name + '. Check for links, permissions or files larger than 1 MiB.');
            continue;
        }
        hashes.push([name, digest(bytes)]);
        labels.add(identify(bytes.toString('utf8'), name, issues));
    }
    if (files.length && files.length === hashes.length) {
        result.licenseHash = files.length === 1 ? hashes[0][1] : digest(JSON.stringify(hashes));
        if (labels.size === 1) {
            result.detected = labels.values().next().value;
        } else {
            issues.push('License files contain different terms. Review the files together.');
        }
    }
    if (result.detected && declared && !pointer && result.detected !== declared) {
        if (/ (?:AND|OR|WITH) /.test(declared)) {
            issues.push('Review the complete license expression against the shipped files.');
        } else {
            issues.push('package.json declares ' + declared + ' but the license file indicates ' + result.detected + '.');
        }
    }
    return result;
};
