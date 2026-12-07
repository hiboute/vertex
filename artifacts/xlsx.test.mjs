// xlsx.js: a workbook built here with writeZip and hand-written XML is read back.
import assert from 'node:assert/strict';
import test from 'node:test';
import {readXlsx, sharedStrings, xmlText} from './xlsx.js';
import {writeZip} from './zip.js';

const WORKBOOK = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'
  + '<sheet name="Budget &amp; plan" sheetId="1" r:id="rId1"/><sheet name="Second" sheetId="2" r:id="rId2"/></sheets></workbook>';
const RELS = '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
  + '<Relationship Id="rId2" Type="x/worksheet" Target="worksheets/other.xml"/><Relationship Id="rId1" Type="x/worksheet" Target="/xl/worksheets/sheet1.xml"/></Relationships>';
const STRINGS = '<sst xmlns="x" count="3"><si><t>Item</t></si><si><r><rPr><b/></rPr><t>Pri</t></r><r><t xml:space="preserve">ce </t></r><rPh><t>skip</t></rPh></si><si><t>Tea &lt;green&gt;</t></si></sst>';
const SHEET1 = '<worksheet xmlns="x"><sheetData>'
  + '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s" s="2"><v>1</v></c></row>'
  + '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>3.5</v></c><c r="C2" t="b"><v>1</v></c><c r="D2" t="inlineStr"><is><t>inline</t></is></c></row>'
  + '<row r="4"><c r="A4" t="str"><f>A2&amp;"!"</f><v>Tea!</v></c><c r="B4"><f>SUM(B2:B3)</f><v>3.5</v></c><c r="E4" t="e"><v>#N/A</v></c><c r="F4"/></row>'
  + '</sheetData><mergeCells count="1"><mergeCell ref="A1:B1"/></mergeCells></worksheet>';
const SHEET2 = '<x:worksheet xmlns:x="x"><x:sheetData><x:row><x:c><x:v>1</x:v></x:c><x:c><x:v>2</x:v></x:c></x:row></x:sheetData></x:worksheet>';

const book = (extra = []) => writeZip([
  {name: '[Content_Types].xml', data: '<Types/>'},
  {name: 'xl/workbook.xml', data: WORKBOOK},
  {name: 'xl/_rels/workbook.xml.rels', data: RELS},
  {name: 'xl/sharedStrings.xml', data: STRINGS},
  {name: 'xl/worksheets/sheet1.xml', data: SHEET1},
  {name: 'xl/worksheets/other.xml', data: SHEET2},
  ...extra,
]);

test('an xlsx workbook reads as tabs of rows', () => {
  const tabs = readXlsx(book());
  assert.deepEqual(tabs.map((t) => t.name), ['Budget & plan', 'Second']);
  assert.deepEqual(tabs[0].rows, [
    ['Item', 'Price '],
    ['Tea <green>', 3.5, true, 'inline'],
    [],
    ['=A2&"!"', '=SUM(B2:B3)', '', '', '#N/A'],
  ]);
  assert.deepEqual(tabs[1].rows, [[1, 2]]);
  // Dashboards cannot compute formulas: they take what Excel last computed.
  assert.deepEqual(readXlsx(book(), {values: true})[0].rows[3], ['Tea!', 3.5, '', '', '#N/A']);
});

test('the XML helpers and the limits', () => {
  assert.equal(xmlText('a &amp; b &#65;&#x42; _x000D_'), 'a & b AB \r');
  assert.deepEqual(sharedStrings('<sst><si/><si><t>x</t></si></sst>'), ['', 'x']);
  assert.throws(() => readXlsx(book(), {maxCells: 5}), /more than/);
  assert.throws(() => readXlsx(Buffer.from('not a zip at all, just text')), /not an Excel/);
  assert.throws(() => readXlsx(writeZip([{name: 'a.txt', data: 'x'}])), /no workbook/);
});
