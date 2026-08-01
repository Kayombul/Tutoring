export const PUSH_PROVIDER = Symbol('PUSH_PROVIDER');

export interface PushProvider {
  send(
    tokens: string[],
    title: string,
    body: string,
    data?: Record<string, string>,
  ): Promise<{ failedTokens: string[] }>;
}
