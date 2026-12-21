const { describe, it } = require('node:test');
var assert = require('assert'),
    path = require('path'),
    spawn = require('child_process').spawnSync;

describe('bin/license-checker', function() {

    it('should restrict the output to the provided packages', function() {
        var restrictedPackages = [
            'chalk@4.1.2',
            //'spdx-satisfies@6.0.1',
            'nopt@9.0.0',
        ];
        var output = spawn('node', [path.join(__dirname, '../bin/license-checker'), '--json', '--packages', restrictedPackages.join(';')], {
            cwd: path.join(__dirname, '../'),
        });

        assert.deepEqual(Object.keys(JSON.parse(output.stdout.toString())), restrictedPackages);
    });

    it('should exclude provided excludedPackages from the output', function() {
        var excludedPackages = [
            'chalk@4.1.2',
            'spdx-satisfies@6.0.1',
            'nopt@9.0.0',
        ];
        var output = spawn('node', [path.join(__dirname, '../bin/license-checker'), '--json', '--excludePackages', excludedPackages.join(';')], {
            cwd: path.join(__dirname, '../'),
        });
        
        var packages = Object.keys(JSON.parse(output.stdout.toString()));
        excludedPackages.forEach(function(pkg) {
            assert.ok(!packages.includes(pkg));
        });
    });

    it('should exclude private packages from the output', function() {
        var output = spawn('node', [path.join(__dirname, '../bin/license-checker'), '--json', '--excludePrivatePackages'], {
            cwd: path.join(__dirname, 'fixtures', 'privateModule'),
        });

        var packages = Object.keys(JSON.parse(output.stdout.toString()));
        assert.equal(packages.length, 0);
    });
});
