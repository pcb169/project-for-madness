import {
  normalizeTrackSamples,
  pathFromPoints,
  pointAtFraction,
  positionAtTime,
  progressAtTime,
} from "./replay.mjs";

const API = "https://api.openf1.org/v1";
const MIN_SEASON = 2023;
const DEFAULT_SEASON = 2025;
const REPLAY_SPEEDS = [10, 20, 40];
const SVG_NS = "http://www.w3.org/2000/svg";

const elements = {
  title: document.querySelector("#event-title"),
  year: document.querySelector("#event-year"),
  circuit: document.querySelector("#circuit-name"),
  season: document.querySelector("#season-select"),
  event: document.querySelector("#event-select"),
  previous: document.querySelector("#previous-event"),
  next: document.querySelector("#next-event"),
  activityToggle: document.querySelector("#activity-toggle"),
  activityClose: document.querySelector("#activity-close"),
  activityCurrent: document.querySelector("#activity-current"),
  activityFeed: document.querySelector("#activity-feed"),
  activitySource: document.querySelector("#activity-source"),
  offlineSource: document.querySelector("#offline-source"),
  onlineSource: document.querySelector("#online-source"),
  trackHalo: document.querySelector("#track-halo"),
  trackLine: document.querySelector("#track-line"),
  startLine: document.querySelector("#start-line"),
  markers: document.querySelector("#markers"),
  status: document.querySelector("#status-message"),
  lap: document.querySelector("#lap-readout"),
  clock: document.querySelector("#race-clock"),
  play: document.querySelector("#play-toggle"),
  speed: document.querySelector("#speed-toggle"),
  timeline: document.querySelector("#timeline"),
};

let meetings = [];
let selectedMeeting = null;
let drivers = [];
let trackPoints = [];
let raceStart = 0;
let raceEnd = 0;
let raceTime = 0;
let lastFrame = 0;
let speedIndex = 1;
let playing = true;
let animationFrame = 0;
let requestId = 0;
let eventController = null;
let positionEvents = new Map();
let lastActivityLap = 0;
let offlineBundlePromise = null;

function endpoint(path, query = {}) {
  const parameters = new URLSearchParams(query);
  return `${API}/${path}?${parameters.toString()}`;
}

async function fetchJson(url, signal) {
  const response = await fetch(url, { signal, headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(`OpenF1 returned HTTP ${response.status}.`);
  const data = await response.json();
  if (!Array.isArray(data)) throw new Error("OpenF1 returned an unexpected data format.");
  return data;
}

async function loadOfflineBundle() {
  if (!offlineBundlePromise) {
    offlineBundlePromise = (async () => {
      const response = await fetch("./data/2025-monaco.json");
      if (!response.ok) throw new Error(`Local Monaco bundle returned HTTP ${response.status}.`);
      const bundle = await response.json();
      if (bundle.schemaVersion !== 1
        || bundle.session?.session_key !== 9979
        || bundle.drivers?.length !== 20
        || bundle.laps?.length < 1000
        || bundle.trackSamples?.length < 20) {
        throw new Error("The bundled Monaco replay data is incomplete or invalid.");
      }
      return bundle;
    })().catch((error) => {
      offlineBundlePromise = null;
      throw error;
    });
  }
  return offlineBundlePromise;
}

function setStatus(message) {
  elements.status.textContent = message;
}

function logActivity(message, kind = "info") {
  elements.activityCurrent.textContent = message;
  const item = document.createElement("li");
  item.className = "activity-item";
  item.dataset.kind = kind;
  const time = document.createElement("time");
  time.className = "activity-time";
  time.dateTime = new Date().toISOString();
  time.textContent = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const detail = document.createElement("span");
  detail.textContent = message;
  item.append(time, detail);
  elements.activityFeed.prepend(item);
  while (elements.activityFeed.children.length > 12) {
    elements.activityFeed.lastElementChild.remove();
  }
}

function setActivityOpen(open) {
  document.querySelector(".screen").classList.toggle("activity-open", open);
  elements.activityToggle.setAttribute("aria-expanded", String(open));
}

function setReplayEnabled(enabled) {
  elements.play.disabled = !enabled;
  elements.speed.disabled = !enabled;
  elements.timeline.disabled = !enabled;
}

function setPlaying(value) {
  playing = value;
  elements.play.textContent = playing ? "Ⅱ" : "▶";
  elements.play.setAttribute("aria-label", playing ? "Pause replay" : "Play replay");
  elements.play.title = playing ? "Pause replay" : "Play replay";
}

function clearTrack() {
  trackPoints = [];
  drivers = [];
  positionEvents = new Map();
  elements.trackHalo.setAttribute("d", "");
  elements.trackLine.setAttribute("d", "");
  elements.startLine.setAttribute("d", "");
  elements.markers.replaceChildren();
  elements.lap.textContent = "LAP — / —";
  elements.clock.textContent = "Historical timing";
  elements.timeline.value = "0";
  setReplayEnabled(false);
}

function seasonYears() {
  const lastSeason = new Date().getUTCFullYear();
  return Array.from({ length: lastSeason - MIN_SEASON + 1 }, (_, index) => lastSeason - index);
}

async function showOfflineMonaco(expectedRequestId) {
  const bundle = await loadOfflineBundle();
  if (expectedRequestId !== requestId) return;

  const entry = { session: bundle.session, meeting: bundle.meeting, offline: true };
  meetings = [entry];
  const option = document.createElement("option");
  option.value = String(entry.session.meeting_key);
  option.textContent = `${entry.meeting.meeting_name} · ${entry.meeting.circuit_short_name}`;
  elements.event.replaceChildren(option);
  elements.event.value = String(entry.session.meeting_key);
  elements.event.disabled = false;
  syncNavigation();
  logActivity("Using the bundled 2025 Monaco race data from disk.", "success");
  await loadEvent(entry);
}

async function loadDefaultOfflineRace() {
  const thisRequest = ++requestId;
  eventController?.abort();
  clearTrack();
  elements.season.value = String(DEFAULT_SEASON);
  elements.event.disabled = true;
  setStatus("Loading bundled Monaco replay…");
  logActivity("Opening the bundled 2025 Monaco replay.");
  try {
    await showOfflineMonaco(thisRequest);
  } catch (error) {
    if (thisRequest !== requestId) return;
    setStatus(`Bundled replay unavailable. ${error.message}`);
    logActivity(`Local race data could not load: ${error.message}`, "error");
  }
}

async function loadSeason(year, desiredMeetingKey = null) {
  const controller = new AbortController();
  const thisRequest = ++requestId;
  eventController?.abort();
  eventController = controller;
  selectedMeeting = null;
  clearTrack();
  setStatus(`Loading ${year} race calendar…`);
  logActivity(`Looking up the ${year} race calendar.`);
  elements.season.value = String(year);
  elements.event.disabled = true;

  try {
    const [sessions, seasonMeetings] = await Promise.all([
      fetchJson(endpoint("sessions", { year, session_name: "Race" }), controller.signal),
      fetchJson(endpoint("meetings", { year }), controller.signal),
    ]);
    if (thisRequest !== requestId) return;

    const meetingByKey = new Map(seasonMeetings.map((meeting) => [meeting.meeting_key, meeting]));
    meetings = sessions
      .filter((session) => session.session_name === "Race"
        && !session.is_cancelled
        && Date.parse(session.date_end) <= Date.now())
      .map((session) => {
        const meeting = meetingByKey.get(session.meeting_key);
        return meeting ? { session, meeting, offline: session.session_key === 9979 } : null;
      })
      .filter((entry) => entry.meeting)
      .sort((a, b) => Date.parse(a.session.date_start) - Date.parse(b.session.date_start));

    if (meetings.length === 0) throw new Error(`No completed Grand Prix races were found for ${year}.`);
    logActivity(`Found ${meetings.length} completed races in ${year}.`, "success");
    elements.event.replaceChildren(...meetings.map(({ session, meeting }) => {
      const option = document.createElement("option");
      option.value = String(session.meeting_key);
      option.textContent = `${meeting.meeting_name} · ${meeting.circuit_short_name}`;
      return option;
    }));

    const initial = meetings.find(({ session, meeting }) =>
      session.meeting_key === Number(desiredMeetingKey)
      || (desiredMeetingKey === null && year === DEFAULT_SEASON && meeting.country_name === "Monaco"),
    ) ?? meetings[0];
    elements.event.value = String(initial.session.meeting_key);
    elements.event.disabled = false;
    syncNavigation();
    await loadEvent(initial);
  } catch (error) {
    if (error.name === "AbortError" || thisRequest !== requestId) return;
    if (Number(year) === DEFAULT_SEASON) {
      try {
        await showOfflineMonaco(thisRequest);
        return;
      } catch (offlineError) {
        error = new Error(`${error.message} Local Monaco fallback also failed: ${offlineError.message}`);
        logActivity(`The bundled Monaco fallback failed: ${offlineError.message}`, "error");
      }
    }
    clearTrack();
    setStatus(`Race calendar unavailable. ${error.message} Check the network and try another season.`);
    logActivity(`Calendar lookup failed: ${error.message}`, "error");
  }
}

function syncNavigation() {
  const index = meetings.findIndex(({ session }) => session.meeting_key === selectedMeeting?.session.meeting_key);
  elements.previous.disabled = index <= 0;
  elements.next.disabled = index < 0 || index >= meetings.length - 1;
}

function makeDriverMarker(driver) {
  const circle = document.createElementNS(SVG_NS, "circle");
  circle.setAttribute("r", "7");
  circle.setAttribute("class", "driver-marker");
  circle.setAttribute("fill", /^[0-9a-f]{6}$/i.test(driver.team_colour ?? "") ? `#${driver.team_colour}` : "#d9dee4");
  circle.dataset.driver = String(driver.driver_number);
  const title = document.createElementNS(SVG_NS, "title");
  circle.append(title);
  return circle;
}

function chooseTrackLap(laps) {
  return laps.find((lap) => !lap.is_pit_out_lap && Number(lap.lap_duration) >= 50 && Number(lap.lap_duration) <= 180)
    ?? laps.find((lap) => Number(lap.lap_duration) >= 50 && Number(lap.lap_duration) <= 180);
}

async function loadEvent(entry) {
  const thisRequest = ++requestId;
  eventController?.abort();
  const controller = new AbortController();
  eventController = controller;
  selectedMeeting = entry;
  clearTrack();
  syncNavigation();
  const { session, meeting } = entry;
  elements.title.textContent = meeting.meeting_name;
  elements.year.textContent = String(session.year);
  elements.circuit.textContent = meeting.circuit_short_name;
  setStatus("Loading historical timing and circuit GPS…");
  logActivity(`Loading ${meeting.meeting_name} ${session.year} race data.`);
  elements.activitySource.textContent = entry.offline
    ? "Bundled race data · Jolpica + OpenF1"
    : "Live race data · OpenF1";
  elements.offlineSource.hidden = !entry.offline;
  elements.onlineSource.hidden = Boolean(entry.offline);

  try {
    let bundle = null;
    let driverData;
    let lapData;
    let rawPositions;
    let samples;
    let trackLap;
    if (entry.offline) {
      bundle = await loadOfflineBundle();
      driverData = bundle.drivers;
      lapData = bundle.laps;
      rawPositions = bundle.positionEvents;
      samples = bundle.trackSamples;
      trackLap = bundle.trackLap;
      logActivity(`Loaded ${lapData.length} lap records and ${rawPositions.length} grid/lap positions from disk.`, "success");
    } else {
      [driverData, lapData, rawPositions] = await Promise.all([
        fetchJson(endpoint("drivers", { session_key: session.session_key }), controller.signal),
        fetchJson(endpoint("laps", { session_key: session.session_key }), controller.signal),
        fetchJson(endpoint("position", { session_key: session.session_key }), controller.signal),
      ]);
    }
    if (thisRequest !== requestId) return;
    if (!bundle) {
      logActivity(`Received ${driverData.length} driver profiles, ${lapData.length} lap records, and ${rawPositions.length} position updates.`, "success");
    }

    const validLaps = lapData.filter((lap) => Number.isFinite(Date.parse(lap.date_start)));
    if (driverData.length === 0 || validLaps.length === 0) {
      throw new Error("This race has no usable driver or lap timing records.");
    }
    const lapsByDriver = new Map();
    for (const lap of validLaps) {
      if (!lapsByDriver.has(lap.driver_number)) lapsByDriver.set(lap.driver_number, []);
      lapsByDriver.get(lap.driver_number).push(lap);
    }

    drivers = driverData
      .filter((driver) => lapsByDriver.has(driver.driver_number))
      .map((driver) => ({
        ...driver,
        laps: lapsByDriver.get(driver.driver_number).sort((a, b) => Date.parse(a.date_start) - Date.parse(b.date_start)),
        marker: makeDriverMarker(driver),
      }));
    if (drivers.length === 0) throw new Error("No participating drivers have recorded lap timing.");

    raceStart = Math.min(...validLaps.map((lap) => Date.parse(lap.date_start)));
    raceEnd = Math.max(...validLaps.map((lap) => {
      const duration = Number(lap.lap_duration);
      return Date.parse(lap.date_start) + (Number.isFinite(duration) && duration > 0 ? duration * 1000 : 0);
    }));
    if (!Number.isFinite(raceStart) || !Number.isFinite(raceEnd) || raceEnd <= raceStart) {
      throw new Error("The race timing records have an invalid time range.");
    }

    positionEvents = new Map();
    for (const event of rawPositions
      .filter((item) => Date.parse(item.date) >= raceStart)
      .sort((a, b) => Date.parse(a.date) - Date.parse(b.date))) {
      if (!positionEvents.has(event.driver_number)) positionEvents.set(event.driver_number, []);
      positionEvents.get(event.driver_number).push(event);
    }

    let trackStart;
    let trackEnd;
    if (bundle) {
      trackStart = Date.parse(trackLap.date_start);
      trackEnd = trackStart + Number(trackLap.lap_duration) * 1000;
    } else {
      const trackDriver = drivers.find((driver) => chooseTrackLap(driver.laps));
      trackLap = chooseTrackLap(trackDriver?.laps ?? []);
      if (!trackDriver || !trackLap) throw new Error("No clean lap is available to trace the circuit from GPS.");
      logActivity(`Tracing the ${meeting.circuit_short_name} circuit from race GPS.`);
      trackStart = Date.parse(trackLap.date_start);
      trackEnd = trackStart + Number(trackLap.lap_duration) * 1000;
      samples = await fetchJson(endpoint("location", {
        session_key: session.session_key,
        driver_number: trackDriver.driver_number,
        "date>": new Date(trackStart - 1000).toISOString(),
        "date<": new Date(trackEnd + 1000).toISOString(),
      }), controller.signal);
      if (thisRequest !== requestId) return;
    }

    trackPoints = normalizeTrackSamples(samples, trackStart, trackEnd);
    logActivity(`Circuit traced from ${trackPoints.length} GPS samples.`, "success");
    const path = pathFromPoints(trackPoints);
    elements.trackHalo.setAttribute("d", path);
    elements.trackLine.setAttribute("d", path);
    const startPoint = trackPoints[0];
    const nextPoint = trackPoints[1];
    const tangentX = nextPoint.x - startPoint.x;
    const tangentY = nextPoint.y - startPoint.y;
    const tangentLength = Math.hypot(tangentX, tangentY) || 1;
    const acrossX = (-tangentY / tangentLength) * 9;
    const acrossY = (tangentX / tangentLength) * 9;
    elements.startLine.setAttribute(
      "d",
      `M${startPoint.x - acrossX},${startPoint.y - acrossY} L${startPoint.x + acrossX},${startPoint.y + acrossY}`,
    );
    elements.markers.replaceChildren(...drivers.map((driver) => driver.marker));

    raceTime = raceStart;
    lastFrame = 0;
    lastActivityLap = 0;
    elements.timeline.value = "0";
    elements.timeline.disabled = false;
    elements.play.disabled = false;
    elements.speed.disabled = false;
    setStatus("");
    setPlaying(true);
    elements.clock.textContent = "Race replay";
    logActivity(`Replay started at ${REPLAY_SPEEDS[speedIndex]}× speed.`, "success");
    updateReplay();
    cancelAnimationFrame(animationFrame);
    animationFrame = requestAnimationFrame(animate);
  } catch (error) {
    if (error.name === "AbortError" || thisRequest !== requestId) return;
    clearTrack();
    setStatus(`Replay unavailable. ${error.message} Check your internet connection or choose another Grand Prix.`);
    logActivity(`Replay could not load: ${error.message}`, "error");
  }
}

function updateReplay() {
  if (trackPoints.length === 0) return;

  const elapsed = Math.max(0, raceTime - raceStart);
  const total = raceEnd - raceStart;
  elements.timeline.value = String(Math.round((elapsed / total) * 1000));

  let maxLap = 0;
  for (const driver of drivers) {
    const progress = progressAtTime(driver.laps, raceTime);
    if (!progress) {
      driver.marker.setAttribute("visibility", "hidden");
      continue;
    }
    maxLap = Math.max(maxLap, progress.lap);
    const point = pointAtFraction(trackPoints, progress.fraction);
    if (!point) continue;
    driver.marker.setAttribute("visibility", "visible");
    driver.marker.setAttribute("cx", point.x.toFixed(2));
    driver.marker.setAttribute("cy", point.y.toFixed(2));
    const position = positionAtTime(positionEvents.get(driver.driver_number) ?? [], raceTime);
    driver.marker.firstElementChild.textContent = `${driver.full_name}, ${driver.team_name}${position ? `, position ${position}` : ""}`;
  }

  const totalLaps = Math.max(...drivers.map((driver) => driver.laps.at(-1)?.lap_number ?? 0));
  elements.lap.textContent = `LAP ${String(maxLap).padStart(2, "0")} / ${String(totalLaps).padStart(2, "0")}`;
  elements.clock.textContent = new Date(raceTime).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", timeZone: "UTC", timeZoneName: "short" });
  if (maxLap > 0 && maxLap !== lastActivityLap) {
    lastActivityLap = maxLap;
    logActivity(`Replay reached lap ${maxLap} of ${totalLaps}.`);
  }
}

function animate(now) {
  if (playing && raceEnd > raceStart) {
    if (lastFrame) {
      raceTime += (now - lastFrame) * REPLAY_SPEEDS[speedIndex];
      if (raceTime > raceEnd) raceTime = raceStart + ((raceTime - raceStart) % (raceEnd - raceStart));
    }
    lastFrame = now;
  } else {
    lastFrame = 0;
  }
  updateReplay();
  animationFrame = requestAnimationFrame(animate);
}

elements.season.replaceChildren(...seasonYears().map((year) => {
  const option = document.createElement("option");
  option.value = String(year);
  option.textContent = String(year);
  return option;
}));
elements.season.value = String(DEFAULT_SEASON);
elements.season.addEventListener("change", () => loadSeason(Number(elements.season.value)));
elements.event.addEventListener("change", () => {
  const entry = meetings.find(({ session }) => session.meeting_key === Number(elements.event.value));
  if (entry) loadEvent(entry);
});
elements.previous.addEventListener("click", () => {
  const index = meetings.findIndex(({ session }) => session.meeting_key === selectedMeeting?.session.meeting_key);
  if (index > 0) {
    const entry = meetings[index - 1];
    elements.event.value = String(entry.session.meeting_key);
    loadEvent(entry);
  }
});
elements.next.addEventListener("click", () => {
  const index = meetings.findIndex(({ session }) => session.meeting_key === selectedMeeting?.session.meeting_key);
  if (index >= 0 && index < meetings.length - 1) {
    const entry = meetings[index + 1];
    elements.event.value = String(entry.session.meeting_key);
    loadEvent(entry);
  }
});
elements.activityToggle.addEventListener("click", () => {
  setActivityOpen(elements.activityToggle.getAttribute("aria-expanded") !== "true");
});
elements.activityClose.addEventListener("click", () => setActivityOpen(false));
elements.play.addEventListener("click", () => {
  setPlaying(!playing);
  lastFrame = 0;
  logActivity(playing ? "Replay resumed." : "Replay paused.");
});
elements.speed.addEventListener("click", () => {
  speedIndex = (speedIndex + 1) % REPLAY_SPEEDS.length;
  elements.speed.textContent = `${REPLAY_SPEEDS[speedIndex]}×`;
  logActivity(`Replay speed set to ${REPLAY_SPEEDS[speedIndex]}×.`);
});
elements.timeline.addEventListener("input", () => {
  if (raceEnd <= raceStart) return;
  raceTime = raceStart + ((raceEnd - raceStart) * Number(elements.timeline.value)) / 1000;
  lastFrame = 0;
  updateReplay();
});
elements.timeline.addEventListener("change", () => {
  const currentLap = Math.max(...drivers.map((driver) => progressAtTime(driver.laps, raceTime)?.lap ?? 0));
  logActivity(`Jumped to lap ${currentLap}.`);
});
window.addEventListener("keydown", (event) => {
  if (event.code === "Space" && event.target instanceof HTMLElement && !["BUTTON", "SELECT", "INPUT"].includes(event.target.tagName)) {
    event.preventDefault();
    setPlaying(!playing);
    lastFrame = 0;
  }
});

loadDefaultOfflineRace();
