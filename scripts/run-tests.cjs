const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const testRoot = path.resolve("tests");

function discoverTests(directory) {
    return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const fullPath = path.join(directory, entry.name);

        if (entry.isDirectory()) {
            return discoverTests(fullPath);
        }

        return /\.test\.(js|mjs)$/.test(entry.name) ? [fullPath] : [];
    });
}

const testFiles = discoverTests(testRoot);

if (testFiles.length === 0) {
    console.error("No test files found.");
    process.exit(1);
}

console.log(`Discovered ${testFiles.length} test files.`);

const result = spawnSync(
    process.execPath,
    ["--test", ...testFiles],
    { stdio: "inherit" }
);

if (result.error) {
    console.error(result.error);
    process.exit(1);
}

process.exit(result.status ?? 1);
