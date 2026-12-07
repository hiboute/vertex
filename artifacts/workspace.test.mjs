// workspace.js: the text of a file an artifact is started from, for the chat's prompt.
import assert from 'node:assert/strict';
import test from 'node:test';
import {textOfStartFile} from './workspace.js';
import {writeZip} from './zip.js';

test('a start file becomes text the chat can read', () => {
  assert.equal(textOfStartFile('notes.md', Buffer.from('﻿# Plan\n- one')), '# Plan\n- one');
  const book = writeZip([
    {name: 'xl/workbook.xml', data: '<workbook><sheets><sheet name="Sales" sheetId="1" r:id="rId1"/></sheets></workbook>'},
    {name: 'xl/_rels/workbook.xml.rels', data: '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'},
    {name: 'xl/worksheets/sheet1.xml', data: '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Jan</t></is></c><c r="B1"><f>100*2</f><v>200</v></c></row></sheetData></worksheet>'},
  ]);
  assert.equal(textOfStartFile('q.xlsx', book), '## Sales\nJan\t200');
  const docx = writeZip([{name: 'word/document.xml', data: '<w:document><w:body><w:p><w:r><w:t>Hello &amp; welcome</w:t></w:r></w:p><w:p><w:r><w:t>Second</w:t><w:tab/><w:t>part</w:t></w:r></w:p></w:body></w:document>'}]);
  assert.equal(textOfStartFile('brief.docx', docx), 'Hello & welcome\nSecond\tpart');
  assert.throws(() => textOfStartFile('scan.pdf', Buffer.from([0x25, 0x50, 0x44, 0x46, 0, 1, 2])), /cannot be read yet/);
  assert.throws(() => textOfStartFile('empty.txt', Buffer.from('  \n')), /no text/);
  assert.match(textOfStartFile('big.txt', Buffer.from('x'.repeat(90_000))), /the rest of the file was cut\]$/);
});
