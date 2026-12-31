-- The load of the whole PC, measured even while the game server is off, and the longest stall of the scripts.
ALTER TABLE telemetry ADD COLUMN host_cpu_percent REAL;
ALTER TABLE telemetry ADD COLUMN host_memory_percent REAL;
ALTER TABLE telemetry ADD COLUMN worst_delay_ms REAL;
