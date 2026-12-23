import { NcdbManager } from '../../../model/index';
import { renderOpenError } from '../open-error';

describe('renderOpenError', () => {
  it('shows the message the library gave for a file that is not a database', async () => {
    const manager = new NcdbManager(async () => new TextEncoder().encode('not a database'));
    const message = await manager.openDatabase('/data/bad.cdb').then(() => '', (err: Error) => err.message);

    expect(message).toMatch(/^Failed to open database "\/data\/bad.cdb": .*zip file/);
    const html = renderOpenError('bad.cdb', message);
    expect(html).toContain('zip file');
    expect(html).toContain('bad.cdb');
    expect(manager.getOpenDatabases()).toEqual([]);
  });

  it('escapes the file name and the message', () => {
    expect(renderOpenError('<a>.cdb', '<script>')).not.toMatch(/<a>|<script>/);
  });
});
