import { migrate, pool } from './index.js';

migrate()
  .then(() => {
    console.log('database is up to date');
    return pool.end();
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
