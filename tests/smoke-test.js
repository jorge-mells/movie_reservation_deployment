// k6 smoke test for the movie reservation API.
//
// Run with:
//   k6 run -e ADMIN_USER=... -e ADMIN_PASSWORD=... smoke-test.js
// Optional: -e BASE_URL=https://api.jorgemells.com (default)
//
// setup()    creates its own test data through the admin API (works on an empty site)
// default()  walks the main user flow, once per iteration, as a fresh user
// teardown() deletes the test data again
//
// Note: registered test users are not deleted, since the API has no delete-user endpoint.

import http from 'k6/http';
import { check, group, sleep, fail } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'https://api.jorgemells.com'; // FIX: we're assuming the url; change later
const ADMIN_USER = __ENV.ADMIN_USER;
const ADMIN_PASSWORD = __ENV.ADMIN_PASSWORD;

export const options = {
  vus: 1,
  iterations: 3,
  thresholds: {
    checks: ['rate==1.0'],            // every check must pass
    http_req_failed: ['rate==0'],     // no failed requests at all
    http_req_duration: ['p(95)<500'], // generous: this is about correctness, not speed
  },
};

// ---------- helpers ----------

const isOk = (res) => res.status >= 200 && res.status < 300;

function headers(token) {
  const h = { 'Content-Type': 'application/json' };
  if (token) h.Authorization = `Bearer ${token}`;
  return { headers: h };
}

function postJson(path, body, token) {
  return http.post(`${BASE_URL}${path}`, JSON.stringify(body), headers(token));
}

function safeJson(res) {
  try {
    return res.json();
  } catch (e) {
    return null;
  }
}

// The login endpoints expect an OAuth2 form. A plain object body is sent as
// application/x-www-form-urlencoded by k6.
function login(path, username, password) {
  const res = http.post(`${BASE_URL}${path}`, { username, password });
  check(res, { [`POST ${path} returns a token`]: (r) => isOk(r) && !!safeJson(r)?.access_token });
  return safeJson(res) || {};
}

// ---------- setup: create test data as admin ----------

export function setup() {
  if (!ADMIN_USER || !ADMIN_PASSWORD) fail('ADMIN_USER and ADMIN_PASSWORD must be set');

  const admin = login('/admin/login', ADMIN_USER, ADMIN_PASSWORD);
  if (!admin.access_token) fail('admin login failed, aborting');
  const token = admin.access_token;
  const tag = `smoke-${Date.now()}`;

  const theater = postJson('/admin/theaters', { name: `${tag}-theater` }, token);
  check(theater, { 'POST /admin/theaters': isOk });
  const theaterId = safeJson(theater)?.id;

  const seats = postJson(`/admin/theaters/${theaterId}/seats`, { num_seats: 10 }, token);
  check(seats, { 'POST /admin/theaters/{id}/seats': isOk });

  const genreName = `${tag}-genre`;
  const genre = postJson('/admin/genres', { name: genreName }, token);
  check(genre, { 'POST /admin/genres': isOk });

  const movie = postJson(
    '/admin/movies',
    { name: `${tag}-movie`, description: 'Created by the k6 smoke test', genre_names: [genreName] },
    token,
  );
  check(movie, { 'POST /admin/movies': isOk });
  const movieId = safeJson(movie)?.id;

  const start = new Date(Date.now() + 24 * 60 * 60 * 1000); // tomorrow
  const end = new Date(start.getTime() + 2 * 60 * 60 * 1000); // two hours later
  const showtime = postJson(
    '/admin/showtimes',
    { movie_id: movieId, theater_id: theaterId, start_date: start.toISOString(), end_date: end.toISOString() },
    token,
  );
  check(showtime, { 'POST /admin/showtimes': isOk });
  const showtimeId = safeJson(showtime)?.id;

  if (!theaterId || !movieId || !showtimeId) fail('could not create test data, aborting');

  return { token, theaterId, genreId: safeJson(genre)?.id, movieId, showtimeId };
}

// ---------- main flow: one fresh user per iteration ----------

export default function (data) {
  let seatId;

  group('browse', () => {
    check(http.get(`${BASE_URL}/health`), { 'GET /health': (r) => r.status === 200 });

    const movies = http.get(`${BASE_URL}/movies`);
    check(movies, {
      'GET /movies lists the test movie': (r) => r.status === 200 && (safeJson(r) || []).some((m) => m.id === data.movieId),
    });

    const showtimes = http.get(`${BASE_URL}/movies/${data.movieId}/showtimes`);
    check(showtimes, {
      'GET /movies/{id}/showtimes lists the test showtime': (r) =>
        r.status === 200 && (safeJson(r) || []).some((s) => s.id === data.showtimeId),
    });

    const seats = http.get(`${BASE_URL}/showtimes/${data.showtimeId}/seats`);
    const seatList = safeJson(seats) || [];
    check(seats, { 'GET /showtimes/{id}/seats returns seats': (r) => r.status === 200 && seatList.length > 0 });
    if (seatList.length > 0) seatId = seatList[__ITER % seatList.length].id; // a different seat per iteration
  });

  if (!seatId) return; // nothing to reserve, the failed check above already reports it

  group('account', () => {
    const username = `smoke-${Date.now()}-${__VU}-${__ITER}`;
    const password = `pw-${Math.random().toString(36).slice(2)}-${Date.now()}`;

    check(postJson('/register', { username, password }), { 'POST /register': isOk });

    const tokens = login('/login', username, password);
    if (!tokens.access_token) return;
    const token = tokens.access_token;

    check(http.get(`${BASE_URL}/users/me`, headers(token)), {
      'GET /users/me returns the new user': (r) => r.status === 200 && safeJson(r)?.username === username,
    });

    group('reservation', () => {
      const reservation = postJson('/users/me/reservations', { showtime_id: data.showtimeId, seat_id: seatId }, token);
      check(reservation, { 'POST /users/me/reservations': isOk });
      const reservationId = safeJson(reservation)?.id;

      check(http.get(`${BASE_URL}/users/me/reservations`, headers(token)), {
        'GET /users/me/reservations lists it': (r) =>
          r.status === 200 && (safeJson(r) || []).some((x) => x.id === reservationId),
      });

      check(http.get(`${BASE_URL}/showtimes/${data.showtimeId}/reserved_seats`, headers(token)), {
        'GET /showtimes/{id}/reserved_seats': (r) => r.status === 200,
      });

      check(http.del(`${BASE_URL}/users/me/reservations/${reservationId}`, null, headers(token)), {
        'DELETE /users/me/reservations/{id}': isOk,
      });
    });

    const refreshed = postJson('/refresh', { refresh_token: tokens.refresh_token });
    check(refreshed, { 'POST /refresh': isOk });

    // Log out with the newest refresh token we have.
    const refreshToken = safeJson(refreshed)?.refresh_token || tokens.refresh_token;
    check(postJson('/logout', { refresh_token: refreshToken }), { 'POST /logout': isOk });
  });

  sleep(1);
}

// ---------- teardown: remove test data ----------

export function teardown(data) {
  const auth = headers(data.token);

  // Look up the seat ids while the showtime still exists.
  const seats = safeJson(http.get(`${BASE_URL}/showtimes/${data.showtimeId}/seats`)) || [];

  check(http.del(`${BASE_URL}/admin/showtimes/${data.showtimeId}`, null, auth), { 'cleanup: showtime': isOk });
  check(http.del(`${BASE_URL}/admin/movies/${data.movieId}`, null, auth), { 'cleanup: movie': isOk });
  if (data.genreId) {
    check(http.del(`${BASE_URL}/admin/genres/${data.genreId}`, null, auth), { 'cleanup: genre': isOk });
  }
  for (const seat of seats) {
    check(http.del(`${BASE_URL}/admin/seats/${seat.id}`, null, auth), { 'cleanup: seat': isOk });
  }
  check(http.del(`${BASE_URL}/admin/theaters/${data.theaterId}`, null, auth), { 'cleanup: theater': isOk });
}
