export const LOGIN_RATE_LIMIT_STORE = Symbol('LOGIN_RATE_LIMIT_STORE');
export const LOGIN_RATE_LIMIT_SECRET = Symbol('LOGIN_RATE_LIMIT_SECRET');

export interface LoginRateLimitIdentity {
  phone: string;
  ip?: string;
}

export interface LoginRateLimitPolicy {
  limit: number;
  windowSeconds: number;
}

export interface LoginRateLimitDecision {
  allowed: boolean;
  retryAfterSeconds: number;
}

export interface LoginRateLimitStore {
  consume(
    identity: LoginRateLimitIdentity,
    policy: LoginRateLimitPolicy,
  ): Promise<LoginRateLimitDecision>;
}
