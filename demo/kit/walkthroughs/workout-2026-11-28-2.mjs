// Walkthrough for prototype #74 (scout proposal workout-2026-11-28-2): one page per exercise.
// The preview fixture has a single logged squat session, so setup pushes four earlier demo-only squat
// sessions (September to mid-October) through the API's sync push as the fixture lifter, then reloads so
// the app pulls them like any synced data. The fixture itself is unchanged.
// The run starts GZCLP from New workout, opens Squat's History and reads the page back from the screen.

const DEMO_SESSIONS = [
  { date: "2026-09-21", weight: 135, amrap: 8 },
  { date: "2026-09-28", weight: 140, amrap: 7 },
  { date: "2026-10-05", weight: 145, amrap: 6, notes: "Knees drifted in on the last reps." },
  { date: "2026-10-12", weight: 150, amrap: 4, notes: "Grindy. Brace harder before the descent." },
];

function demoSession({ date, weight, amrap, notes }) {
  const t = (m) => `${date}T17:${String(30 + m).padStart(2, "0")}:00.000Z`;
  const sets = [1, 2, 3, 4, 5].map((n) => ({
    id: `demo-${date}-${n}`, setNumber: n, weight, reps: n === 5 ? amrap : 3, isWarmup: false,
    ...(n === 5 ? { isAmrap: true } : {}), timestamp: t(n * 4),
  }));
  return {
    id: `demo-session-${date}`, programId: "fixture-gzclp", date, status: "completed", workoutDay: 1,
    startTime: t(0), endTime: t(25), duration: 25,
    activities: [{ activityId: "squat", trackingType: "sets-reps-weight", sets, ...(notes ? { notes } : {}) }],
  };
}

export default {
  query: "",
  setup: async ({ page }) => {
    const changes = DEMO_SESSIONS.map((s) => ({
      key: `sessions:${s.date}:fixture-gzclp`, value: demoSession(s),
      updatedAt: `${s.date}T18:00:00.000Z`, version: 0, deleted: false,
    }));
    const result = await page.evaluate(async (body) => {
      const r = await fetch("/api/sync/push", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${localStorage.getItem("__auth_token")}` },
        body: JSON.stringify({ changes: body }),
      });
      return r.ok ? (await r.json()).results.map((x) => x.status) : [`HTTP ${r.status}`];
    }, changes);
    if (!result.every((s) => s === "ok")) throw new Error(`Pushing the demo squat history failed: ${result.join(", ")}`);
    await page.reload();
    await page.getByText("New workout").waitFor({ timeout: 15000 });
    // The first sync after the reload pulls the pushed sessions; give it a moment
    await page.waitForTimeout(3000);
    await page.evaluate(() => window.scrollTo(0, 0));
  },
  // Beats on the 40 s clock: start (0), squat card (7), open history (12), the list (17), the line (25),
  // back to the workout (33)
  run: async ({ page, demo }) => {
    await demo.say("The lifter has five squat sessions logged since September.");
    await demo.at(4);
    await demo.tap("text=New workout");
    await demo.wait(900);
    await demo.tap('[aria-label="Start GZCLP now"]');
    await page.getByRole("button", { name: /^Log Set/ }).waitFor();
    await demo.at(7);
    await demo.say("In the workout, Squat now has a History button.");
    await demo.at(12);
    await demo.tap('[aria-label="Squat history"]');
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    const rows = dialog.getByRole("list", { name: "Sessions" }).locator("li");
    const count = await rows.count();
    await demo.at(14);
    await demo.say(`${count} sessions, newest first: the weight, every set's reps, and that day's notes.`);
    await demo.at(22);
    await dialog.locator('[aria-label="Sessions"]').scrollIntoViewIfNeeded().catch(() => {});
    const first = (await rows.nth(0).innerText().catch(() => "")).split("\n")[1] || "";
    const m = first.match(/([\d.]+) lbs: (.*)/);
    await demo.say(m
      ? `The line shows top weight climbing to ${m[1]} pounds, and the notes show where it got hard.`
      : "The line shows the top weight of each session over time.");
    await demo.at(33);
    await demo.say("Close it, and the set is ready to log.");
    await demo.tap('[aria-label="Close history"]');
  },
};
