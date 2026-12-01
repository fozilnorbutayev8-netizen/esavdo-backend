import { createJwtModuleOptions } from './security.module.js';

describe('JWT module configuration', () => {
  it('rejects a secret shorter than 32 UTF-8 bytes without exposing it', () => {
    const shortSecret = 's'.repeat(31);

    expect(() => createJwtModuleOptions(shortSecret)).toThrow(
      'JWT_SECRET must be configured and contain at least 32 UTF-8 bytes',
    );
  });

  it('accepts a secret at the 32-byte UTF-8 minimum', () => {
    const options = createJwtModuleOptions('é'.repeat(16));

    expect(options.signOptions).toEqual({
      algorithm: 'HS256',
      expiresIn: '1d',
    });
    expect(options.verifyOptions).toEqual({ algorithms: ['HS256'] });
  });
});
