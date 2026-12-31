// This file is required for Expo/React Native SQLite migrations - https://orm.drizzle.team/quick-sqlite/expo

import m0000 from "./20261029082019_device/migration.sql";
import m0001 from "./20261029143404_sealed/migration.sql";
import m0002 from "./20261111164531_profile/migration.sql";
import m0003 from "./20261211013724_pin/migration.sql";
import m0004 from "./20261211214751_views_from_code/migration.sql";
import m0005 from "./20261212015413_kept_boxes/migration.sql";
import m0006 from "./20261212064306_earlier_commands/migration.sql";
import m0007 from "./20261212090907_rejoin_hold/migration.sql";
import m0008 from "./20261212143951_first_synced/migration.sql";
import m0009 from "./20261225082812_blobs/migration.sql";
import m0010 from "./20261225163629_replaced/migration.sql";

export default {
  migrations: {
    "20261029082019_device": m0000,
    "20261029143404_sealed": m0001,
    "20261111164531_profile": m0002,
    "20261211013724_pin": m0003,
    "20261211214751_views_from_code": m0004,
    "20261212015413_kept_boxes": m0005,
    "20261212064306_earlier_commands": m0006,
    "20261212090907_rejoin_hold": m0007,
    "20261212143951_first_synced": m0008,
    "20261225082812_blobs": m0009,
    "20261225163629_replaced": m0010,
  },
};
