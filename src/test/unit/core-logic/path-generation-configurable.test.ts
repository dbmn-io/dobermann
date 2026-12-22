// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { expect } from 'chai';
import * as path from 'path';
import { PathGeneratorHelper, requireFullFolder } from '../../../services/transaction-preparation/helpers/path-generator.helper';

describe('PathGeneratorHelper - Configurable Folder Structure', () => {
    let pathGenerator: PathGeneratorHelper;

    beforeEach(() => {
        pathGenerator = new PathGeneratorHelper();
    });

    describe('generateDirectoryPath - New Configurable Structure', () => {
        it('should generate individual path without optional folders', () => {
            const result = pathGenerator.generateDirectoryPath({
                workspaceRoot: '/workspace',
                environment: 'VSDEV',
                endpointName: 'test',
                executionType: 'individual'
            });

            expect(result).to.equal(path.normalize('/workspace/vsdev/test'));
        });

        it('should generate individual path with environment folder', () => {
            const result = pathGenerator.generateDirectoryPath({
                workspaceRoot: '/workspace',
                environment: 'VSDEV',
                environmentFolder: 'acm',
                endpointName: 'test',
                executionType: 'individual'
            });

            expect(result).to.equal(path.normalize('/workspace/acm/vsdev/test'));
        });

        it('should generate full path with the environment folder', () => {
            const result = pathGenerator.generateDirectoryPath({
                workspaceRoot: '/workspace',
                environment: 'VSDEV',
                environmentFolder: 'acm',
                endpointName: 'test',
                executionType: 'individual'
            });

            expect(result).to.equal(path.normalize('/workspace/acm/vsdev/test'));
        });

        it('should generate batch path with the environment folder and batch subdirectory', () => {
            const result = pathGenerator.generateDirectoryPath({
                workspaceRoot: '/workspace',
                environment: 'VSDEV',
                environmentFolder: 'acm',
                endpointName: 'test',
                executionType: 'batch',
                batchId: 'batch_123'
            });

            expect(result).to.equal(path.normalize('/workspace/acm/vsdev/test/batch/batch_123'));
        });

        it('should ignore empty environment folder', () => {
            const result = pathGenerator.generateDirectoryPath({
                workspaceRoot: '/workspace',
                environment: 'VSDEV',
                environmentFolder: '',
                endpointName: 'test',
                executionType: 'individual'
            });

            expect(result).to.equal(path.normalize('/workspace/vsdev/test'));
        });

        it('should sanitize folder names properly', () => {
            const result = pathGenerator.generateDirectoryPath({
                workspaceRoot: '/workspace',
                environment: 'VS DEV',
                environmentFolder: 'ACM/Test',
                endpointName: 'Test Endpoint',
                executionType: 'individual'
            });

            expect(result).to.equal(path.normalize('/workspace/acm-test/vs-dev/test-endpoint'));
        });
    });

    describe('Real-world scenarios matching user examples', () => {
        it('should generate path matching user example: acm/VSDEV/test/', () => {
            const result = pathGenerator.generateDirectoryPath({
                workspaceRoot: '/workspace',
                environment: 'VSDEV',
                environmentFolder: 'acm',
                endpointName: 'test',
                executionType: 'individual'
            });

            expect(result).to.equal(path.normalize('/workspace/acm/vsdev/test'));
        });

        it('should NOT include DBMN\'s own folder (.dbmn, formerly .active8) in any path', () => {
            const result = pathGenerator.generateDirectoryPath({
                workspaceRoot: '/workspace',
                environment: 'VSDEV',
                environmentFolder: 'acm',
                endpointName: 'test',
                executionType: 'individual'
            });

            expect(result).to.not.include('.active8');
            expect(result).to.not.include('.dbmn');
        });

        it('should handle batch member transaction paths correctly', () => {
            const result = pathGenerator.generateDirectoryPath({
                workspaceRoot: '/workspace',
                environment: 'VSDEV',
                environmentFolder: 'acm',
                endpointName: 'test',
                executionType: 'batch_member',
                batchId: 'batch_456'
            });

            expect(result).to.equal(path.normalize('/workspace/acm/vsdev/test/batch/batch_456'));
        });
    });
    // dobermann#64: a batch's later chunks on Windows got the root '' (the path was cut at '/'),
    // so their files went under whatever folder VS Code ran in and the database kept the short path.
    describe('a run folder is always a full path', () => {
        it('refuses an empty workspace root', () => {
            expect(() => pathGenerator.generateDirectoryPath({
                workspaceRoot: '', environment: 'Staging', endpointName: 'Update Item', executionType: 'batch_member', batchId: 'b1'
            })).to.throw(/full path/);
        });

        it('refuses a short (relative) folder, Windows or not', () => {
            expect(() => requireFullFolder('staging\\update-item\\batch\\b1')).to.throw(/full path/);
            expect(() => requireFullFolder('staging/update-item/batch/b1')).to.throw(/full path/);
        });

        it('accepts a Windows drive path, a Windows share and a posix path', () => {
            expect(requireFullFolder('C:\\Users\\me\\dbmn')).to.equal('C:\\Users\\me\\dbmn');
            expect(requireFullFolder('c:\\Users\\me\\dbmn')).to.equal('c:\\Users\\me\\dbmn');
            expect(requireFullFolder('\\\\server\\share\\dbmn')).to.equal('\\\\server\\share\\dbmn');
            expect(requireFullFolder('/dbmn')).to.equal('/dbmn');
            expect(requireFullFolder('C:/Users/me/dbmn')).to.equal('C:/Users/me/dbmn');
        });

        it('refuses a bare drive with no slash (it means "the current folder on C:")', () => {
            expect(() => requireFullFolder('C:dbmn')).to.throw(/full path/);
        });

        it('does not lean on path.win32, which the web app does not have', () => {
            const src = require('fs').readFileSync(require.resolve('../../../services/transaction-preparation/helpers/path-generator.helper'), 'utf8');
            expect(src).to.not.match(/path\.win32/);
        });
    });
});
