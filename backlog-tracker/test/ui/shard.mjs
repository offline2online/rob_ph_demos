// Which test files one part of a UI job runs (UI_SHARD=i/n). Kept apart from
// run-ui.mjs, which retries: test/ui-shards.test.js reads this, and nothing
// outside ui/ may import the retry wrapper (test/ui-retry.test.mjs).
import path from "node:path";
import { shardOf } from "../../../kanban-staff-board/test/lib/profiles.mjs";

// Too long for one part: every part runs these, and each takes its own share of its cases from UI_SHARD.
export const CASE_SHARDED = ["console-click.test.mjs"];

// The files one part runs, in list order: its share of the ordinary files, and every CASE_SHARDED one.
export function filesForShard(files, spec) {
  const cased = (f) => CASE_SHARDED.includes(path.basename(f));
  const mine = new Set(shardOf(files.filter((f) => !cased(f)), spec));
  return files.filter((f) => cased(f) || mine.has(f));
}
