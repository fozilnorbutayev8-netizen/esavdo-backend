import { CurrentUserLoader } from '../../src/modules/auth/current-user-loader.service.js';

export const TEST_SESSION_ID = '99999999-9999-4999-8999-999999999999';

export function createTestCurrentUserLoaderProvider() {
  return {
    provide: CurrentUserLoader,
    useValue: {
      loadActiveSessionUser: vi.fn(
        async (sub: string, sid: string) => ({
          sub,
          phone: '+998901234567',
          sid,
        }),
      ),
    },
  };
}
