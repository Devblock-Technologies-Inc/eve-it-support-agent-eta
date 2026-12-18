-- Creates the integration-test database on first start of the local Postgres container.
-- Integration tests reset this database, and refuse to run against names not ending in _test.
CREATE DATABASE it_support_agent_test;
