import { appendFileSync } from 'node:fs';

/** A line for the log and, on GitHub Actions, for the run's summary page. */
export function report(line) {
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
}
