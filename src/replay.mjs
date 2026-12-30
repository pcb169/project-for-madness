const VIEW_WIDTH = 1000;
const VIEW_HEIGHT = 680;

export function normalizeTrackSamples(samples, startTime, endTime) {
  const valid = samples
    .map((sample) => ({
      x: Number(sample.x),
      y: Number(sample.y),
      time: Date.parse(sample.date),
    }))
    .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.time))
    .sort((a, b) => a.time - b.time);

  if (valid.length < 20) {
    throw new Error("OpenF1 returned too few GPS samples to draw a reliable circuit.");
  }

  const minX = Math.min(...valid.map((point) => point.x));
  const maxX = Math.max(...valid.map((point) => point.x));
  const minY = Math.min(...valid.map((point) => point.y));
  const maxY = Math.max(...valid.map((point) => point.y));
  const width = maxX - minX;
  const height = maxY - minY;
  if (width === 0 || height === 0) {
    throw new Error("OpenF1 GPS samples do not contain a complete circuit outline.");
  }

  const padding = 44;
  const scale = Math.min((VIEW_WIDTH - padding * 2) / width, (VIEW_HEIGHT - padding * 2) / height);
  const offsetX = (VIEW_WIDTH - width * scale) / 2;
  const offsetY = (VIEW_HEIGHT - height * scale) / 2;
  const duration = endTime - startTime;

  return valid.map((point) => ({
    x: offsetX + (point.x - minX) * scale,
    y: VIEW_HEIGHT - offsetY - (point.y - minY) * scale,
    fraction: duration > 0 ? Math.max(0, Math.min(1, (point.time - startTime) / duration)) : 0,
  }));
}

export function pathFromPoints(points) {
  if (points.length === 0) return "";
  return `${points.map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(" ")} Z`;
}

export function pointAtFraction(points, fraction) {
  if (points.length === 0) return null;
  const target = Math.max(0, Math.min(1, fraction));
  let low = 0;
  let high = points.length - 1;

  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (points[middle].fraction < target) low = middle + 1;
    else high = middle;
  }

  const after = points[low];
  if (low === 0) return { x: after.x, y: after.y };
  const before = points[low - 1];
  const span = after.fraction - before.fraction;
  const blend = span > 0 ? (target - before.fraction) / span : 0;
  return {
    x: before.x + (after.x - before.x) * blend,
    y: before.y + (after.y - before.y) * blend,
  };
}

export function progressAtTime(laps, time) {
  let current = null;
  for (const lap of laps) {
    const start = Date.parse(lap.date_start);
    if (Number.isFinite(start) && start <= time) current = { lap, start };
    else if (Number.isFinite(start) && start > time) break;
  }
  if (!current) return null;

  const durationSeconds = Number(current.lap.lap_duration);
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return null;
  const fraction = Math.max(0, Math.min(1, (time - current.start) / (durationSeconds * 1000)));
  return { lap: Number(current.lap.lap_number), fraction };
}

export function positionAtTime(events, time) {
  let position = null;
  for (const event of events) {
    const eventTime = Date.parse(event.date);
    if (Number.isFinite(eventTime) && eventTime <= time) {
      const value = Number(event.position);
      position = Number.isInteger(value) && value > 0 ? value : null;
    } else if (Number.isFinite(eventTime) && eventTime > time) {
      break;
    }
  }
  return position;
}
