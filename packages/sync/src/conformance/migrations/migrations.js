// This file is required for Expo/React Native SQLite migrations - https://orm.drizzle.team/quick-sqlite/expo

import m0000 from "./20261028182643_device/migration.sql";
import m0001 from "./20261211214728_views_from_code/migration.sql";

export default {
  migrations: {
    "20261028182643_device": m0000,
    "20261211214728_views_from_code": m0001,
  },
};
