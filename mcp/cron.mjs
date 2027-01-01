// Starts the daily update on time. GitHub runs its own schedule hours late, so a cron trigger of the Worker asks for
// the run instead. Without the secret nothing happens, and the schedule in the workflow does the job as before.
export async function startUpdate(env, send = fetch) {
  if (!env.GITHUB_DISPATCH_TOKEN) {
    console.warn('GITHUB_DISPATCH_TOKEN is not set, the update waits for the schedule of GitHub.');
    return false;
  }
  const res = await send(`https://api.github.com/repos/${env.GITHUB_REPO}/actions/workflows/pipeline.yml/dispatches`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env.GITHUB_DISPATCH_TOKEN}`,
      accept: 'application/vnd.github+json',
      // GitHub rejects requests without one.
      'user-agent': 'agenthub-cron',
    },
    body: JSON.stringify({ ref: 'main' }),
    signal: AbortSignal.timeout(20000),
  });
  // Thrown, so that Cloudflare counts the cron run as failed.
  if (!res.ok) throw new Error(`GitHub did not start the update: HTTP ${res.status}`);
  return true;
}
