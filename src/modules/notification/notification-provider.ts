export const NOTIFICATION_CHANNELS = [
  'sms',
  'email',
  'telegram',
  'push',
] as const;

export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];
export type NotificationProviderKey = string;

/**
 * Transport data is passed only in memory to a provider adapter. This contract
 * does not choose when or how a recipient destination is resolved. Adapters
 * must not log or persist either field through this interface.
 */
export interface NotificationProviderMessage {
  readonly destination: string;
  readonly plainText: string;
}

/**
 * `accepted` means the provider accepted the request, not that a person
 * received it. `unknown` represents an ambiguous result such as a timeout.
 * Adapter timeout bounds and retry/receipt policy are deliberately outside
 * this interface and require provider/operations decisions.
 */
export type NotificationProviderResult =
  | { readonly status: 'accepted'; readonly providerReference?: string }
  | { readonly status: 'rejected'; readonly safeCode: string }
  | { readonly status: 'unknown' };

export interface NotificationChannelProvider {
  readonly channel: NotificationChannel;
  readonly providerKey: NotificationProviderKey;

  send(
    message: NotificationProviderMessage,
  ): Promise<NotificationProviderResult>;
}

export const NOTIFICATION_CHANNEL_PROVIDERS = Symbol(
  'NOTIFICATION_CHANNEL_PROVIDERS',
);

export class NotificationProviderNotConfiguredError extends Error {
  constructor() {
    super('Notification provider is not configured');
    this.name = NotificationProviderNotConfiguredError.name;
  }
}
