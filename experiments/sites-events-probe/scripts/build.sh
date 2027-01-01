#!/bin/sh
set -eu
mkdir -p dist/server dist/.openai dist/drizzle
cp worker/index.js dist/server/index.js
# Real Sites registration writes .openai/hosting.json. Do not invent its ID here.
if [ -f .openai/hosting.json ]; then
  cp .openai/hosting.json dist/.openai/hosting.json
else
  cp .openai/hosting.template.json dist/.openai/hosting.json
fi
cp drizzle/*.sql dist/drizzle/
node --check worker/index.js
