import { protocol } from '@multiscale/config';
import { describe, expect, it } from 'vitest';
import { FILE_TYPES, fileName, fileType } from './fileTypes';

const text = (s: string) => new TextEncoder().encode(s);
const ZIP = Uint8Array.from([0x50, 0x4b, 3, 4, 20, 0]);
const OLE = Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

describe('fileType', () => {
  it('knows every type the server takes, and no other', () => {
    expect(Object.keys(FILE_TYPES).sort()).toEqual([...protocol.attachments.contentTypes].sort());
  });

  it.each([
    ['Lease.pdf', text('%PDF-1.7'), 'application/pdf'],
    // Some scanners write a line before the header.
    ['Scan.PDF', text('\r\n%PDF-1.4'), 'application/pdf'],
    ['no extension', text('%PDF-1.7'), 'application/pdf'],
    ['Letter.rtf', text('{\\rtf1'), 'application/rtf'],
    ['Plan.docx', ZIP, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ['Plan.odt', ZIP, 'application/vnd.oasis.opendocument.text'],
    ['Costs.xls', OLE, 'application/vnd.ms-excel'],
    ['Costs.csv', text('a,b\n1,2'), 'text/csv'],
    ['Read me.md', text('# Gate'), 'text/markdown'],
    ['Notes.txt', text('<script>alert(1)</script>'), 'text/plain'],
    ['UTF-16.txt', Uint8Array.from([0xff, 0xfe, 0x41, 0]), 'text/plain'],
    ['Board.heic', Uint8Array.from([0, 0, 0, 24, ...text('ftypheic')]), 'image/heic'],
    ['Board.jpg', Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg'],
    ['Board.webp', text('RIFF1234WEBPVP8 '), 'image/webp'],
  ])('%s is what its bytes and name agree on', (name, bytes, type) => {
    expect(fileType(name, bytes)).toBe(type);
  });

  it.each([
    ['page.html', text('<html>')],
    ['icon.svg', text('<svg xmlns="http://www.w3.org/2000/svg">')],
    ['run.js', text('alert(1)')],
    ['archive.zip', ZIP],
    ['setup.exe', text('MZ\0\0')],
    // Named for a type it isn't.
    ['page.pdf', text('<html>')],
    ['page.docx', text('<html>')],
    ['page.png', text('<html>')],
    ['program.txt', text('MZ\0\0')],
    ['Costs.xls', ZIP],
    ['no extension', text('hello')],
  ])('%s is refused', (name, bytes) => {
    expect(fileType(name, bytes)).toBeNull();
  });
});

describe('fileName', () => {
  it('keeps a plain name, and ends it as its type does', () => {
    expect(fileName('Lease, signed.pdf', 'application/pdf')).toBe('Lease, signed.pdf');
    expect(fileName('Lease', 'application/pdf')).toBe('Lease.pdf');
    expect(fileName('page.html', 'text/plain')).toBe('page.html.txt');
    expect(fileName('Board.JPEG', 'image/jpeg')).toBe('Board.JPEG');
  });

  it('takes out what could leave its folder or show another ending', () => {
    expect(fileName('../../etc/passwd', 'text/plain')).toBe('-..-etc-passwd.txt');
    expect(fileName('gate‮fdp.exe', 'application/pdf')).toBe('gatefdp.exe.pdf');
    expect(fileName(' \n', 'application/pdf')).toBe('File.pdf');
  });

  it('cuts a very long name and keeps its ending', () => {
    const name = fileName(`${'a'.repeat(900)}.pdf`, 'application/pdf');
    expect(name).toHaveLength(200);
    expect(name.endsWith('a.pdf')).toBe(true);
  });
});
