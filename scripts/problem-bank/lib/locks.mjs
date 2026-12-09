import { mkdirSync, openSync, closeSync, unlinkSync, existsSync, writeFileSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

/**
 * Filesystem lock for the shared PROBLEM_BANK_STATE_DIR.
 * This is NOT a distributed server-side lock — it only coordinates local writers
 * sharing the same state directory.
 *
 * Active locks are never broken solely due to age. A lock may be reclaimed only when
 * the recorded owner PID is proven dead. If ownership cannot be established, fail closed.
 */
export function isProcessAlive(pid) {
  const n = Number(pid);
  if (!Number.isFinite(n) || n <= 0) return null;
  try {
    process.kill(n, 0);
    return true;
  } catch (error) {
    if (error?.code === "ESRCH") return false;
    if (error?.code === "EPERM") return true; // exists but not signalable
    return null;
  }
}

export function acquireManifestLock(lockPath, { owner = String(process.pid), allowReclaimDeadOwner = true } = {}) {
  mkdirSync(dirname(lockPath), { recursive: true });
  const payload = JSON.stringify({
    owner,
    acquiredAt: new Date().toISOString(),
    pid: process.pid,
    note: "Local filesystem lock only; not a distributed API lock.",
  });
  try {
    const fd = openSync(lockPath, "wx");
    writeFileSync(fd, payload);
    closeSync(fd);
    return { ok: true, lockPath };
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
    if (!existsSync(lockPath)) {
      return { ok: false, reason: `manifest lock raced at ${lockPath}; retry` };
    }
    let raw;
    try {
      raw = JSON.parse(readFileSync(lockPath, "utf8"));
    } catch {
      return {
        ok: false,
        reason: `manifest lock at ${lockPath} is unreadable; ownership cannot be established — remove only after confirming no importer is running`,
      };
    }
    const alive = isProcessAlive(raw.pid);
    if (alive === true) {
      return {
        ok: false,
        reason: `manifest lock held by live pid ${raw.pid} at ${lockPath} (acquired ${raw.acquiredAt}); not breaking active lock`,
      };
    }
    if (alive === false && allowReclaimDeadOwner) {
      try {
        unlinkSync(lockPath);
      } catch {
        return {
          ok: false,
          reason: `stale lock from dead pid ${raw.pid} could not be removed at ${lockPath}`,
        };
      }
      return acquireManifestLock(lockPath, { owner, allowReclaimDeadOwner: false });
    }
    return {
      ok: false,
      reason: `manifest lock ownership cannot be verified at ${lockPath}; fail closed — manual recovery required`,
    };
  }
}

export function releaseManifestLock(lockPath) {
  try {
    if (!existsSync(lockPath)) return;
    try {
      const raw = JSON.parse(readFileSync(lockPath, "utf8"));
      if (Number(raw.pid) !== process.pid) {
        // Do not delete another process's lock.
        return;
      }
    } catch {
      return;
    }
    unlinkSync(lockPath);
  } catch {
    /* ignore */
  }
}
