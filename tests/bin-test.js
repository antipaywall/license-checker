const { describe, it } = require('node:test');
var assert = require('assert'),
    path = require('path'),
    spawn = require('child_process').spawn;

describe('bin/license-checker', function() {
    it('should exit 0', function(t, done) {
        spawn('node', [path.join(__dirname, '../bin/license-checker')], {
            cwd: path.join(__dirname, '../'),
            stdio: 'ignore'
        }).on('exit', function(code) {
            assert.equal(code, 0);
            done();
        });
    });

});
