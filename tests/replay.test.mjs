import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  normalizeTrackSamples,
  pathFromPoints,
  pointAtFraction,
  positionAtTime,
  progressAtTime,
} from "../src/replay.mjs";

const offlineRace = JSON.parse(readFileSync(new URL("../data/2025-monaco.json", import.meta.url), "utf8"));

test("bundles the actual 2025 Monaco race for offline replay", () => {
  assert.equal(offlineRace.session.session_key, 9979);
  assert.equal(offlineRace.meeting.meeting_name, "Monaco Grand Prix");
  assert.equal(offlineRace.drivers.length, 20);
  assert.equal(offlineRace.laps.length, 1423);
  assert.equal(offlineRace.positionEvents.length, 1443);
  assert.equal(offlineRace.trackSamples.length, 296);
  assert.ok(offlineRace.drivers.every((driver) =>
    /^[0-9a-f]{6}$/i.test(driver.team_colour)
    && driver.laps.length > 0
    && driver.laps[0].lap_number === 1,
  ));
  assert.match(offlineRace.sources.lapTimesAndLapPositions, /Jolpica/);
  assert.match(offlineRace.sources.gps, /OpenF1/);
});

test("normalizes measured GPS samples into a closed-scale track path", () => {
  const samples = Array.from({ length: 20 }, (_, index) => ({
    x: index,
    y: index % 2,
    date: new Date(1_000 + index * 100).toISOString(),
  }));
  const points = normalizeTrackSamples(samples, 1_000, 2_900);

  assert.equal(points.length, 20);
  assert.ok(points.every((point) => point.x >= 0 && point.x <= 1000));
  assert.ok(points.every((point) => point.y >= 0 && point.y <= 680));
  assert.equal(points[0].fraction, 0);
  assert.equal(points.at(-1).fraction, 1);
  assert.match(pathFromPoints(points), /^M.+ Z$/);
});

test("rejects incomplete or degenerate circuit GPS", () => {
  assert.throws(() => normalizeTrackSamples([], 0, 1000), /too few GPS samples/);
  const flat = Array.from({ length: 20 }, (_, index) => ({
    x: 10,
    y: 10,
    date: new Date(index).toISOString(),
  }));
  assert.throws(() => normalizeTrackSamples(flat, 0, 1000), /complete circuit outline/);
});

test("interpolates along the measured circuit samples", () => {
  const points = [{ x: 0, y: 10, fraction: 0 }, { x: 20, y: 30, fraction: 1 }];
  assert.deepEqual(pointAtFraction(points, 0.25), { x: 5, y: 15 });
  assert.deepEqual(pointAtFraction(points, 2), { x: 20, y: 30 });
});

test("derives lap progress from historical lap start and duration", () => {
  const laps = [
    { lap_number: 1, date_start: "2025-05-25T13:00:00Z", lap_duration: 80 },
    { lap_number: 2, date_start: "2025-05-25T13:01:20Z", lap_duration: 90 },
  ];

  assert.deepEqual(progressAtTime(laps, Date.parse("2025-05-25T13:00:40Z")), { lap: 1, fraction: 0.5 });
  assert.deepEqual(progressAtTime(laps, Date.parse("2025-05-25T13:02:50Z")), { lap: 2, fraction: 1 });
  assert.equal(progressAtTime(laps, Date.parse("2025-05-25T12:59:59Z")), null);
});

test("uses the most recent recorded position and leaves unknown positions unset", () => {
  const events = [
    { date: "2025-05-25T13:00:00Z", position: 4 },
    { date: "2025-05-25T13:01:00Z", position: 2 },
  ];

  assert.equal(positionAtTime(events, Date.parse("2025-05-25T13:00:30Z")), 4);
  assert.equal(positionAtTime(events, Date.parse("2025-05-25T12:59:59Z")), null);
});
