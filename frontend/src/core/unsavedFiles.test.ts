import { describe, expect, it } from 'vitest';
import { anyText, fc, fuzz, jsonValue } from '../test/fuzz';
import { readUnsaved, writeUnsaved } from './unsavedFiles';

describe('the files said to be unsaved after a reload', () => {
  it('reads back what it wrote, and nothing of what it cannot read', () => {
    const files = new Map([['t1', [{ name: 'Hinge.jpg', sha256: 'abc=' }]], ['t2', [{ name: 'Lease.pdf', sha256: 'def=' }]]]);
    expect(readUnsaved(writeUnsaved(files))).toEqual(files);
    for (const text of [null, '', '{', 'null', '[]', '{"t1":1}', '{"t1":[null,{"name":1,"sha256":"a"},{"name":"A"}]}']) expect(readUnsaved(text)).toEqual(new Map());
    expect(writeUnsaved(new Map())).toBeNull();
  });

  it('takes whatever is stored there', () => {
    fuzz(fc.oneof(anyText(), jsonValue.map((value) => JSON.stringify(value) ?? '')), (text) => {
      const files = readUnsaved(text);
      for (const list of files.values()) for (const file of list) expect([typeof file.name, typeof file.sha256]).toEqual(['string', 'string']);
      expect(readUnsaved(writeUnsaved(files))).toEqual(files);
    });
  });
});
