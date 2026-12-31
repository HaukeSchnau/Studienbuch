# Starts Garage with one bucket, for a server that keeps photos, and names it in the variables the
# server reads. nix/server-smoke.nix and apps/e2e/test-release.sh source it before start-release.sh.
# Everything it writes stays in the directory `$1`. It sets `bucket_pid`, which the caller kills.
free_port() { bun -e 'const s = require("net").createServer().listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close() })'; }
# Garage listens on this host only, so a fixed key for this bucket is fine.
export \
  S3_ENDPOINT=http://127.0.0.1:$(free_port) \
  S3_REGION=garage \
  S3_BUCKET=release \
  S3_PREFIX=pr-1/ \
  S3_ACCESS_KEY_ID=GK31c2f218a2e44f485b94239e \
  S3_SECRET_ACCESS_KEY=b892c0665f0ada8a4755dae98baa3b133590e11dae3bcc1f9d769d67f16c3835
mkdir -p "$1"
cat >"$1/garage.toml" <<GARAGE
metadata_dir = "$1/meta"
data_dir = "$1/data"
db_engine = "sqlite"
replication_factor = 1
rpc_bind_addr = "127.0.0.1:$(free_port)"
rpc_secret = "$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
[s3_api]
s3_region = "$S3_REGION"
api_bind_addr = "${S3_ENDPOINT#http://}"
GARAGE
GARAGE_DEFAULT_ACCESS_KEY=$S3_ACCESS_KEY_ID GARAGE_DEFAULT_SECRET_KEY=$S3_SECRET_ACCESS_KEY \
  GARAGE_DEFAULT_BUCKET=$S3_BUCKET \
  garage -c "$1/garage.toml" server --single-node --default-bucket 2>"$1/garage.log" &
bucket_pid=$!
