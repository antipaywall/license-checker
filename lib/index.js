/*
Copyright (c) 2013, Yahoo! Inc. All rights reserved.
Code licensed under the BSD License:
http://yuilibrary.com/license/
*/

var UNKNOWN = 'UNKNOWN';
var UNLICENSED = 'UNLICENSED';
var fs = require('fs');
var path = require('path');
const installed = require('./installed');
const review = require('./review');
var chalk = require('chalk');
var treeify = require('treeify');
var license = require('./license');
var licenseFiles = require('./license-files');

var spdxSatisfies = require('spdx-satisfies');
const parseSPDX = require('spdx-expression-parse');

var describePackage = function(options) {
    var moduleInfo = { licenses: UNKNOWN },
        json = options.deps,
        data = options.data,
        key = json.name + '@' + json.version,
        unknown = options.unknown,
        readmeFile,
        licenseData, dirFiles, files = [], noticeFiles = [], licenseFile;

    if (json.private) {
        moduleInfo.private = true;
    }

    data[key] = moduleInfo;

    // Include property in output unless custom format has set property to false.
    var include = function(property) {
        return (options.customFormat === undefined || options.customFormat[property] !== false);
    };

    if (include("repository") && json.repository) {
        /*istanbul ignore else*/
        if (typeof json.repository === 'string') {
            moduleInfo.repository = json.repository.startsWith('http') ? json.repository : 'https://github.com/' + json.repository;
        } else if (typeof json.repository === 'object' && typeof json.repository.url === 'string') {
            moduleInfo.repository = json.repository.url.replace('git+ssh://git@', 'git://');
            moduleInfo.repository = moduleInfo.repository.replace('git+https://github.com', 'https://github.com');
            moduleInfo.repository = moduleInfo.repository.replace('git://github.com', 'https://github.com');
            moduleInfo.repository = moduleInfo.repository.replace('git@github.com:', 'https://github.com/');
            moduleInfo.repository = moduleInfo.repository.replace(/\.git$/, '');
        }
    }
    if (include("url") && json.url) {
        /*istanbul ignore next*/
        if (typeof json.url === 'object') {
            moduleInfo.url = json.url.web;
        }
    }
    if (typeof json.author === 'string') {
        const [, name, email, url] = /^([^<(]*)(?:<([^>]+)>)?\s*(?:\(([^)]+)\))?/.exec(json.author);
        if (include('publisher') && name) moduleInfo.publisher = name.trim();
        if (include('email') && email) moduleInfo.email = email;
        if (include('url') && url) moduleInfo.url = url;
    }
    if (json.author && typeof json.author === 'object') {
        /*istanbul ignore else - This should always be there*/
        if (include("publisher") && json.author.name) {
            moduleInfo.publisher = json.author.name;
        }
        if (include("email") && json.author.email) {
            moduleInfo.email = json.author.email;
        }
        if (include("url") && json.author.url) {
            moduleInfo.url = json.author.url;
        }
    }

    /*istanbul ignore next*/
    if (unknown) {
        moduleInfo.dependencyPath = json.path;
    }

    /*istanbul ignore next*/
    if (options.customFormat) {
        Object.keys(options.customFormat).forEach(function forEachCallback(item) {
            if (include(item) && json[item]) {
                //For now, we only support strings, not JSON objects
                if (typeof json[item] === 'string') {
                    moduleInfo[item] = json[item];
                }
            } else if (include(item)) {
                moduleInfo[item] = options.customFormat[item];
            }
        });
    }

    if (include("path") && json.path && typeof json.path === 'string') {
        moduleInfo.path = json.path;
    }

    licenseData = json.license || json.licenses || undefined;

    if (json.path && (!json.readme || json.readme.toLowerCase().indexOf('no readme data found') > -1)) {
        readmeFile = path.join(json.path, 'README.md');
        /*istanbul ignore if*/
        if (fs.existsSync(readmeFile) && fs.lstatSync(readmeFile).isFile() && fs.statSync(readmeFile).size <= 1024 * 1024) {
            json.readme = fs.readFileSync(readmeFile, 'utf8').toString();
        }
    }

    if (licenseData) {
        /*istanbul ignore else*/
        if (Array.isArray(licenseData) && licenseData.length > 0) {
            moduleInfo.licenses = licenseData.map(function(license){
                /*istanbul ignore else*/
                if (license && typeof license === 'object') {
                    /*istanbul ignore next*/
                    return license.type || license.name;
                } else if (typeof license === 'string') {
                    return license;
                }
            });
        } else if (typeof licenseData === 'object' && (licenseData.type || licenseData.name)) {
            moduleInfo.licenses = license(licenseData.type || licenseData.name);
        } else if (typeof licenseData === 'string') {
            moduleInfo.licenses = license(licenseData);
        }
    } else if (license(json.readme)) {
        moduleInfo.licenses = license(json.readme);
    }

    if (Array.isArray(moduleInfo.licenses)) {
        /*istanbul ignore else*/
        if (moduleInfo.licenses.length === 1) {
            moduleInfo.licenses = moduleInfo.licenses[0];
        }
    }

    /*istanbul ignore else*/
    if (json.path && fs.existsSync(json.path)) {
        dirFiles = fs.readdirSync(json.path);
        files = licenseFiles(dirFiles);

        noticeFiles = dirFiles.filter(function(filename) {
            filename = filename.toUpperCase();
            var name = path.basename(filename).replace(path.extname(filename), '');
            return name === 'NOTICE';
        });
    }

    files.forEach(function(filename, index) {
        licenseFile = path.join(json.path, filename);
        // Checking that the file is in fact a normal file and not a directory for example.
        /*istanbul ignore else*/
        if (fs.lstatSync(licenseFile).isFile() && fs.statSync(licenseFile).size <= 1024 * 1024) {
            var content;
            if (!moduleInfo.licenses || moduleInfo.licenses.indexOf(UNKNOWN) > -1 || moduleInfo.licenses.indexOf('Custom:') === 0) {
                //Only re-check the license if we didn't get it from elsewhere
                content = fs.readFileSync(licenseFile, { encoding: 'utf8' });
                moduleInfo.licenses = license(content);
            }

            if (index === 0) {
                // Treat the file with the highest precedence as licenseFile
                /*istanbul ignore else*/
                if (include("licenseFile")) {
                    moduleInfo.licenseFile = options.basePath ? path.relative(options.basePath, licenseFile) : licenseFile;
                }

                if (include("licenseText") && options.customFormat) {
                    if (!content) {
                        content = fs.readFileSync(licenseFile, { encoding: 'utf8' });
                    }
                    /*istanbul ignore else*/
                    if (options._args && !options._args.csv) {
                        moduleInfo.licenseText = content.trim();
                    } else {
                        moduleInfo.licenseText = content.replace(/"/g, '\'').replace(/\r?\n|\r/g, " ").trim();
                    }
                }

                if(include('copyright') && options.customFormat) {
                    if (!content) {
                        content = fs.readFileSync(licenseFile, { encoding: 'utf8' });
                    }

                    var linesWithCopyright = content
                        .replace(/\r\n/g, '\n')
                        .split('\n\n')
                        .filter(function selectCopyRightStatements(value) {
                            return value.startsWith('opyright', 1) &&         // include copyright statements
                                !value.startsWith('opyright notice', 1) &&    // exclude lines from from license text
                                !value.startsWith('opyright and related rights', 1);
                        })
                        .filter(function removeDuplicates(value, index, list) {
                            return index === 0 || value !== list[0];
                        });

                    if(linesWithCopyright.length > 0) {
                        moduleInfo.copyright = linesWithCopyright[0]
                            .replace(/\n/g, '. ')
                            .trim();
                    }
                
                    // Mark files with multiple copyright statements. This might be
                    // an indicator to take a closer look at the LICENSE file.
                    if(linesWithCopyright.length > 1) {
                        moduleInfo.copyright += '*';
                    }
                }
            }
        }
    });

    noticeFiles.forEach(function(filename) {
        var file = path.join(json.path, filename);
        /*istanbul ignore else*/
        if (fs.lstatSync(file).isFile()) {
            moduleInfo.noticeFile = options.basePath ? path.relative(options.basePath, file) : file;
        }
    });

};

function filterPackages(sorted, options) {
    const exclude = options.exclude && options.exclude.split(/(?<!\\),/).map(id => id.replace(/\\,/g, ',').trim()).filter(Boolean);
    const filtered = { ...sorted };
    if (exclude?.length) {
        const allowed = exclude.flatMap(entry => entry === 'BSD' ?
            ['0BSD', 'BSD-2-Clause', 'BSD-3-Clause', 'BSD-4-Clause'] : [entry]);
        const identifiers = allowed.filter(entry => {
            try { return !parseSPDX(entry).conjunction; } catch { return false; }
        });
        const matches = raw => {
            if (!raw || raw === UNKNOWN) return false;
            const label = raw.replace(/\*$/, '');
            if (allowed.includes(label) || exclude.includes(label)) return true;
            if (!identifiers.length || label.length > 512 || (label.match(/ OR /g) || []).length > 8) return false;
            try { return spdxSatisfies(label, identifiers); } catch { return false; }
        };
        for (const [key, info] of Object.entries(filtered)) {
            if ([].concat(info.licenses).some(matches)) delete filtered[key];
        }
    }

    const include = options.packages && new Set(options.packages.split(';'));
    const omit = options.excludePackages && new Set(options.excludePackages.split(';'));
    for (const [key, info] of Object.entries(filtered)) {
        if ((include && !include.has(key)) || omit?.has(key) || (options.excludePrivatePackages && info.private)) {
            delete filtered[key];
        }
    }
    return filtered;
}

function scan(input = {}) {
    const options = { start: process.cwd(), ...input };
    const policy = review.validateOptions(options);
    if (options.customPath) {
        options.customFormat = exports.parseJson(options.customPath);
        if (options.customFormat instanceof Error) throw options.customFormat;
    }
    const baseline = options.compare && review.readSnapshot(options.compare);
    const root = fs.realpathSync(options.start);
    const inventory = installed(root, options);
    const sorted = {};
    const evidence = new Map();
    for (const key of [...inventory.keys()].sort()) {
        const copies = inventory.get(key);
        const pkg = copies[0];
        describePackage({
            deps: pkg, data: sorted, unknown: options.unknown, customFormat: options.customFormat,
            basePath: options.relativeLicensePath && !options.files ? root : null, _args: options
        });
        const info = sorted[key];
        const record = options.legacy ? { issues: [] } : review.evidenceFor(copies);
        evidence.set(key, record);
        if (pkg.private) {
            info.licenses = UNLICENSED;
            if (!record.declared && !record.licenseHash) record.issues = [];
        } else if (record.declared === 'UFL-1.0') {
            info.licenses = record.detected === 'Ubuntu-font-1.0' ? record.detected : record.declared;
        } else if (record.detected && (!record.declared || /^SEE LICENSE IN /i.test(record.declared))) {
            info.licenses = record.detected + '*';
        } else if (record.licenseHash && !record.detected && record.issues.length &&
            (!record.declared || /^SEE LICENSE IN /i.test(record.declared))) {
            info.licenses = UNKNOWN;
        }
        if (!info.licenses) info.licenses = UNKNOWN;
        const guessed = [].concat(info.licenses).some(id => typeof id !== 'string' || id.endsWith('*'));
        if (options.unknown && guessed) info.licenses = UNKNOWN;
        if (options.onlyunknown && !guessed && info.licenses !== UNKNOWN) delete sorted[key];
    }
    if (!inventory.size) throw new Error('No packages found in this path.');
    const modules = filterPackages(sorted, options);
    const packages = [];
    const checking = !!(options.review || options.compare || options.snapshot || policy.flag);
    for (const [key, info] of Object.entries(modules)) {
        const { name, version } = inventory.get(key)[0];
        const record = evidence.get(key);
        const failure = review.enforce(policy, info.licenses, options.legacy);
        const label = [].concat(info.licenses).join(' OR ');
        if (failure) record.issues.push(failure);
        if ((options.review || options.compare || options.snapshot) && !record.issues.length &&
            policy.flag !== 'onlyAllow' && !info.private) {
            if (label.includes('LicenseRef-MITNC-1.0')) {
                record.issues.push('MITNC excludes Anthropic. Review the restriction before using this release.');
            } else if (label.includes('LicenseRef-')) {
                record.issues.push('Review the terms of this custom license.');
            } else if (label === UNKNOWN || label === UNLICENSED || label.includes('*')) {
                record.issues.push('The license is missing, inferred or marked unlicensed. Check the release.');
            }
        }
        if (record.issues.length) info.licenseIssues = record.issues;
        packages.push({ name, version, license: label, ...record });
        if (options.color && [UNKNOWN, UNLICENSED].includes(info.licenses)) info.licenses = chalk.bold.red(info.licenses);
    }
    if (checking && !packages.length) throw new Error('No packages matched the selected filters.');
    const changes = baseline ? review.compare(baseline, packages) : [];
    const report = { schemaVersion: 1, packages, changes };
    const failed = checking && (changes.length > 0 || packages.some(pkg => pkg.issues.length));
    return { modules, report, failed };
}

exports.scan = scan;
exports.init = function(options, callback) {
    // Never terminate a program embedding the library. Keep its callback and module map.
    let result;
    try {
        result = scan(options);
    } catch (error) {
        return process.nextTick(callback, error, {});
    }
    const error = result.failed ? Object.assign(new Error(review.format(result.report)), { code: 'ELICENSE' }) : null;
    process.nextTick(callback, error, result.modules);
};

exports.print = function(sorted) {
    console.log(exports.asTree(sorted));
};

exports.asTree = function(sorted) {
    return treeify.asTree(sorted, true);
};

exports.asSummary = function(sorted) {
    var licenseCountObj = {};
    var licenceCountArray = [];
    var sortedLicenseCountObj = {};

    Object.keys(sorted).forEach(function(key) {
        /*istanbul ignore else*/
        if (sorted[key].licenses) {
            licenseCountObj[sorted[key].licenses] = licenseCountObj[sorted[key].licenses] || 0;
            licenseCountObj[sorted[key].licenses]++;
        }
    });

    Object.keys(licenseCountObj).forEach(function(license) {
        licenceCountArray.push({ license: license, count: licenseCountObj[license] });
    });

    /*istanbul ignore next*/
    licenceCountArray.sort(function(a, b) {
        return b['count'] - a['count'];
    });

    licenceCountArray.forEach(function(licenseObj) {
        sortedLicenseCountObj[licenseObj.license] = licenseObj.count;
    });

    return treeify.asTree(sortedLicenseCountObj, true);
};

exports.asCSV = function(sorted, customFormat, csvComponentPrefix) {
    var text = [], textArr = [], lineArr = [];
    var prefixName = '"component"';
    var prefix = csvComponentPrefix;

    if (customFormat && Object.keys(customFormat).length > 0) {
        textArr = [];
        if (csvComponentPrefix) { textArr.push(prefixName); }
        textArr.push('"module name"');
        Object.keys(customFormat).forEach(function forEachCallback(item) {
            textArr.push('"' + item + '"');
        });
        text.push(textArr.join(','));
    } else {
        textArr = [];
        /*istanbul ignore next*/
        if (csvComponentPrefix) { textArr.push(prefixName); }
        ['"module name"','"license"','"repository"'].forEach(function(item) {
            textArr.push(item);
        });
        text.push(textArr.join(','));
    }

    Object.keys(sorted).forEach(function(key) {
        var module = sorted[key],
            line = '';
        lineArr = [];

        //Grab the custom keys from the custom format
        if (customFormat && Object.keys(customFormat).length > 0) {
            if (csvComponentPrefix) {
                lineArr.push('"'+prefix+'"');
            }
            lineArr.push('"' + key + '"');
            Object.keys(customFormat).forEach(function forEachCallback(item) {
                lineArr.push('"' + module[item] + '"');
            });
            line = lineArr.join(',');
        } else {
            /*istanbul ignore next*/
            if (csvComponentPrefix) {
                lineArr.push('"'+prefix+'"');
            }
            lineArr.push([
                '"' + key + '"',
                '"' + (module.licenses || '') + '"',
                '"' + (module.repository || '') + '"'
            ]);
            line = lineArr.join(',');
        }
        text.push(line);
    });

    return text.join('\n');
};

/**
* Exports data as markdown (*.md) file which has it's own syntax.
* @method
* @param  {JSON} sorted       The sorted JSON data from all packages.
* @param  {JSON} customFormat The custom format with information about the needed keys.
* @return {String}            The returning plain text.
*/
exports.asMarkDown = function(sorted, customFormat) {

    var text = [];
    if (customFormat && Object.keys(customFormat).length > 0) {
        Object.keys(sorted).forEach(function sortedCallback(sortedItem) {
            text.push(' - **[' + sortedItem + '](' + sorted[sortedItem].repository + ')**');
            Object.keys(customFormat).forEach(function customCallback(customItem) {
                text.push('    - ' +  customItem + ': ' + sorted[sortedItem][customItem]);
            });
        });
        text = text.join('\n');
    } else {
        Object.keys(sorted).forEach(function(key) {
            var module = sorted[key];
            text.push('[' + key + '](' + module.repository + ') - ' + module.licenses);
        });
        text = text.join('\n');
    }

    return text;
};

exports.parseJson = function(jsonPath) {
    if (typeof jsonPath !== 'string') {
        return new Error('did not specify a path');
    }

    var jsonFileContents = '',
        result = { };

    try {
        jsonFileContents = fs.readFileSync(jsonPath, { encoding: 'utf8' });
        result = JSON.parse(jsonFileContents);
    } catch (err) {
        result = err;
    }
    return result;
};

exports.asFiles = function(json, outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    Object.keys(json).forEach(function(moduleName) {
        var licenseFile = json[moduleName].licenseFile,
            fileContents, outFileName, outPath, baseDir;

        if (licenseFile && fs.existsSync(licenseFile)) {
            fileContents = fs.readFileSync(licenseFile);
            outFileName = moduleName + "-LICENSE.txt";
            if (moduleName.split(/[\\/]/).some(part => !part || part === '..' || part === '.')) {
                throw new Error('Invalid package name for license export.');
            }
            outPath = path.join(outDir, outFileName);
            baseDir = path.dirname(outPath);
            fs.mkdirSync(baseDir, { recursive: true });
            fs.writeFileSync(outPath, fileContents, "utf8");
        } else {
            console.warn("no license file found for: " + moduleName);
        }
    });
};
