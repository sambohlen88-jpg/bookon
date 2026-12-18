import { LOCAL_DATABASE_URL, createDb, isLocalDatabaseUrl } from "../client";
import { seed } from "../seed";
import { seedSampleArticles } from "../news";
import { seedSampleTeeSheet } from "../tee-sheet";

const url = process.env.DATABASE_URL || LOCAL_DATABASE_URL;
const handle = createDb(url);
await handle.migrate();
await seed(handle.db);
// Example news articles and a sample tee sheet club. Never on a hosted database.
if (isLocalDatabaseUrl(url)) {
  await seedSampleArticles(handle.db, new Date());
  // A made-up club with a BookOn tee sheet (Milestone 30).
  await seedSampleTeeSheet(handle.db, new Date());
}
await handle.close();
console.log("Seeded launch courses");
