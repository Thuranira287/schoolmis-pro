#!/usr/bin/env bash
set -e
npm run start &
npm run electron:build
npx cap sync android
