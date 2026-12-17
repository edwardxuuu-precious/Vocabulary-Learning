export const animationDailyMs = 30 * 60_000;
export const animationLeaseMs = 12_000;
export type WatchAction = 'start' | 'renew' | 'stop';
export type WatchState = 'open' | 'closed' | 'elsewhere' | 'limit' | 'expired';
export interface WatchPermission { state: WatchState; remainingMs: number; validForMs: number }
