'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const parse = require('spdx-expression-parse');
const { matchGrant } = require('./grants');

const MAX_BYTES = 1024 * 1024;
const MAX_FILES = 16;
const MITNC = 'LicenseRef-MITNC-1.0';
const digest = data => createHash('sha256').update(data).digest('hex');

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

function identify(text, name, issues, declared) {
    const source = text.trim().replace(/\r\n?/g, '\n');
    const headers = source.match(/^SPDX-License-Identifier:[^\n]*/gmi) || [];
    const header = headers[0]?.split(':').slice(1).join(':').trim();
    if (headers.length > 1 || (headers.length && !validExpression(header))) {
        issues.push(name + ' contains multiple or invalid SPDX identifiers.');
        return null;
    }

    const body = headers.length ? source.replace(headers[0], '').trim() : source;
    if (declared === 'UFL-1.0' && (!body || validExpression(body))) {
        return null;
    }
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
    // Known grants can contain e.g. a BSD non-endorsement clause. Only a
    // complete match takes precedence over the keyword-based review hints.
    const detected = matchGrant(body, declared) || (header && validExpression(body) ? body : null);
    if (detected) {
        if (header && header !== detected) {
            issues.push(name + ' has an SPDX identifier that conflicts with the text.');
        }
        return detected;
    }
    if (/\blicenses of (?:bundled dependencies|externally maintained libraries)\b|\badditional notices\b|their respective .?LICENSE\b/i.test(source) ||
        (/Permission is hereby granted/i.test(source) && /Redistribution and use in source and binary forms|Apache licen[cs]e for/i.test(source))) {
        issues.push(name + ' includes or references other license notices. Review them together.');
        return null;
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
    const looksMIT = header === 'MIT' || /^\(?(?:The )?MIT Licen[cs]e\b/im.test(source);
    issues.push(name + (looksMIT ? ' could not be verified as MIT. Review the file.' : ' has unrecognized terms. Review the file.'));
    return null;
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
    }
    const ubuntuAlias = declared === 'UFL-1.0';
    if (declared && !pointer && declared !== 'UNLICENSED' && !ubuntuAlias && !validExpression(declared)) {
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
        labels.add(identify(bytes.toString('utf8'), name, issues, declared));
    }
    if (files.length && files.length === hashes.length) {
        result.licenseHash = files.length === 1 ? hashes[0][1] : digest(JSON.stringify(hashes));
        if (labels.size === 1) {
            result.detected = labels.values().next().value;
        } else {
            issues.push('License files contain different terms. Review the files together.');
        }
    }
    // Some Ubuntu font packages use this historical, non-SPDX label.
    // Require the complete license, never infer an alias from the label alone.
    if (ubuntuAlias) {
        if (result.detected !== 'Ubuntu-font-1.0') {
            issues.push('UFL-1.0 requires a matching Ubuntu font license file.');
        }
        return result;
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
