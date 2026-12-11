-- Views and their indexes leave the migrations: each build makes its own at open (DeviceSchema.derived).
-- This one keeps them, so a build from before that still finds every view it reads.
SELECT 1;
