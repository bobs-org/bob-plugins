"use strict";

const test = require("node:test");
const { selfTest } = require("./obsidian-task-headline-e2e.cjs");

test("the task headline harness passes its offline self-test", () => selfTest());
