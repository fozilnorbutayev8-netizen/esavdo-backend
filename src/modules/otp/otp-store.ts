export const OTP_STORE = Symbol('OTP_STORE');
export const OTP_HASH_SECRET = Symbol('OTP_HASH_SECRET');

export type OtpVerificationResult =
  | { status: 'accepted' }
  | { status: 'missing' }
  | { status: 'locked' }
  | { status: 'invalid'; attemptsRemaining: number };

export interface OtpStore {
  issue(
    phone: string,
    codeHash: string,
    ttlSeconds: number,
    cooldownSeconds: number,
  ): Promise<boolean>;
  verify(
    phone: string,
    codeHash: string,
    maxAttempts: number,
  ): Promise<OtpVerificationResult>;
  /** Clears the pending OTP and its resend cooldown for the phone. */
  clear(phone: string): Promise<void>;
}
