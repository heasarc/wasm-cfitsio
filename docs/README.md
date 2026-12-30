# wasm-cfitsio user guide

`wasm-cfitsio` reads, edits, and writes FITS files in JavaScript and TypeScript. It uses WebAssembly builds of [CFITSIO](https://heasarc.gsfc.nasa.gov/fitsio/) and [WCSLIB](https://www.atnf.csiro.au/people/mcalabre/WCS/).

The package works in Node.js and in modern browsers. Files are passed to the library as bytes. It does not read files from the operating system or from a server by itself.

## Install

The package is distributed through GitHub Releases, not the npm registry. Install a release tarball directly:

```bash
npm install https://github.com/heasarc/wasm-cfitsio/releases/download/v0.1.0/wasm-cfitsio-0.1.0.tgz
```

Replace `0.1.0` with the release version you need. The release asset is a normal npm package tarball.

The package includes a single-file WebAssembly build. Applications do not need to serve a separate `.wasm` file.

## Basic pattern

Open a `Uint8Array`, use the `FitsFile` object, save any changes, and close the object when finished:

```js
import { readFile, writeFile } from 'node:fs/promises';
import { FitsFile } from 'wasm-cfitsio';

const input = new Uint8Array(await readFile('input.fits'));
const fits = await FitsFile.open(input);

try {
    console.log(fits.readKeyword('OBJECT'));
    console.log(fits.getNumHDUs());

    const output = fits.save();
    await writeFile('output.fits', output);
} finally {
    fits.close();
}
```

If no changes are needed, `save()` is optional. Always call `close()`.  It releases the native FITS handle and the in-memory file.

## Opening a FITS file

`FitsFile.open(fileData)` is asynchronous because it initializes the WebAssembly module on first use.

```js
const fits = await FitsFile.open(new Uint8Array(fileBytes));
```

The file is opened read/write in the WebAssembly virtual file system. A bad or unsupported file causes the promise to reject with a CFITSIO status code:

```js
try {
    const fits = await FitsFile.open(fileData);
    // use fits
} catch (error) {
    console.error(error.message);
}
```

The input bytes are copied into the virtual file system. The original `Uint8Array` can be reused after `open()` completes.

## HDUs

A FITS file contains one or more Header/Data Units (HDUs). HDU numbers are one-based:

- HDU 1 is the primary HDU.
- HDU 2 is the first extension.
- Later numbers refer to later extensions.

Use these methods to inspect and select an HDU:

```js
const count = fits.getNumHDUs();
const status = fits.moveToHDU(2);
```

Most operations apply to the current HDU. Select the HDU before reading or changing its header, image, table, WCS data, or checksum.

`moveToHDU()` returns `0` on success and a nonzero CFITSIO status on failure.

## Reading headers and keywords

Read one keyword as a trimmed string, or `null` when the keyword is not present:

```js
const telescope = fits.readKeyword('TELESCOP');
const header = fits.readHeader();
```

`readHeader()` returns the current header as a string with 80-character cards separated by newlines.

Update or add common keyword types with:

```js
fits.updateKeyString('OBSERVER', 'Jane Doe', 'Name of observer');
fits.updateKeyDouble('EXPTIME', 150.5, 'Exposure time in seconds');
```

These methods return a CFITSIO status code. A return value of `0` means success. Changes remain in memory until `save()` or `flush()` is called.

## Reading images

`readImage()` returns the current image and its dimensions:

```js
const image = fits.readImage();

if (image) {
    console.log(image.bitpix);
    console.log(image.dataType);
    console.log(image.data);
    console.log(image.naxes);
}
```

The returned `data` is a typed array. The type is reported by `dataType` and can be one of:

- `Uint8Array`
- `Int16Array`
- `Int32Array`
- `BigInt64Array`
- `Float32Array`
- `Float64Array`

CFITSIO applies FITS scaling such as `BSCALE` and `BZERO` when reading image values.

### Reading an image subset

Pass one-based start and end coordinates and an increment for each axis:

```js
const slice = fits.readImage(
    [1, 1],       // first pixel
    [100, 100],   // last pixel
    [2, 2]        // read every second pixel
);
```

The result includes `naxes` for the full image and `subsetWidth` and `subsetHeight` for the returned slice. Pass `null` for unused optional arguments.

## Reading tables

Select a table HDU first:

```js
fits.moveToHDU(2);
console.log(fits.getNumRows());
console.log(fits.getNumCols());
```

Inspect a column:

```js
const info = fits.getColumnInfo(1);
const column = fits.readColumn(1);

console.log(info.name, info.form, info.unit);
console.log(column.dataType, column.data);
```

Column numbers are one-based. `getColumnInfo()` returns the column name, unit, FITS format, repeat count, width, and CFITSIO type code. It returns `null` when the column cannot be read.

`readColumn()` returns `null` when the current HDU is not a readable table or the column is out of range. Its `data` is a typed array for numeric columns and an array of strings for string columns.

For fixed-length vector columns and variable-length array (VLA) columns, `data` is an array containing one typed array per row. Use `isVLA` and `repeat` to distinguish these cases.

Read only part of a table when needed:

```js
const page = fits.readColumn(1, 101, 50);
```

The second argument is the one-based first row. The third is the number of rows. By default, the first row is `1` and all remaining rows are read.

## Changing table data and structure

Write a numeric table cell with `writeCell()`:

```js
fits.writeCell(1, 10, 42.5);
```

The optional fourth argument selects the first element in a vector cell. Cell, row, and column numbers are one-based. `writeCell()` throws an error when CFITSIO reports a failure.

Replace a numeric column with a typed array:

```js
const values = fits.readColumn(1).data;
const updated = values.map(value => value * 2);
fits.writeColumn(1, updated);
```

`writeColumn()` accepts `Uint8Array`, `Int16Array`, `Int32Array`, `BigInt64Array`, `Float32Array`, and `Float64Array`. It does not accept regular JavaScript arrays or string columns. The array must match the column data expected by the table.

Table structure methods return CFITSIO status codes:

```js
fits.insertRows(1, 5);
fits.deleteRows(10, 2);
fits.insertColumn(2, 'QUALITY', '1J');
fits.deleteColumn(2);
fits.changeColumnName(1, 'FLUX');
fits.changeColumnUnit(1, 'count');
fits.changeColumnFormat(1, '1D');
```

`insertColumn()` uses CFITSIO `TFORM` values, such as `1J` for a 32-bit integer, `1D` for a double, and `20A` for a string. Changing a column format can change its physical width. Use care when changing formats in a table that already contains data.

## WCS coordinates

For an HDU with WCS metadata, initialize and inspect the available WCS frames:

```js
if (fits.hasWCS()) {
    console.log(fits.getWCSCount());
    fits.setActiveWCS(0);

    const sky = fits.pixToWorld(210.25, 212.5);
    const pixel = fits.worldToPix(sky.ra, sky.dec);
    const scale = fits.getPixelScale();
}
```

Pixel coordinates and sky coordinates use the coordinate system handled by WCSLIB. `pixToWorld()`, `worldToPix()`, and `getPixelScale()` return `null` when the current HDU has no usable WCS data. `setActiveWCS()` returns `false` for an invalid frame index.

## FITS checksums

FITS checksums use the standard `DATASUM` and `CHECKSUM` keywords. Checksum operations apply only to the current HDU.

Generate or refresh both keywords with:

```js
fits.moveToHDU(1);
const status = fits.writeChecksum();
if (status !== 0) {
    throw new Error(`Checksum update failed: ${status}`);
}
```

`writeChecksum()` delegates to CFITSIO. It creates the keywords when they are missing and updates them when the HDU has changed. It does not create a `CHECKVER` keyword.

Verify the current HDU:

```js
const result = fits.verifyChecksum();
// { dataOk: 1, headerOk: 1 }
```

The result fields have these meanings:

- `1`: the corresponding checksum is present and valid.
- `0`: the corresponding checksum keyword is not present.
- `-1`: verification failed.

After changing an HDU, write its checksum again. To checksum several HDUs, select and update each one separately:

```js
for (let hdu = 1; hdu <= fits.getNumHDUs(); hdu++) {
    fits.moveToHDU(hdu);
    fits.writeChecksum();
}
```

Checksum changes are in memory until saved. Call `save()` to get the updated file bytes:

```js
const output = fits.save();
```

## Saving and flushing

`save()` flushes pending changes and returns a new `Uint8Array` containing the complete FITS file:

```js
const outputBytes = fits.save();
```

In Node.js, write those bytes to a file:

```js
await writeFile('output.fits', outputBytes);
```

In a browser, create a download or pass the bytes to an upload request:

```js
const blob = new Blob([outputBytes], { type: 'application/fits' });
const url = URL.createObjectURL(blob);
const link = document.createElement('a');
link.href = url;
link.download = 'output.fits';
link.click();
URL.revokeObjectURL(url);
```

`flush()` writes pending changes to the in-memory file but does not return file bytes. Use `save()` when the application needs the updated file.

## Browser example

A browser file input provides a `File` object. Convert it to bytes before opening:

```js
import { FitsFile } from 'wasm-cfitsio';

async function inspectFile(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const fits = await FitsFile.open(bytes);

    try {
        return {
            hduCount: fits.getNumHDUs(),
            object: fits.readKeyword('OBJECT')
        };
    } finally {
        fits.close();
    }
}
```

## Errors and status codes

Most low-level update methods return a CFITSIO status code. Check for `0` after methods such as:

- `moveToHDU()`
- `updateKeyString()`
- `updateKeyDouble()`
- `writeChecksum()`
- table structure changes

Some methods return `null` when the requested data is unavailable. `writeCell()` and `writeColumn()` throw JavaScript errors when their operation fails. `FitsFile.open()` rejects when the file cannot be opened.

The status number comes from CFITSIO. The application can use it for logging or error reporting.

## TypeScript

The package includes declarations at `dist/index.d.ts` and exports the `FitsFile` class and result types:

```ts
import { FitsFile, ImageResult, ColumnResult } from 'wasm-cfitsio';

const fits: FitsFile = await FitsFile.open(bytes);
const image: ImageResult | null = fits.readImage();
```

Use the declarations as the source of truth for method parameters and result types.

## Limitations and practical notes

- HDU, row, column, pixel, and vector element positions are generally one-based, following FITS and CFITSIO conventions.
- The file is opened read/write in memory. The original file is never changed automatically.
- `save()` returns the whole file, not only the current HDU.
- `dist/` is generated output. Do not edit it directly in a source checkout.
- The package does not provide OS file access. Read and write files through application code and pass bytes to the library.
