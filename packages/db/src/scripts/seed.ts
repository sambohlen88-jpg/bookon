import { LOCAL_DATABASE_URL, createDb, isLocalDatabaseUrl } from "../client";
import { seed } from "../seed";
import { seedSampleArticles } from "../news";

const url = process.env.DATABASE_URL || LOCAL_DATABASE_URL;
const handle = createDb(url);
await handle.migrate();
await seed(handle.db);
// Example news articles. Never on a hosted database.
if (isLocalDatabaseUrl(url)) await seedSampleArticles(handle.db, new Date());
await handle.close();
console.log("Seeded launch courses");
