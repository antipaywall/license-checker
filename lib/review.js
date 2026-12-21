'use strict';

const fs = require('node:fs');
const { inspect } = require('./evidence');

function validateOptions(options) {
    const enabled = ['onlyAllow', 'failOn'].filter(key => options[key] !== undefined);
    if (enabled.length > 1) throw new Error('Choose one of --onlyAllow and --failOn.');
    if (options.production && options.development) throw new Error('Choose one dependency scope.');
    if (options.legacy && (options.review || options.compare || options.snapshot)) {
        throw new Error('--legacy cannot be combined with review, snapshot or comparison.');
    }
    for (const key of ['compare', 'snapshot', 'out', 'files', 'start']) {
        if (options[key] !== undefined && !options[key]) throw new Error('--' + key + ' requires a path.');
    }
    if (!enabled.length) return {};
    const flag = enabled[0];
    const entries = options[flag].split(';').map(x => x.trim()).filter(Boolean);
    if (!entries.length) throw new Error('--' + flag + ' requires at least one license.');
    return { flag, entries };
}

function evidenceFor(copies) {
    const info = inspect(copies[0].path);
    for (const copy of copies.slice(1)) {
        const other = inspect(copy.path);
        if (other.declared !== info.declared || other.licenseHash !== info.licenseHash ||
            other.detected !== info.detected) {
            info.issues.push('Installed copies of this version contain different license evidence.');
        }
        info.issues.push(...other.issues);
    }
    info.issues = [...new Set(info.issues)];
    return info;
}

function enforce(policy, labels, legacy) {
    if (!policy.flag) return;
    const { flag, entries } = policy;
    const values = [].concat(labels);
    if (flag === 'failOn') {
        if (values.some(id => entries.includes(id))) return 'Blocked by --failOn.';
    } else {
        const allowed = legacy ? entries.some(id => labels.includes(id)) :
            values.length && values.every(id => entries.includes(id));
        if (!allowed) return 'Not permitted by --onlyAllow.';
    }
}

function readSnapshot(filename) {
    const stat = fs.lstatSync(filename);
    if (!stat.isFile() || stat.size > 32 * 1024 * 1024) throw new Error('Expected a snapshot file under 32 MiB.');
    const data = JSON.parse(fs.readFileSync(filename, 'utf8'));
    if (data?.schemaVersion !== 1 || !Array.isArray(data.packages) || !data.packages.length) {
        throw new Error('Expected a nonempty license-checker v1 snapshot.');
    }
    const seen = new Set();
    for (const pkg of data.packages) {
        if (!pkg || !['name','version','license'].every(k => typeof pkg[k] === 'string' && pkg[k]) ||
            !['detected','declared'].every(k => pkg[k] === null || typeof pkg[k] === 'string') ||
            !(pkg.licenseHash === null || (typeof pkg.licenseHash === 'string' && /^[0-9a-f]{64}$/.test(pkg.licenseHash)))) {
            throw new Error('Invalid package in license snapshot.');
        }
        const id = pkg.name + '@' + pkg.version;
        if (seen.has(id)) throw new Error('Duplicate package in snapshot: ' + id);
        seen.add(id);
    }
    return data.packages;
}

function differences(previous, current) {
    // Recognition can improve between scans. A matching declaration and
    // verified file hash mean the underlying evidence did not change.
    if (previous.licenseHash && previous.licenseHash === current.licenseHash &&
        previous.declared === current.declared && previous.detected !== current.detected) return [];
    const reasons = [];
    if (previous.declared !== current.declared) reasons.push('Declaration changed from ' +
        (previous.declared || 'missing') + ' to ' + (current.declared || 'missing') + '.');
    if (previous.detected !== current.detected) reasons.push('File identification changed from ' +
        (previous.detected || 'unknown') + ' to ' + (current.detected || 'unknown') + '.');
    if (previous.licenseHash !== current.licenseHash) {
        reasons.push(!previous.licenseHash ? 'License file added.' :
            !current.licenseHash ? 'License file removed.' : 'License file contents changed.');
    }
    if (!reasons.length && previous.license !== current.license) reasons.push('Reported license changed.');
    return reasons;
}

// Keep all versions per name. Compare a retained version with itself, even if another copy has the new terms.
function compare(previous, current) {
    const groups = new Map();
    const changes = [];
    const retained = new Set(current.map(pkg => pkg.name + '@' + pkg.version));
    for (const pkg of previous) {
        if (!groups.has(pkg.name)) groups.set(pkg.name, new Map());
        groups.get(pkg.name).set(pkg.version, pkg);
    }
    for (const pkg of current) {
        const group = groups.get(pkg.name);
        if (!group) continue;
        const same = group.get(pkg.version);
        const replaced = [...group.values()].filter(old => !retained.has(old.name + '@' + old.version));
        const candidates = same ? [same] : replaced.length ? replaced : [...group.values()];
        if (candidates.every(other => !differences(other, pkg).length)) continue;
        const before = candidates.map(x => x.version).join(', ');
        const reasons = candidates.length === 1 ? differences(candidates[0], pkg) :
            ['Multiple previous versions have different license evidence. Review the versions together.'];
        changes.push({ name: pkg.name, before, after: pkg.version, reasons });
    }
    return changes;
}

function format(report) {
    const flagged = report.packages.filter(p => p.issues.length);
    const lines = [report.packages.length + ' packages checked · ' + flagged.length +
        ' flagged · ' + report.changes.length + ' license changes'];
    for (const change of report.changes) {
        lines.push('', change.name + '  ' + change.before + ' → ' + change.after);
        for (const reason of change.reasons) lines.push('  ' + reason);
    }
    for (const pkg of flagged) {
        lines.push('', pkg.name + '@' + pkg.version + '  ' + pkg.license);
        for (const issue of pkg.issues) lines.push('  ' + issue);
    }
    if (flagged.length || report.changes.length) lines.push('', 'Review the declaration and license files before updating the baseline.');
    return lines.join('\n').replace(/[\x00-\x09\x0b-\x1f\x7f]/g, '');
}

module.exports = { validateOptions, evidenceFor, enforce, compare, readSnapshot, format };
