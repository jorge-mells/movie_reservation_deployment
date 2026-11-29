// k6 stress test: how much browsing traffic can the API handle?
//
// Run with:
//   K6_WEB_DASHBOARD=true k6 run -e ADMIN_USER=... -e ADMIN_PASSWORD=... stress-test-browse.js
// Optional: -e BASE_URL=https://api.jorgemells.com (default)
//
// The web dashboard flag opens live graphs at http://localhost:5665 while the test runs.
//
// One "visit" = what a browsing visitor does, no login:
//   GET /movies -> GET /movies/{id}/showtimes -> GET /showtimes/{id}/seats   (3 requests)
//
// The test starts at 5 visits/s (15 requests/s) and adds 5 visits/s every minute,
// up to 70 visits/s (210 requests/s). It aborts early once the API is clearly overloaded.

import http from 'k6/http';
import { check, fail } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'https://api.jorgemells.com';
const ADMIN_USER = __ENV.ADMIN_USER;
const ADMIN_PASSWORD = __ENV.ADMIN_PASSWORD;

// ---------- test data size: a small cinema ----------
const THEATERS = 5;
const SEATS_PER_THEATER = 100;
const GENRES = 5;
const MOVIES = 50;
const SHOWTIMES_PER_MOVIE = 5;

// ---------- load shape: step up every minute ----------
const START_RATE = 5;  // visits per second
const STEP = 5;        // added every step
const MAX_RATE = 70;   // ceiling
const STEP_HOLD = '50s';
const STEP_RAMP = '10s';

function steppedStages() {
  const stages = [];
  for (let rate = START_RATE; rate <= MAX_RATE; rate += STEP) {
    stages.push({ target: rate, duration: STEP_RAMP }); // move up to the next level
    stages.push({ target: rate, duration: STEP_HOLD }); // hold it for a while
  }
  return stages;
}

export const options = {
  setupTimeout: '5m',
  teardownTimeout: '5m',
  scenarios: {
    browse: {
      executor: 'ramping-arrival-rate', // pushes a target rate, whether or not the server keeps up
      startRate: START_RATE,
      timeUnit: '1s',
      preAllocatedVUs: 50,
      maxVUs: 500,
      stages: steppedStages(),
    },
  },
  thresholds: {
    // Only judge the requests made by the scenario, not the setup/teardown admin calls.
    // abortOnFail ends the test once the API is clearly past its limit.
    'http_req_duration{scenario:browse}': [{ threshold: 'p(95)<1000', abortOnFail: true, delayAbortEval: '30s' }],
    'http_req_failed{scenario:browse}': [{ threshold: 'rate<0.05', abortOnFail: true, delayAbortEval: '30s' }],
  },
};

// ---------- helpers ----------

const isOk = (res) => res.status >= 200 && res.status < 300;

function params(token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return { headers };
}

function safeJson(res) {
  try {
    return res.json();
  } catch (e) {
    return null;
  }
}

// Sends requests in parallel batches, so creating hundreds of records doesn't take forever.
function inBatches(requests, size = 20) {
  const responses = [];
  for (let i = 0; i < requests.length; i += size) {
    responses.push(...http.batch(requests.slice(i, i + size)));
  }
  return responses;
}

const pick = (list) => list[Math.floor(Math.random() * list.length)];

// ---------- setup: build a small cinema ----------

export function setup() {
  if (!ADMIN_USER || !ADMIN_PASSWORD) fail('ADMIN_USER and ADMIN_PASSWORD must be set');

  const login = http.post(`${BASE_URL}/admin/login`, { username: ADMIN_USER, password: ADMIN_PASSWORD });
  const token = safeJson(login)?.access_token;
  if (!token) fail('admin login failed, aborting');
  const auth = params(token);
  const tag = `loadtest-${Date.now()}`;

  // Theaters and their seats
  const theaterIds = [];
  for (let t = 0; t < THEATERS; t++) {
    const res = http.post(`${BASE_URL}/admin/theaters`, JSON.stringify({ name: `${tag}-theater-${t}` }), auth);
    const id = safeJson(res)?.id;
    if (!id) fail(`could not create theater ${t}: ${res.status}`);
    theaterIds.push(id);
  }
  inBatches(
    theaterIds.map((id) => ['POST', `${BASE_URL}/admin/theaters/${id}/seats`, JSON.stringify({ num_seats: SEATS_PER_THEATER }), auth]),
  ).forEach((res) => isOk(res) || fail(`could not create seats: ${res.status}`));

  // Genres
  const genreNames = [];
  const genreIds = [];
  for (let g = 0; g < GENRES; g++) {
    const name = `${tag}-genre-${g}`;
    const res = http.post(`${BASE_URL}/admin/genres`, JSON.stringify({ name }), auth);
    if (!isOk(res)) fail(`could not create genre ${g}: ${res.status}`);
    genreNames.push(name);
    genreIds.push(safeJson(res)?.id);
  }

  // Movies, each with one or two genres
  const movieRequests = [];
  for (let m = 0; m < MOVIES; m++) {
    const body = {
      name: `${tag}-movie-${m}`,
      description: `Load test movie number ${m}. A perfectly ordinary film with a perfectly ordinary plot.`,
      genre_names: [genreNames[m % GENRES], genreNames[(m + 1) % GENRES]],
    };
    movieRequests.push(['POST', `${BASE_URL}/admin/movies`, JSON.stringify(body), auth]);
  }
  const movieIds = inBatches(movieRequests).map((res) => {
    if (!isOk(res)) fail(`could not create a movie: ${res.status}`);
    return safeJson(res).id;
  });

  // Showtimes: spread evenly over the theaters, 3 hours apart so none overlap
  const firstStart = Date.now() + 24 * 60 * 60 * 1000; // from tomorrow on
  const showtimeRequests = [];
  const showtimeTheater = [];
  let n = 0;
  for (const movieId of movieIds) {
    for (let s = 0; s < SHOWTIMES_PER_MOVIE; s++, n++) {
      const theaterId = theaterIds[n % THEATERS];
      const slot = Math.floor(n / THEATERS);
      const start = new Date(firstStart + slot * 3 * 60 * 60 * 1000);
      const end = new Date(start.getTime() + 2 * 60 * 60 * 1000);
      const body = { movie_id: movieId, theater_id: theaterId, start_date: start.toISOString(), end_date: end.toISOString() };
      showtimeRequests.push(['POST', `${BASE_URL}/admin/showtimes`, JSON.stringify(body), auth]);
      showtimeTheater.push(theaterId);
    }
  }
  const showtimeIds = inBatches(showtimeRequests).map((res) => {
    if (!isOk(res)) fail(`could not create a showtime: ${res.status}`);
    return safeJson(res).id;
  });

  // Remember one showtime per theater, so teardown can look up the seat ids.
  const seatLookup = theaterIds.map((id) => showtimeIds[showtimeTheater.indexOf(id)]);

  console.log(`setup done: ${THEATERS} theaters, ${MOVIES} movies, ${showtimeIds.length} showtimes`);
  return { token, theaterIds, genreIds, movieIds, showtimeIds, seatLookup };
}

// ---------- one visit ----------

export default function (data) {
  const movies = http.get(`${BASE_URL}/movies`, { tags: { name: 'GET /movies' } });
  check(movies, { 'GET /movies is 200': (r) => r.status === 200 });

  const movieId = pick(data.movieIds);
  const showtimesRes = http.get(`${BASE_URL}/movies/${movieId}/showtimes`, { tags: { name: 'GET /movies/{id}/showtimes' } });
  const showtimes = safeJson(showtimesRes) || [];
  check(showtimesRes, { 'GET /movies/{id}/showtimes is 200': (r) => r.status === 200 });
  if (showtimes.length === 0) return;

  const seats = http.get(`${BASE_URL}/showtimes/${pick(showtimes).id}/seats`, { tags: { name: 'GET /showtimes/{id}/seats' } });
  check(seats, { 'GET /showtimes/{id}/seats is 200': (r) => r.status === 200 });
}

// ---------- teardown: remove everything again ----------
// Runs after a normal finish and after an abort by the thresholds.

export function teardown(data) {
  const auth = params(data.token);

  // Collect seat ids while the showtimes still exist.
  const seatIds = [];
  for (const showtimeId of data.seatLookup) {
    (safeJson(http.get(`${BASE_URL}/showtimes/${showtimeId}/seats`)) || []).forEach((s) => seatIds.push(s.id));
  }

  const del = (path) => ['DELETE', `${BASE_URL}${path}`, null, auth];
  inBatches(data.showtimeIds.map((id) => del(`/admin/showtimes/${id}`)));
  inBatches(data.movieIds.map((id) => del(`/admin/movies/${id}`)));
  inBatches(data.genreIds.filter(Boolean).map((id) => del(`/admin/genres/${id}`)));
  inBatches(seatIds.map((id) => del(`/admin/seats/${id}`)));
  const theaters = inBatches(data.theaterIds.map((id) => del(`/admin/theaters/${id}`)));

  console.log(`teardown done: ${theaters.filter(isOk).length}/${data.theaterIds.length} theaters removed`);
}
