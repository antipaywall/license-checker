'use strict';

// Keep the action and its locked tools separate from the application under review.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const env = process.env;

function under(root, input) {
    const resolved = fs.realpathSync(path.resolve(root, input));
    const relative = path.relative(root, resolved);
    if (relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative)) {
        throw new Error('Project and baseline must be inside the checkout.');
    }
    return resolved;
}

function run() {
    const project = under(fs.realpathSync(env.GITHUB_WORKSPACE), env.AP_PROJECT || '.');
    const temp = fs.mkdtempSync(path.join(env.RUNNER_TEMP, 'antipaywall-'));
    const report = path.join(temp, 'report.json');
    const args = ['--review', '--json', '--out', report, '--start', project];
    if (env.AP_BASELINE) args.push('--compare', under(project, env.AP_BASELINE));
    if (env.AP_ONLY_ALLOW) args.push('--onlyAllow', env.AP_ONLY_ALLOW);
    if (env.AP_PRODUCTION === 'true') args.push('--production');
    if (env.AP_EXCLUDE_PRIVATE === 'true') args.push('--excludePrivatePackages');

    const tools = path.join(temp, 'tools');
    fs.mkdirSync(tools);
    try {
        for (const entry of ['package.json', 'package-lock.json', 'lib', 'bin']) {
            fs.cpSync(path.join(__dirname, '..', entry), path.join(tools, entry), { recursive: true });
        }
        execFileSync('npm', ['ci', '--ignore-scripts', '--omit=dev', '--no-fund', '--no-audit'], {
            cwd: tools, stdio: 'inherit'
        });
        const check = spawnSync(process.execPath, [path.join(tools, 'bin/license-checker'), ...args],
            { cwd: tools, encoding: 'utf8' });
        if (check.error) throw check.error;
        if (![0, 1].includes(check.status) || !fs.existsSync(report)) {
            throw new Error(check.stderr || 'Scanner failed to produce a report.');
        }
        const { packages, changes } = JSON.parse(fs.readFileSync(report, 'utf8'));
        const flagged = packages.filter(pkg => pkg.issues.length);
        const summary = packages.length + ' packages checked, ' + flagged.length +
            ' flagged, ' + changes.length + ' license changes.';
        fs.appendFileSync(env.GITHUB_OUTPUT,
            'report=' + report + '\nfindings=' + flagged.length + '\nchanges=' + changes.length + '\n');
        fs.appendFileSync(env.GITHUB_STEP_SUMMARY, '### Dependency licenses\n\n' + summary + '\n');
        console.log(summary);
        for (const item of [...flagged, ...changes].slice(0, 40)) {
            const label = item.version ? item.name + '@' + item.version :
                item.name + ' ' + item.before + ' -> ' + item.after;
            const message = [label, ...(item.issues || item.reasons)].join(' | ');
            console.log('Review ' + message.replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 500));
        }
        process.exitCode = check.status;
    } finally {
        fs.rmSync(tools, { recursive: true, force: true });
    }
}

try {
    run();
} catch (error) {
    console.error('License check failed: ' + String(error.message).replace(/[\x00-\x1f\x7f]/g, ' '));
    process.exitCode = 2;
}
