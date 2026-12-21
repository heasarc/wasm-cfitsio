import { gzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { FitsFile } from '../dist/index.js';

it('reports the CFITSIO status when a compressed file cannot be opened for writing', async () => {
    const cards = ['SIMPLE  =                    T', 'BITPIX  =                    8',
        'NAXIS   =                    0', 'END'];
    const plainFits = cards.map(card => card.padEnd(80)).join('').padEnd(2880, ' ');
    const compressedFits = new Uint8Array(gzipSync(plainFits));

    await expect(FitsFile.open(compressedFits)).rejects.toThrow('Failed to open FITS file. Status: 112');
});
