#!/bin/sh
# 一键启动：物事管家后台 + 网页版（零依赖）
cd "$(dirname "$0")"
exec node server/server.js
