/** Fixtures for DB tests of links into Compass: habits, milestones and shelf items for one user. */
import { and, eq } from "drizzle-orm";

export async function compassFixtures(userId) {
  const compass = await import("@/server/services/compass");
  const links = await import("@/server/services/reading-links");
  const shelves = await import("@/server/services/shelves-write");
  const schema = await import("@/lib/schema");
  const { addDays, localDay } = await import("@/lib/compass/dates.ts");
  const db = await (await import("@/lib/db.server")).getDb();
  // No compass_settings row, so the service's clock is UTC.
  const today = localDay("UTC");
  const { compassLogContributions: contributions, compassLogs, compassMilestones } = schema;

  return {
    db,
    schema,
    compass,
    links,
    shelves,
    today,
    day: (back) => addDays(today, -back),

    async habit(name = "Habit", input = {}) {
      const res = await compass.createHabit(userId, {
        name,
        goalId: null,
        kind: "check",
        schedule: { rule: "daily" },
        startedOn: addDays(today, -30),
        ...input,
      });
      return res.id;
    },
    /** A goal with one open milestone; returns the milestone's id. */
    async milestone(title = "Milestone") {
      const goal = await compass.createGoal(userId, {
        name: `Goal for ${title}`,
        color: "persimmon",
        milestones: [{ title, weight: "M" }],
      });
      const [row] = await db
        .select()
        .from(compassMilestones)
        .where(eq(compassMilestones.goalId, goal.id));
      return { id: row.id, goalId: goal.id, title };
    },
    async milestoneDone(id) {
      const [row] = await db.select().from(compassMilestones).where(eq(compassMilestones.id, id));
      return !!row.doneAt;
    },
    async item(type, title, metadata = {}, status = "to_try") {
      return (await shelves.addShelfItem(userId, { type, title, metadata, status })).id;
    },
    link: (sourceType, sourceId, targetType, targetId, mode = "ask") =>
      links.createLink(userId, { sourceType, sourceId, targetType, targetId, mode }),

    /** What a link has recorded, oldest day first. */
    async recorded(linkId) {
      const rows = await db.select().from(contributions).where(eq(contributions.linkId, linkId));
      return rows
        .sort((a, b) => (a.day < b.day ? -1 : 1))
        .map(({ day, amount, unit, counted, label }) => ({ day, amount, unit, counted, label }));
    },
    async manual(habitId, day = today) {
      const rows = await db
        .select()
        .from(compassLogs)
        .where(and(eq(compassLogs.habitId, habitId), eq(compassLogs.day, day)));
      return rows[0]?.value ?? null;
    },
    /** Whether Compass shows the habit done that day, and whether it was automatic. */
    async tick(habitId, day = today) {
      const { logs } = await compass.getCompass(userId);
      const log = logs.find((l) => l.habitId === habitId && l.day === day);
      return log ? (log.auto ? "auto" : "manual") : null;
    },
  };
}
