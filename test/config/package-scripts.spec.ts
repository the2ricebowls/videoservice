import { readFileSync } from 'fs';

describe('package.json scripts', () => {
  it('uses a decorator-metadata-safe runtime for start:dev', () => {
    const packageJson = JSON.parse(
      readFileSync('D:/kichbanveo31/tachrieng/package.json', 'utf8')
    ) as {
      scripts?: Record<string, string>;
    };

    expect(packageJson.scripts?.['start:dev']).toContain('tsc-watch');
    expect(packageJson.scripts?.['start:dev']).not.toContain('tsx watch');
  });
});
