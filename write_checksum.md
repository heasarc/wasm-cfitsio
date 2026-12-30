# Plan: Add FITS Checksum Generation to `wasm-cfitsio`

## Objective

Add a public `wasm-cfitsio` API that creates or updates the standard FITS `DATASUM` and `CHECKSUM` keywords for the current HDU. This will later allow FViewer to offer an explicit “Write/Update HDU Checksums” action before saving a modified FITS file.

## Standards context

The official FITS Standard defines the checksum convention using two keywords:

- `DATASUM`: ASCII representation of the 32-bit one's-complement checksum of the data unit.
- `CHECKSUM`: ASCII-encoded complement that makes the checksum of the complete HDU equal to negative zero.

`CHECKVER` is not part of the official FITS checksum convention and must not be created, required, or validated by this feature.

References:

- [FITS Standard 4.0, data-integrity keywords](https://fits.gsfc.nasa.gov/standard40/fits_standard40aa-le.tex)
- [CFITSIO checksum routines](https://heasarc.gsfc.nasa.gov/docs/software/fitsio/c/c_user/node50.html)

## Existing implementation

Repository: `../wasm-cfitsio`

Relevant files:

- `src/cpp/wrapper.cpp`
  - Opens FITS files with `READWRITE` at approximately line 66.
  - Exposes `readKeyword()` and `verifyChecksum()`.
  - Registers methods in the `EMSCRIPTEN_BINDINGS(fits_module)` block.
  - Current verification implementation:
    ```cpp
    val verifyChecksum() {
        if (fptr == nullptr) return val::null();
        int dataok = 0, hduok = 0;
        int local_status = 0;
        fits_verify_chksum(fptr, &dataok, &hduok, &local_status);
        val result = val::object();
        result.set("dataOk", dataok);
        result.set("headerOk", hduok);
        return result;
    }
    ```
- `src/index.js`
  - Wraps the Emscripten object in the public `FitsFile` class.
  - Current `verifyChecksum()` forwards to the native binding and returns `{ dataOk, headerOk }`.
- `src/index.d.ts`
  - Declares the public TypeScript API, including `verifyChecksum()` and `save()`.
- `dist/`
  - Generated distribution artifacts. Update only according to the repository’s normal build/release process; do not hand-edit generated output unless that is the project convention.

FViewer currently consumes the released package from:

```json
"wasm-cfitsio": "https://github.com/heasarc/wasm-cfitsio/releases/download/v0.0.11/wasm-cfitsio-0.0.11.tgz"
```

## CFITSIO API to expose

CFITSIO documents:

```c
int fits_write_chksum(fitsfile *fptr, int *status);
```

This routine computes and writes both `DATASUM` and `CHECKSUM` for the current HDU. If the keywords already exist, their values are updated when necessary. CFITSIO handles the required ordering: `DATASUM` is computed/updated before `CHECKSUM`.

Do not implement the checksum algorithm in JavaScript or TypeScript. Delegate to CFITSIO.

## Proposed API

Add a native wrapper method, for example:

```cpp
int writeChecksum() {
    if (fptr == nullptr) return ...;
    int local_status = 0;
    fits_write_chksum(fptr, &local_status);
    return local_status;
}
```

Use the project’s existing status/error conventions. Prefer returning the CFITSIO status code from the native layer, with the JavaScript wrapper either:

- returning the status consistently with other mutating methods, or
- throwing a useful error for nonzero status if that matches existing API behavior.

The public TypeScript declaration should document that the operation mutates the current HDU’s `DATASUM` and `CHECKSUM` keywords and that the caller must call `save()` to obtain persisted file bytes.

Possible public method shape:

```ts
/** Computes and writes DATASUM and CHECKSUM for the current HDU. */
writeChecksum(): number;
```

If the existing package convention favors throwing on CFITSIO errors, use `writeChecksum(): void` and throw on nonzero status instead. Inspect nearby write/update methods and tests before choosing.

## Required implementation steps

1. Inspect existing native mutating methods and their error/status conventions.
2. Add `FitsWrapper::writeChecksum()` in `src/cpp/wrapper.cpp`.
3. Call `fits_write_chksum(fptr, &local_status)` on the current HDU.
4. Register the method in `EMSCRIPTEN_BINDINGS(fits_module)`.
5. Add the corresponding wrapper in `src/index.js`.
6. Add the public declaration and documentation in `src/index.d.ts`.
7. Add or update package tests using a FITS fixture that can be opened read/write.
8. Rebuild the package and verify that the generated distribution exposes the method.
9. Confirm that after calling the method, `readKeyword("DATASUM")` and `readKeyword("CHECKSUM")` return values and `verifyChecksum()` reports both as `1`.
10. Confirm that `save()` returns the modified FITS bytes and that reopening those bytes preserves valid checksums.

## Test cases

At minimum, cover:

- An HDU with no checksum keywords: writing creates both keywords.
- An HDU with existing valid checksums: writing leaves it valid and may update values if needed.
- A modified header or data unit: writing refreshes both keywords, and subsequent verification returns `{ dataOk: 1, headerOk: 1 }`.
- Multiple HDUs: writing affects only the current HDU; each HDU must be selected explicitly before writing.
- A missing/closed file: behavior follows existing package conventions.
- A CFITSIO error: status/error is surfaced to JavaScript.
- No `CHECKVER` keyword is created.

## Interaction with FViewer

This package change is a prerequisite for a later FViewer change. FViewer should then add:

- A `WRITE_CHECKSUM` worker command in `frontend/src/workers/fits.core.ts`.
- A `writeChecksum()` method in `frontend/src/hooks/useFits.ts`.
- A File-menu action operating on the selected HDU.
- Refreshing or re-reading the header after generation.
- Saving through the existing `SAVE_FILE` path.

Keep checksum generation an explicit action. Do not silently regenerate checksums during every ordinary save unless a separate product decision approves that behavior.

## Acceptance criteria

- The published `wasm-cfitsio` API exposes checksum generation.
- The implementation delegates to CFITSIO’s `fits_write_chksum()`.
- Both standard keywords are created or updated correctly.
- `CHECKVER` is neither created nor required.
- Modified FITS bytes can be saved, reopened, and verified successfully.
- Existing checksum verification and unrelated FITS functionality remain unchanged.
