import { pool } from "./db.js";
import { bootstrap } from "./provision.js";
console.log(await bootstrap(pool(true), process.argv.slice(2)));
