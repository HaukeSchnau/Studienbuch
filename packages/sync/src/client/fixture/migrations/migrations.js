// This file is required for Expo/React Native SQLite migrations - https://orm.drizzle.team/quick-sqlite/expo

import m0000 from "./20261029054754_device/migration.sql";
import m0001 from "./20261029055817_settled/migration.sql";
import m0002 from "./20261029064743_replay_due/migration.sql";
import m0003 from "./20261029082106_comment/migration.sql";
import m0004 from "./20261029143337_sealed/migration.sql";
import m0005 from "./20261211002758_pin/migration.sql";
import m0006 from "./20261211214750_views_from_code/migration.sql";
import m0007 from "./20261212015412_kept_boxes/migration.sql";
import m0008 from "./20261212064304_earlier_commands/migration.sql";
import m0009 from "./20261212090906_rejoin_hold/migration.sql";
import m0010 from "./20261212143950_first_synced/migration.sql";
import m0011 from "./20261225082811_blobs/migration.sql";
import m0012 from "./20261225163628_replaced/migration.sql";

export default {
  migrations: {
    "20261029054754_device": m0000,
    "20261029055817_settled": m0001,
    "20261029064743_replay_due": m0002,
    "20261029082106_comment": m0003,
    "20261029143337_sealed": m0004,
    "20261211002758_pin": m0005,
    "20261211214750_views_from_code": m0006,
    "20261212015412_kept_boxes": m0007,
    "20261212064304_earlier_commands": m0008,
    "20261212090906_rejoin_hold": m0009,
    "20261212143950_first_synced": m0010,
    "20261225082811_blobs": m0011,
    "20261225163628_replaced": m0012,
  },
};
