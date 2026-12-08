// The source photos carry fake camera EXIF and GPS. None of it may reach the output.
const { test, expect } = require('@playwright/test');
const { addPhotos, setOptions, createScan, pdfMetadataLeaks, jpegMetadataLeaks, jpegSegments } = require('../helpers/app');

test('source fixtures do carry fake EXIF and GPS (so the checks below mean something)', async () => {
  const fs = require('fs');
  const { fx } = require('../helpers/app');
  const segs = jpegSegments(fs.readFileSync(fx('page1')));
  expect(segs.some(s => s.marker === 0xE1 && s.ident === 'Exif')).toBe(true);
});

for (const look of ['bw', 'grey', 'colour']) {
  test(`PDF output (${look}) has no Info, XMP, EXIF or GPS`, async ({ page }, info) => {
    await page.goto('./');
    await addPhotos(page, ['page1']);
    await setOptions(page, { preset: 'k500', look, fmt: 'pdf' });
    const res = await createScan(page, `${info.project.name}-meta-${look}`);
    expect(res.fits, res.info).toBe(true);
    expect(pdfMetadataLeaks(res.files[0].bytes)).toEqual([]);
  });
}

test('JPG output has no EXIF, XMP or GPS', async ({ page }, info) => {
  await page.goto('./');
  await addPhotos(page, ['page1']);
  await setOptions(page, { preset: 'k300', look: 'colour', fmt: 'jpg' });
  const res = await createScan(page, `${info.project.name}-meta-jpg`);
  expect(res.fits, res.info).toBe(true);
  expect(jpegMetadataLeaks(res.files[0].bytes)).toEqual([]);
});

test('file names never contain the name of a source photo', async ({ page }, info) => {
  await page.goto('./');
  await addPhotos(page, ['page1', 'page2']);
  await setOptions(page, { preset: 'k500', look: 'grey', fmt: 'jpg' });
  const res = await createScan(page, `${info.project.name}-names`);
  for (const f of res.files) expect(f.name).toMatch(/^under-500kb-\d{4}-\d{2}-\d{2}-[12]\.jpg$/);
});
