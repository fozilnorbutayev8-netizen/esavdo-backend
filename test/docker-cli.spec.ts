import { describeDockerCliError, resolveDockerCli } from './docker-cli.mjs';

describe('Docker CLI resolver', () => {
  it('uses a configured path as-is, including Windows paths with spaces', () => {
    expect(resolveDockerCli({ CART_TEST_DOCKER_CLI: 'C:\\Program Files\\Docker\\docker.exe' }, 'win32'))
      .toBe('C:\\Program Files\\Docker\\docker.exe');
  });

  it('uses PATH command lookup when no explicit path is configured', () => {
    expect(resolveDockerCli({}, 'win32')).toBe('docker.exe');
    expect(resolveDockerCli({}, 'linux')).toBe('docker');
  });

  it('rejects an explicitly empty override instead of silently falling back', () => {
    expect(() => resolveDockerCli({ CART_TEST_DOCKER_CLI: '  ' }, 'win32'))
      .toThrow(/CART_TEST_DOCKER_CLI is set but empty/);
  });

  it('reports missing executable and access-denied failures without exposing arbitrary error output', () => {
    expect(describeDockerCliError({ code: 'ENOENT' }, 'C:\\Program Files\\Docker\\docker.exe'))
      .toMatch(/could not be found/);
    expect(describeDockerCliError({ code: 'EACCES', message: 'sensitive detail' }, 'docker.exe'))
      .toMatch(/access was denied/);
    expect(describeDockerCliError({ code: 'EACCES', message: 'sensitive detail' }, 'docker.exe'))
      .not.toContain('sensitive detail');
  });
});
