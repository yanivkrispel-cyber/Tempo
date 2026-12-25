/**
 * Neon operation polling and the restore drill's branch lifecycle (#181). A slow operation is an error, not
 * "done", and the drill branch is deleted whatever happens after Neon accepted it, so a failed or timed-out
 * create never leaves a `restore-drill-*` branch and its compute behind on the Free plan.
 */

/**
 * Waits until every operation is finished; throws when one fails or is still running after `tries` polls.
 * @param {(id: string) => Promise<{ status: string, action?: string }>} getOperation
 */
export async function waitForOperations(getOperation, operations, { tries = 60, delayMs = 2_000 } = {}) {
  for (const op of operations ?? []) {
    let finished = false;
    for (let attempt = 0; attempt < tries && !finished; attempt += 1) {
      const operation = await getOperation(op.id);
      if (operation.status === "finished") finished = true;
      else if (operation.status === "failed" || operation.status === "error")
        throw new Error(`operation ${op.action} ${operation.status}`);
      else await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    if (!finished) throw new Error(`operation ${op.action} still running after ${tries} checks`);
  }
}

/** Rejects on the first Ctrl+C, so the caller's own cleanup runs; a second one ends the process as usual. */
function onInterrupt(signals) {
  let stop;
  const interrupted = new Promise((_, reject) => {
    stop = () => reject(new Error("interrupted"));
  });
  interrupted.catch(() => {}); // Raced below; before that it is not an unhandled rejection.
  signals.once("SIGINT", stop);
  return { interrupted, release: () => signals.removeListener("SIGINT", stop) };
}

/**
 * Creates the branch, waits for it and runs `body` with it, deleting it afterwards unless `keep`. The wait is inside
 * the same guard, so a failed or timed-out create still deletes the branch. When the body failed and the delete
 * fails too, the body's error stays the one thrown and the delete's travels with it (#208): a cleanup error must
 * never hide why the drill failed. Ctrl+C counts as a failed body, so it deletes the branch too.
 */
export async function withBranch({ create, wait, remove, keep = false, signals = process }, body) {
  const { interrupted, release } = onInterrupt(signals);
  const run = async (created) => {
    await wait(created.operations);
    return body(created);
  };
  try {
    return await guarded(await create(), (created) => Promise.race([interrupted, run(created)]), { remove, keep });
  } finally {
    release();
  }
}

async function guarded(created, body, { remove, keep }) {
  let result;
  try {
    result = await body(created);
  } catch (error) {
    if (!keep) {
      try {
        await remove(created.branch.id);
      } catch (removeError) {
        error.cleanupError = removeError;
        error.message = `${error.message} (and deleting branch ${created.branch.id} failed: ${removeError.message})`;
      }
    }
    throw error;
  }
  if (!keep) await remove(created.branch.id);
  return result;
}
