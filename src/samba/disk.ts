/** The question that a disk has not answered yet. With "late", it has not answered in time. */
interface Asked {
  question: string;
  answer: Promise<unknown>;
  late: boolean;
}

/** At most one question for each disk. */
const asked = new Map<string, Asked>();

/**
 * Asks something about a disk, and gives undefined when that fails or takes longer than "ms". A
 * network disk may never answer, and each question then keeps one of Node's few threads, which
 * everything else needs too. So a disk only gets one question at a time: others wait for their turn,
 * and the same question is only asked once. While a disk is late, nothing more is asked.
 */
export async function askDisk<T>(
  disk: string,
  question: string,
  ask: () => Promise<T>,
  ms = 1000,
): Promise<T | undefined> {
  const tooLate = Symbol("too late");
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<typeof tooLate>((resolve) => {
    timer = setTimeout(() => resolve(tooLate), ms);
  });
  try {
    for (;;) {
      let current = asked.get(disk);
      if (current?.late) return undefined;
      if (current === undefined) {
        const answer = ask()
          .catch(() => undefined)
          .finally(() => asked.delete(disk));
        current = { question, answer, late: false };
        asked.set(disk, current);
      }
      const answer = await Promise.race([current.answer, limit]);
      if (answer === tooLate) {
        current.late = true;
        return undefined;
      }
      if (current.question === question) return answer as T | undefined;
    }
  } finally {
    clearTimeout(timer);
  }
}
