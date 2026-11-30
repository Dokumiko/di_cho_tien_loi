/**
 * Transaction boundary contract (TKCT-BT-1.0, H5).
 * Ports accept optional/required TxContext without committing or starting nested TXs.
 */

export interface TxContext {
  readonly id: string;
}

export interface TransactionManager {
  begin(): Promise<TxContext>;
  commit(tx: TxContext): Promise<void>;
  rollback(tx: TxContext): Promise<void>;
  withTransaction<T>(work: (tx: TxContext) => Promise<T>): Promise<T>;
}
