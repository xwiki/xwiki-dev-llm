// Which Develocity failure group an incident's evidence line belongs to, for a log check
// (`executionError`): every group's message starts with the same "forbidden content" header, which
// made every group tie and none be picked (realtime WYSIWYG tests, stable-18.4.x, 2026-12-15).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickGroup } from '../../xwiki/skills/xwiki-ci-check/tools/dv-test-history.mjs';

const HEADER = 'java.lang.AssertionError: The following lines were matching forbidden content:[\n';
const group = (label, count, line) => ({ label, count, exception: 'java.lang.AssertionError',
  normalised_message: `${HEADER}ServletContainerExecutor: ${line}\n]` });
const MACRO = 'ERROR o.a.v.d.null - Exception in macro #createAttachment called at';
const GROUPS = [
  group('F1', 8, `${MACRO} xwiki:XWiki.WYSIWYG.FileUploader[line <n>, column <n>]`),
  group('F2', 6, 'ERROR .o.i.DefaultObservationManager - Failed to send event [org.xwiki.netflux.internal.event.'),
  group('F3', 6, `${MACRO} xwiki:CKEditor.FileUploader[line <n>, column <n>]`)
];

test('a log check is matched on its logged line, not on the header all of them share', () => {
  assert.equal(pickGroup(GROUPS, `${MACRO} xwiki:CKEditor.FileUploader[line 51, column 1]`)?.label, 'F3');
  assert.equal(pickGroup(GROUPS, 'ERROR .o.i.DefaultObservationManager - Failed to send event [org.xwiki.netflux.'
    + 'internal.event.NetfluxCommandChannelEvent@3f1e4485]')?.label, 'F2');
});
