'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Only read data from an installed tree. Never import a dependency or run npm in the target project.
function installed(start, options) {
    const root = fs.realpathSync(start);
    const modules = new Map();
    const missing = new Set();
    const direct = options.direct === 0 || options.direct === true;
    const fullTree = !direct && !options.production && !options.development;
    const queue = [root];
    const seen = new Set(queue);

    function inside(file) {
        const real = fs.realpathSync(file);
        const relative = path.relative(root, real);
        if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
            throw new Error('Linked dependency outside project: ' + path.relative(root, file));
        }
        return real;
    }

    function enqueue(folder) {
        const real = inside(folder);
        if (!seen.has(real)) {
            seen.add(real);
            queue.push(real);
        }
    }

    function resolve(folder, name) {
        if (!/^(?:@[^/\\]+\/)?[^/\\]+$/.test(name) || name.split('/').some(s => s === '.' || s === '..')) {
            throw new Error('Invalid dependency name: ' + JSON.stringify(name));
        }
        for (let current = folder; ; current = path.dirname(current)) {
            const child = path.join(current, 'node_modules', name);
            if (fs.existsSync(path.join(child, 'package.json'))) return child;
            if (current === root) return null;
        }
    }

    // Include hoisted, extraneous and workspace packages in an unfiltered inventory.
    function enumerate(dir, scoped = false) {
        if (!fs.existsSync(dir)) return;
        for (const entry of fs.readdirSync(inside(dir), { withFileTypes: true })) {
            if (entry.name.startsWith('.') || !(entry.isDirectory() || entry.isSymbolicLink())) continue;
            const child = path.join(dir, entry.name);
            if (!scoped && entry.name.startsWith('@')) enumerate(child, true);
            else if (fs.existsSync(path.join(child, 'package.json'))) enqueue(child);
        }
    }

    for (const folder of queue) {
        const filename = path.join(folder, 'package.json');
        const stat = fs.lstatSync(filename);
        if (!stat.isFile() || stat.size > 4 * 1024 * 1024) {
            throw new Error('Expected a regular package.json under 4 MiB in ' + folder);
        }
        const pkg = JSON.parse(fs.readFileSync(filename, 'utf8').replace(/^\uFEFF/, ''));
        const first = folder === root;
        if (typeof pkg.name === 'string' && pkg.name && typeof pkg.version === 'string' && pkg.version) {
            const key = pkg.name + '@' + pkg.version;
            if (!modules.has(key)) modules.set(key, []);
            modules.get(key).push({ ...pkg, path: folder, root: first });
        } else if (!first) {
            throw new Error('Missing dependency name or version in ' + filename);
        }

        if (direct && !first) continue;
        const devOnly = first && options.development;
        const required = {
            ...(!devOnly && pkg.dependencies),
            ...(first && !options.production && pkg.devDependencies)
        };
        const optional = devOnly ? {} : { ...pkg.peerDependencies, ...pkg.optionalDependencies };
        for (const name of Object.keys({ ...required, ...optional })) {
            const target = resolve(folder, name);
            if (target) enqueue(target);
            else if (Object.hasOwn(required, name) && !Object.hasOwn(pkg.optionalDependencies || {}, name)) {
                missing.add(name);
            }
        }
        if (fullTree) enumerate(path.join(folder, 'node_modules'));
    }
    if (missing.size && !options.legacy) {
        throw new Error('Missing installed dependencies: ' + [...missing].slice(0, 5).join(', ') +
            '. Install the project first or select --production for a production-only install.');
    }
    return modules;
}

module.exports = installed;
