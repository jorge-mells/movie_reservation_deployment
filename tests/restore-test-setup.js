// k6 script: seed the API with realistic data for backup/restore tests, or verify it after a restore.
//
// Seed (writes seed-manifest.json):
//   k6 run -e ADMIN_USER=... -e ADMIN_PASSWORD=... tests/seed.js
// Verify after a restore (reads the manifest):
//   k6 run -e MODE=verify tests/seed.js
//
// Optional: -e BASE_URL=https://api.jorgemells.com (default) -e MANIFEST=path -e RUN_ID=label
// Sizes:    -e THEATERS=3 -e SEATS=50 -e MOVIES=10 -e SHOWTIMES=3 -e USERS=30 -e RESERVATIONS=200
//
// The manifest holds the canary user's password (a throwaway test account). Don't commit it.

import http from 'k6/http';
import { check, fail } from 'k6';
import crypto from 'k6/crypto';
import encoding from 'k6/encoding';

const MODE = __ENV.MODE || 'seed';
const BASE_URL = (__ENV.BASE_URL || 'https://api.jorgemells.com').replace(/\/$/, '');
const MANIFEST = __ENV.MANIFEST || 'seed-manifest.json';
const RUN_ID = __ENV.RUN_ID || new Date().toISOString().replace(/[-:.]/g, '').slice(0, 15) + 'Z';
const PREFIX = `seed-${RUN_ID}`;

const THEATERS = Number(__ENV.THEATERS || 3);
const SEATS = Number(__ENV.SEATS || 50);
const MOVIES = Number(__ENV.MOVIES || 10);
const SHOWTIMES = Number(__ENV.SHOWTIMES || 3);
const USERS = Number(__ENV.USERS || 30);
const RESERVATIONS = Number(__ENV.RESERVATIONS || 200);

const GENRES = ['Action', 'Comedy', 'Drama', 'Horror', 'Sci-Fi', 'Animation', 'Documentary'];
const SHOWTIME_MS = 2 * 60 * 60 * 1000;
const GAP_MS = 30 * 60 * 1000;

// open() only works in the init context, so read the manifest here for verify mode
const manifestIn = MODE === 'verify' ? JSON.parse(open(MANIFEST)) : null;

export const options = {
  vus: 1,
  iterations: 1,
  setupTimeout: '10m',
  thresholds: { checks: ['rate==1'] }, // any failed verify check fails the run
};

// ---------- helpers ----------

const isOk = (res) => res.status >= 200 && res.status < 300;
const pick = (list) => list[Math.floor(Math.random() * list.length)];

function json(token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return { headers };
}

function must(res, what) {
  if (!isOk(res)) fail(`${what} failed: HTTP ${res.status} ${String(res.body).slice(0, 200)}`);
  return res.json();
}

// Sends requests in parallel batches, so creating hundreds of records doesn't take forever.
function inBatches(requests, what, size = 20) {
  const results = [];
  for (let i = 0; i < requests.length; i += size) {
    http.batch(requests.slice(i, i + size)).forEach((res) => results.push(must(res, what)));
  }
  return results;
}

// random enough to pass the API's password strength check
const strongPassword = () => encoding.b64encode(crypto.randomBytes(18), 'rawurl');

function login(path, username, password) {
  return must(http.post(`${BASE_URL}${path}`, { username, password }), `login as ${username}`).access_token;
}

// ---------- seed ----------

function seed() {
  if (!__ENV.ADMIN_USER || !__ENV.ADMIN_PASSWORD) fail('ADMIN_USER and ADMIN_PASSWORD must be set');
  const admin = json(login('/admin/login', __ENV.ADMIN_USER, __ENV.ADMIN_PASSWORD));
  console.log(`run id: ${RUN_ID}`);

  // theaters and their seats
  const theaters = {}; // theater id -> seat ids
  for (let t = 0; t < THEATERS; t++) {
    const theater = must(http.post(`${BASE_URL}/admin/theaters`, JSON.stringify({ name: `${PREFIX}-theater-${t}` }), admin), `create theater ${t}`);
    const seats = must(http.post(`${BASE_URL}/admin/theaters/${theater.id}/seats`, JSON.stringify({ num_seats: SEATS }), admin), 'create seats');
    theaters[theater.id] = seats.map((s) => s.id);
  }
  const theaterIds = Object.keys(theaters).map(Number);

  // movies, each with two genres (the API creates genres on the fly)
  const genreNames = GENRES.map((g) => `${PREFIX}-${g}`);
  const movies = inBatches(
    Array.from({ length: MOVIES }, (_, m) => [
      'POST',
      `${BASE_URL}/admin/movies`,
      JSON.stringify({
        name: `${PREFIX}-movie-${m}`,
        description: `Seed movie ${m} for backup tests.`,
        genre_names: [genreNames[m % GENRES.length], genreNames[(m + 1) % GENRES.length]],
      }),
      admin,
    ]),
    'create movie',
    5,
  );

  // showtimes: back-to-back slots per theater from tomorrow 10:00 UTC, so they never overlap.
  // Created one at a time because the API checks overlaps per theater.
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 1);
  start.setUTCHours(10, 0, 0, 0);
  const nextSlot = Object.fromEntries(theaterIds.map((id) => [id, start.getTime()]));
  const showtimes = [];
  for (const movie of movies) {
    for (let s = 0; s < SHOWTIMES; s++) {
      const theaterId = pick(theaterIds);
      const begin = nextSlot[theaterId];
      nextSlot[theaterId] = begin + SHOWTIME_MS + GAP_MS;
      const body = {
        movie_id: movie.id,
        theater_id: theaterId,
        start_date: new Date(begin).toISOString(), // timezone-aware (Z); naive datetimes are rejected
        end_date: new Date(begin + SHOWTIME_MS).toISOString(),
      };
      showtimes.push(must(http.post(`${BASE_URL}/admin/showtimes`, JSON.stringify(body), admin), 'create showtime'));
    }
  }

  // users
  const users = Array.from({ length: USERS }, (_, u) => ({ username: `${PREFIX}-user-${u}`, password: strongPassword() }));
  inBatches(users.map((u) => ['POST', `${BASE_URL}/register`, JSON.stringify(u), json()]), 'register user', 10);
  const tokens = users.map((u) => login('/login', u.username, u.password));

  // reservations: unique (showtime, seat) pairs, seat always from the showtime's theater
  const capacity = showtimes.reduce((n, s) => n + theaters[s.theater_id].length, 0);
  const wanted = Math.min(RESERVATIONS, capacity - 1); // leave room for the canary
  const taken = new Set();
  const requests = [];
  while (taken.size < wanted) {
    const showtime = pick(showtimes);
    const seatId = pick(theaters[showtime.theater_id]);
    const key = `${showtime.id}:${seatId}`;
    if (taken.has(key)) continue;
    taken.add(key);
    requests.push(['POST', `${BASE_URL}/users/me/reservations`, JSON.stringify({ showtime_id: showtime.id, seat_id: seatId }), json(pick(tokens))]);
  }
  inBatches(requests, 'create reservation', 10);

  // canary: one known reservation to look for after a restore
  const canary = { username: `${PREFIX}-canary`, password: strongPassword() };
  must(http.post(`${BASE_URL}/register`, JSON.stringify(canary), json()), 'register canary');
  const canaryToken = login('/login', canary.username, canary.password);
  let free = null;
  for (const s of showtimes) {
    const seat = theaters[s.theater_id].find((id) => !taken.has(`${s.id}:${id}`));
    if (seat) { free = { showtime_id: s.id, seat_id: seat }; break; }
  }
  const canaryReservation = must(http.post(`${BASE_URL}/users/me/reservations`, JSON.stringify(free), json(canaryToken)), 'create canary reservation');

  console.log(`created ${theaterIds.length} theaters, ${movies.length} movies, ${showtimes.length} showtimes, ${users.length + 1} users, ${taken.size + 1} reservations`);
  return {
    run_id: RUN_ID,
    base_url: BASE_URL,
    created_at: new Date().toISOString(),
    counts: {
      theaters: theaterIds.length,
      seats: theaterIds.length * SEATS,
      movies: movies.length,
      showtimes: showtimes.length,
      users: users.length + 1,
      reservations: taken.size + 1,
    },
    movie_names: movies.map((m) => m.name),
    canary: { ...canary, reservation_id: canaryReservation.id },
  };
}

// ---------- verify ----------

function verify() {
  const { canary, movie_names: movieNames } = manifestIn;

  const res = http.post(`${BASE_URL}/login`, { username: canary.username, password: canary.password });
  const loggedIn = check(res, { 'canary user can log in': isOk });
  if (loggedIn) {
    const reservations = http.get(`${BASE_URL}/users/me/reservations`, json(res.json().access_token));
    const found = check(reservations, {
      'canary reservation exists': (r) => isOk(r) && r.json().some((x) => x.id === canary.reservation_id),
    });
    console.log(found ? `canary reservation ${canary.reservation_id} present` : `canary reservation ${canary.reservation_id} MISSING`);
  } else {
    console.log(`canary user ${canary.username} cannot log in (HTTP ${res.status})`);
  }

  const movies = http.get(`${BASE_URL}/movies`);
  const present = new Set(isOk(movies) ? movies.json().map((m) => m.name) : []);
  const missing = movieNames.filter((n) => !present.has(n));
  check(movies, { 'all seeded movies exist': () => missing.length === 0 });

  console.log(missing.length ? `${missing.length}/${movieNames.length} seeded movies missing` : `all ${movieNames.length} seeded movies present`);
}

// ---------- k6 entry points ----------

export function setup() {
  return MODE === 'seed' ? seed() : null;
}

export default function () {
  if (MODE === 'verify') verify();
}

export function handleSummary(data) {
  if (MODE !== 'seed' || !data.setup_data) return {};
  console.log(`manifest written to ${MANIFEST}`);
  return { [MANIFEST]: JSON.stringify(data.setup_data, null, 2) };
}
