import test from "node:test";
import assert from "node:assert/strict";
import { assertLocalPostgresUrl } from "./assert-local-postgres-url.mjs";

test("accepts explicit PostgreSQL loopback targets", () => {
  assert.equal(assertLocalPostgresUrl("postgres://postgres:secret@localhost:5432/prodx_test"), true);
  assert.equal(assertLocalPostgresUrl("postgresql://postgres@127.0.0.1:5432/prodx_test"), true);
  assert.equal(assertLocalPostgresUrl("postgres://postgres@[::1]:5432/prodx_test"), true);
});

test("rejects non-loopback and non-PostgreSQL URLs", () => {
  assert.throws(
    () => assertLocalPostgresUrl("postgres://db.example.com:5432/prodx_test"),
    /REFUSING_NON_LOOPBACK_ADMIN_DATABASE_URL/,
  );
  assert.throws(
    () => assertLocalPostgresUrl("https://localhost/prodx_test"),
    /REFUSING_NON_LOOPBACK_ADMIN_DATABASE_URL/,
  );
  assert.throws(
    () => assertLocalPostgresUrl("postgres://postgres@localhost/prodx_test"),
    /REFUSING_NON_LOOPBACK_ADMIN_DATABASE_URL/,
  );
  assert.throws(
    () => assertLocalPostgresUrl("postgres://postgres@localhost:5432"),
    /REFUSING_NON_LOOPBACK_ADMIN_DATABASE_URL/,
  );
});

test("rejects URI parameters that can override libpq's network target", () => {
  for (const parameter of ["host", "hostaddr", "port", "dbname", "service", "servicefile"]) {
    const url = new URL("postgres://postgres@localhost:5432/prodx_test");
    url.searchParams.set(parameter, "192.0.2.10");
    assert.throws(
      () => assertLocalPostgresUrl(url.toString()),
      /REFUSING_LIBPQ_CONNECTION_TARGET_OVERRIDE/,
      parameter,
    );
  }
});

test("rejects inherited libpq target overrides", () => {
  for (const variable of ["PGHOST", "PGHOSTADDR", "PGPORT", "PGDATABASE", "PGSERVICE", "PGSERVICEFILE"]) {
    assert.throws(
      () => assertLocalPostgresUrl("postgres://postgres@localhost:5432/prodx_test", { [variable]: "remote-target" }),
      /REFUSING_LIBPQ_ENVIRONMENT_TARGET_OVERRIDE/,
      variable,
    );
  }
});
