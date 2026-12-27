import { PrismaPg } from "@prisma/adapter-pg";

export class SerialTransactionPg extends PrismaPg {
  override async connect(): ReturnType<PrismaPg["connect"]> {
    const adapter = await super.connect();
    const startTransaction = adapter.startTransaction.bind(adapter);
    adapter.startTransaction = async (isolationLevel) => {
      const transaction = await startTransaction(isolationLevel);
      const queryRaw = transaction.queryRaw.bind(transaction);
      const executeRaw = transaction.executeRaw.bind(transaction);
      let tail = Promise.resolve();

      // Prisma can load sibling relations concurrently on one transaction
      // connection. Submit each statement only once that client is idle.
      function enqueue<T>(work: () => Promise<T>): Promise<T> {
        const result = tail.then(work);
        tail = result.then(
          () => undefined,
          () => undefined,
        );
        return result;
      }

      transaction.queryRaw = (query) => enqueue(() => queryRaw(query));
      transaction.executeRaw = (query) => enqueue(() => executeRaw(query));
      const commit = transaction.commit.bind(transaction);
      const rollback = transaction.rollback.bind(transaction);
      transaction.commit = () => enqueue(commit);
      transaction.rollback = () => enqueue(rollback);
      return transaction;
    };
    return adapter;
  }
}
